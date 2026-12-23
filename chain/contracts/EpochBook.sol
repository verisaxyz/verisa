// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title Verisa EpochBook
/// @notice Locks the hash of each epoch's probe set before testing, and records
///         where the set is published after the epoch. Content is checked off-chain
///         by anyone: keccak256(file at uri) must equal probeSetHash.
contract EpochBook is Ownable2Step {
    struct Epoch {
        bytes32 probeSetHash;
        bytes32 seed;          // blockhash at opening; used off-chain to assign probes to hunters
        uint64 openedAt;
        uint64 revealAfter;
        string revealUri;      // empty until revealed
    }

    address public aggregator;
    uint64 public epochCount;
    mapping(uint64 => Epoch) private _epochs;

    event AggregatorSet(address aggregator);
    event EpochOpened(uint64 indexed epochId, bytes32 probeSetHash, bytes32 seed, uint64 revealAfter);
    event ProbeSetRevealed(uint64 indexed epochId, string uri);

    error OnlyAggregator();
    error BadInput();
    error UnknownEpoch();
    error TooEarly();
    error AlreadyRevealed();

    modifier onlyAggregator() {
        if (msg.sender != aggregator) revert OnlyAggregator();
        _;
    }

    constructor(address owner_, address aggregator_) Ownable(owner_) {
        aggregator = aggregator_;
        emit AggregatorSet(aggregator_);
    }

    function setAggregator(address aggregator_) external onlyOwner {
        if (aggregator_ == address(0)) revert BadInput();
        aggregator = aggregator_;
        emit AggregatorSet(aggregator_);
    }

    function openEpoch(bytes32 probeSetHash, uint64 revealAfter) external onlyAggregator returns (uint64 epochId) {
        if (probeSetHash == bytes32(0) || revealAfter <= block.timestamp) revert BadInput();
        epochId = ++epochCount;
        bytes32 seed = blockhash(block.number - 1);
        _epochs[epochId] = Epoch({
            probeSetHash: probeSetHash,
            seed: seed,
            openedAt: uint64(block.timestamp),
            revealAfter: revealAfter,
            revealUri: ""
        });
        emit EpochOpened(epochId, probeSetHash, seed, revealAfter);
    }

    function revealProbeSet(uint64 epochId, string calldata uri) external onlyAggregator {
        Epoch storage e = _epochs[epochId];
        if (e.openedAt == 0) revert UnknownEpoch();
        if (block.timestamp < e.revealAfter) revert TooEarly();
        if (bytes(e.revealUri).length != 0) revert AlreadyRevealed();
        if (bytes(uri).length == 0) revert BadInput();
        e.revealUri = uri;
        emit ProbeSetRevealed(epochId, uri);
    }

    function epoch(uint64 epochId) external view returns (Epoch memory) {
        return _epochs[epochId];
    }

    function exists(uint64 epochId) external view returns (bool) {
        return _epochs[epochId].openedAt != 0;
    }
}
