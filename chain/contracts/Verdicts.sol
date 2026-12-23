// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {ProviderRegistry} from "./ProviderRegistry.sol";
import {EpochBook} from "./EpochBook.sol";

/// @title Verisa Verdicts
/// @notice The aggregator posts one result per (epoch, provider, model). A flagged
///         registered provider may dispute within 24h; the arbiter resolves. If the
///         flag stands, anyone can trigger the slash: 20% of stake, half to that
///         epoch's hunter pool (Merkle claim), half to the treasury.
///
///         Trust note: statistics are computed off-chain, so the aggregator is a trust
///         point. Mitigations: public data (dataRoot), public scripts, dispute window,
///         and a public arbiter.
contract Verdicts is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum State { Posted, Disputed, Cleared, DisputeRejected, Slashed }

    struct Result {
        uint64 epochId;
        address provider;
        bytes32 modelId;
        bytes32 dataRoot;     // Merkle root of all raw answers (published off-chain)
        uint32 nProbes;
        uint8 nHunters;
        int32 scoreE6;
        bool flagged;
        bool registered;      // provider had a stake when the result was posted
        uint64 postedAt;
        State state;
        string evidenceUri;   // set by a dispute
    }

    uint32 public constant MIN_PROBES_TO_FLAG = 200;
    uint8 public constant MIN_HUNTERS_TO_FLAG = 3;
    uint64 public constant DISPUTE_WINDOW = 24 hours;
    uint64 public constant ARBITER_WINDOW = 14 days;  // unanswered disputes then go to the provider
    uint16 public constant SLASH_BPS = 2_000;         // 20% of stake
    uint16 public constant HUNTER_SHARE_BPS = 5_000;  // 50% of the slashed amount

    IERC20 public immutable token;
    ProviderRegistry public immutable registry;
    EpochBook public immutable epochs;

    address public aggregator;
    address public arbiter;
    address public treasury;

    uint256 public resultCount;
    mapping(uint256 => Result) private _results;
    mapping(bytes32 => bool) public posted;            // keccak(epoch, provider, model)

    mapping(uint64 => uint256) public hunterPool;      // epoch => USDG for hunters
    mapping(uint64 => uint256) public hunterPaid;      // epoch => USDG already claimed
    mapping(uint64 => bytes32) public hunterRoot;      // epoch => root of (hunter, cumulative amount)
    mapping(uint64 => mapping(address => uint256)) public claimed;

    event RolesSet(address aggregator, address arbiter, address treasury);
    event ResultPosted(uint256 indexed resultId, uint64 indexed epochId, address indexed provider, bytes32 modelId,
        bytes32 dataRoot, uint32 nProbes, uint8 nHunters, int32 scoreE6, bool flagged, bool registered);
    event Disputed(uint256 indexed resultId, string evidenceUri);
    event Resolved(uint256 indexed resultId, bool upheld);
    event SlashExecuted(uint256 indexed resultId, uint256 amount, uint256 toHunters, uint256 toTreasury);
    event HunterRootSet(uint64 indexed epochId, bytes32 root);
    event Claimed(uint64 indexed epochId, address indexed hunter, uint256 amount);

    error OnlyAggregator();
    error OnlyArbiter();
    error OnlyProvider();
    error BadInput();
    error UnknownEpoch();
    error AlreadyPosted();
    error NotEnoughEvidence();
    error NotFlagged();
    error NotRegistered();
    error WrongState();
    error WindowClosed();
    error WindowOpen();
    error BadProof();
    error NothingToClaim();
    error PoolExceeded();

    modifier onlyAggregator() {
        if (msg.sender != aggregator) revert OnlyAggregator();
        _;
    }

    constructor(
        IERC20 token_,
        ProviderRegistry registry_,
        EpochBook epochs_,
        address owner_,
        address aggregator_,
        address arbiter_,
        address treasury_
    ) Ownable(owner_) {
        if (address(token_) == address(0) || address(registry_) == address(0) || address(epochs_) == address(0)) revert BadInput();
        token = token_;
        registry = registry_;
        epochs = epochs_;
        _setRoles(aggregator_, arbiter_, treasury_);
    }

    function setRoles(address aggregator_, address arbiter_, address treasury_) external onlyOwner {
        _setRoles(aggregator_, arbiter_, treasury_);
    }

    function _setRoles(address aggregator_, address arbiter_, address treasury_) internal {
        if (aggregator_ == address(0) || arbiter_ == address(0) || treasury_ == address(0)) revert BadInput();
        aggregator = aggregator_;
        arbiter = arbiter_;
        treasury = treasury_;
        emit RolesSet(aggregator_, arbiter_, treasury_);
    }

    // ---------------------------------------------------------------- results

    function postResult(
        uint64 epochId,
        address provider,
        bytes32 modelId,
        bytes32 dataRoot,
        uint32 nProbes,
        uint8 nHunters,
        int32 scoreE6,
        bool flagged
    ) external onlyAggregator returns (uint256 resultId) {
        if (provider == address(0) || modelId == bytes32(0) || dataRoot == bytes32(0) || nProbes == 0) revert BadInput();
        if (!epochs.exists(epochId)) revert UnknownEpoch();
        if (flagged && (nProbes < MIN_PROBES_TO_FLAG || nHunters < MIN_HUNTERS_TO_FLAG)) revert NotEnoughEvidence();

        bytes32 key = keccak256(abi.encode(epochId, provider, modelId));
        if (posted[key]) revert AlreadyPosted();
        posted[key] = true;

        bool registered = registry.isRegistered(provider, modelId);
        resultId = ++resultCount;
        _results[resultId] = Result({
            epochId: epochId,
            provider: provider,
            modelId: modelId,
            dataRoot: dataRoot,
            nProbes: nProbes,
            nHunters: nHunters,
            scoreE6: scoreE6,
            flagged: flagged,
            registered: registered,
            postedAt: uint64(block.timestamp),
            state: State.Posted,
            evidenceUri: ""
        });

        // Unregistered endpoints are checked independently: recorded, never slashed.
        if (registered) registry.recordResult(provider, modelId, epochId, flagged);

        emit ResultPosted(resultId, epochId, provider, modelId, dataRoot, nProbes, nHunters, scoreE6, flagged, registered);
    }

    function dispute(uint256 resultId, string calldata evidenceUri) external {
        Result storage r = _result(resultId);
        if (msg.sender != r.provider) revert OnlyProvider();
        if (!r.flagged) revert NotFlagged();
        if (!r.registered) revert NotRegistered();
        if (r.state != State.Posted) revert WrongState();
        if (block.timestamp > r.postedAt + DISPUTE_WINDOW) revert WindowClosed();
        if (bytes(evidenceUri).length == 0) revert BadInput();
        r.state = State.Disputed;
        r.evidenceUri = evidenceUri;
        emit Disputed(resultId, evidenceUri);
    }

    /// @param upheld true = the provider's dispute is accepted and the flag is cleared.
    function resolve(uint256 resultId, bool upheld) external {
        if (msg.sender != arbiter) revert OnlyArbiter();
        Result storage r = _result(resultId);
        if (r.state != State.Disputed) revert WrongState();
        if (upheld) {
            r.state = State.Cleared;
            registry.clearFlag(r.provider, r.modelId);
        } else {
            r.state = State.DisputeRejected;
        }
        emit Resolved(resultId, upheld);
    }

    /// @notice Anyone can close a dispute the arbiter left unanswered, so a stake is never locked forever.
    function expireDispute(uint256 resultId) external {
        Result storage r = _result(resultId);
        if (r.state != State.Disputed) revert WrongState();
        if (block.timestamp <= r.postedAt + DISPUTE_WINDOW + ARBITER_WINDOW) revert WindowOpen();
        r.state = State.Cleared;
        registry.clearFlag(r.provider, r.modelId);
        emit Resolved(resultId, true);
    }

    /// @notice Anyone can execute a slash once the flag stands.
    function slash(uint256 resultId) external nonReentrant {
        Result storage r = _result(resultId);
        if (!r.flagged) revert NotFlagged();
        if (!r.registered || !registry.isRegistered(r.provider, r.modelId)) revert NotRegistered();
        if (r.state == State.Posted) {
            if (block.timestamp <= r.postedAt + DISPUTE_WINDOW) revert WindowOpen();
        } else if (r.state != State.DisputeRejected) {
            revert WrongState();
        }
        r.state = State.Slashed;

        uint256 amount = registry.slash(r.provider, r.modelId, SLASH_BPS);
        uint256 toHunters = (amount * HUNTER_SHARE_BPS) / 10_000;
        uint256 toTreasury = amount - toHunters;
        hunterPool[r.epochId] += toHunters;
        if (toTreasury > 0) token.safeTransfer(treasury, toTreasury);
        emit SlashExecuted(resultId, amount, toHunters, toTreasury);
    }

    // ---------------------------------------------------------------- hunter claims

    /// @notice Root over leaves (hunter, cumulativeAmount) for an epoch. May be replaced
    ///         with a newer cumulative root; payouts never exceed the epoch's pool.
    function setHunterRoot(uint64 epochId, bytes32 root) external onlyAggregator {
        if (!epochs.exists(epochId) || root == bytes32(0)) revert BadInput();
        hunterRoot[epochId] = root;
        emit HunterRootSet(epochId, root);
    }

    function claim(uint64 epochId, uint256 cumulativeAmount, bytes32[] calldata proof) external nonReentrant {
        bytes32 root = hunterRoot[epochId];
        if (root == bytes32(0)) revert BadProof();
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(msg.sender, cumulativeAmount))));
        if (!MerkleProof.verifyCalldata(proof, root, leaf)) revert BadProof();

        uint256 already = claimed[epochId][msg.sender];
        if (cumulativeAmount <= already) revert NothingToClaim();
        uint256 due = cumulativeAmount - already;
        if (hunterPaid[epochId] + due > hunterPool[epochId]) revert PoolExceeded();

        claimed[epochId][msg.sender] = cumulativeAmount;
        hunterPaid[epochId] += due;
        token.safeTransfer(msg.sender, due);
        emit Claimed(epochId, msg.sender, due);
    }

    // ---------------------------------------------------------------- views

    function result(uint256 resultId) external view returns (Result memory) {
        return _result(resultId);
    }

    function _result(uint256 resultId) internal view returns (Result storage r) {
        r = _results[resultId];
        if (r.postedAt == 0) revert BadInput();
    }
}
