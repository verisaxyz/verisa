// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title Verisa ProviderRegistry
/// @notice Providers stake USDG per (provider, model) and get a public badge.
///         Status changes and slashing can only come from the Verdicts contract.
contract ProviderRegistry is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status { None, Passing, Flagged, Slashed }

    struct Listing {
        uint256 stake;
        string endpointInfo;
        Status status;
        uint64 lastEpochChecked;
        uint64 exitAt;     // 0 = no exit requested
        bool exists;
        uint32 openFlags;  // flagged results not yet cleared or slashed
    }

    IERC20 public immutable token;          // USDG (6 decimals)
    uint256 public immutable minStake;      // e.g. 500e6
    uint64 public constant EXIT_DELAY = 7 days;
    uint64 public constant EXIT_WINDOW = 2 days; // then the request lapses, so a stake cannot stay withdrawable at will
    address public verdicts;                // set once

    mapping(address => mapping(bytes32 => Listing)) private _listings;

    event VerdictsSet(address verdicts);
    event Registered(address indexed provider, bytes32 indexed modelId, uint256 stake, string endpointInfo);
    event ToppedUp(address indexed provider, bytes32 indexed modelId, uint256 amount, uint256 stake);
    event ExitRequested(address indexed provider, bytes32 indexed modelId, uint64 exitAt);
    event Withdrawn(address indexed provider, bytes32 indexed modelId, uint256 amount);
    event StatusChanged(address indexed provider, bytes32 indexed modelId, Status status, uint64 epochId);
    event Slashed(address indexed provider, bytes32 indexed modelId, uint256 amount, uint256 stakeLeft);

    error AlreadyRegistered();
    error NotRegistered();
    error StakeTooLow();
    error ZeroAmount();
    error UnderReview();
    error ExitNotRequested();
    error ExitNotReady();
    error ExitExpired();
    error OnlyVerdicts();
    error VerdictsAlreadySet();
    error ZeroAddress();

    modifier onlyVerdicts() {
        if (msg.sender != verdicts) revert OnlyVerdicts();
        _;
    }

    constructor(IERC20 token_, uint256 minStake_, address owner_) Ownable(owner_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
        minStake = minStake_;
    }

    function setVerdicts(address verdicts_) external onlyOwner {
        if (verdicts != address(0)) revert VerdictsAlreadySet();
        if (verdicts_ == address(0)) revert ZeroAddress();
        verdicts = verdicts_;
        emit VerdictsSet(verdicts_);
    }

    // ---------------------------------------------------------------- provider actions

    function register(bytes32 modelId, string calldata endpointInfo, uint256 stake) external nonReentrant {
        Listing storage l = _listings[msg.sender][modelId];
        if (l.exists) revert AlreadyRegistered();
        if (stake < minStake) revert StakeTooLow();
        _listings[msg.sender][modelId] = Listing({
            stake: stake,
            endpointInfo: endpointInfo,
            status: Status.None,
            lastEpochChecked: 0,
            exitAt: 0,
            exists: true,
            openFlags: 0
        });
        token.safeTransferFrom(msg.sender, address(this), stake);
        emit Registered(msg.sender, modelId, stake, endpointInfo);
    }

    function topUp(bytes32 modelId, uint256 amount) external nonReentrant {
        Listing storage l = _listings[msg.sender][modelId];
        if (!l.exists) revert NotRegistered();
        if (amount == 0) revert ZeroAmount();
        l.stake += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit ToppedUp(msg.sender, modelId, amount, l.stake);
    }

    /// @notice Start the 7-day exit. Not allowed while a flag is open.
    function requestExit(bytes32 modelId) external {
        Listing storage l = _listings[msg.sender][modelId];
        if (!l.exists) revert NotRegistered();
        if (l.openFlags != 0) revert UnderReview();
        l.exitAt = uint64(block.timestamp) + EXIT_DELAY;
        emit ExitRequested(msg.sender, modelId, l.exitAt);
    }

    function withdraw(bytes32 modelId) external nonReentrant {
        Listing storage l = _listings[msg.sender][modelId];
        if (!l.exists) revert NotRegistered();
        if (l.exitAt == 0) revert ExitNotRequested();
        if (block.timestamp < l.exitAt) revert ExitNotReady();
        if (l.openFlags != 0) revert UnderReview();
        if (block.timestamp > l.exitAt + EXIT_WINDOW) revert ExitExpired();
        uint256 amount = l.stake;
        delete _listings[msg.sender][modelId];
        if (amount > 0) token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, modelId, amount);
    }

    // ---------------------------------------------------------------- views

    /// @notice Public badge for routers and agents.
    function badge(address provider, bytes32 modelId)
        external
        view
        returns (Status status, uint256 stake, uint64 lastEpochChecked)
    {
        Listing storage l = _listings[provider][modelId];
        return (l.status, l.stake, l.lastEpochChecked);
    }

    function listing(address provider, bytes32 modelId) external view returns (Listing memory) {
        return _listings[provider][modelId];
    }

    function isRegistered(address provider, bytes32 modelId) external view returns (bool) {
        return _listings[provider][modelId].exists;
    }

    // ---------------------------------------------------------------- verdicts hooks

    function recordResult(address provider, bytes32 modelId, uint64 epochId, bool flagged) external onlyVerdicts {
        Listing storage l = _listings[provider][modelId];
        if (!l.exists) revert NotRegistered();
        if (flagged) {
            l.openFlags++;
            l.status = Status.Flagged;
        } else if (l.openFlags == 0) {
            // a clean result never hides a flag that is still open
            l.status = Status.Passing;
        }
        if (epochId > l.lastEpochChecked) l.lastEpochChecked = epochId;
        emit StatusChanged(provider, modelId, l.status, epochId);
    }

    function clearFlag(address provider, bytes32 modelId) external onlyVerdicts {
        Listing storage l = _listings[provider][modelId];
        if (!l.exists) revert NotRegistered();
        l.openFlags--;
        l.status = l.openFlags == 0 ? Status.Passing : Status.Flagged;
        emit StatusChanged(provider, modelId, l.status, l.lastEpochChecked);
    }

    /// @notice Cut `bps` of the stake and send it to the Verdicts contract for splitting.
    function slash(address provider, bytes32 modelId, uint16 bps) external onlyVerdicts nonReentrant returns (uint256 amount) {
        Listing storage l = _listings[provider][modelId];
        if (!l.exists) revert NotRegistered();
        amount = (l.stake * bps) / 10_000;
        l.stake -= amount;
        l.openFlags--;
        l.status = l.openFlags == 0 ? Status.Slashed : Status.Flagged;
        if (amount > 0) token.safeTransfer(verdicts, amount);
        emit Slashed(provider, modelId, amount, l.stake);
        emit StatusChanged(provider, modelId, l.status, l.lastEpochChecked);
    }
}
