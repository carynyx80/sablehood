// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @title SableRebates
/// @notice Merkle distributor for fee rebates paid in sats. A `rebatePoster` (set by the governor) posts one root
///         per epoch, epochs strictly sequential from 1. Anyone may submit a claim; sats always go to the account
///         in the leaf. Each (epoch, account) can be claimed once; total claims per epoch never exceed the posted
///         total.
/// @dev Leaf = keccak256(bytes.concat(keccak256(abi.encode(uint256 epoch, address account, uint256 amount)))),
///      i.e. the OpenZeppelin StandardMerkleTree double-hash over types ["uint256","address","uint256"].
///      Internal nodes are sorted-pair keccak256 (OpenZeppelin MerkleProof).
contract SableRebates is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable sats;
    address public immutable governor;

    address public rebatePoster;
    uint256 public lastEpoch;

    struct Epoch {
        bytes32 root;
        uint256 total;
        uint256 claimed;
        uint64 postedAt;
    }

    mapping(uint256 => Epoch) public epochs;
    mapping(uint256 => mapping(address => bool)) public isClaimed;

    event RebatePosterSet(address indexed poster);
    event RootPosted(uint256 indexed epoch, bytes32 root, uint256 total);
    event Claimed(uint256 indexed epoch, address indexed account, uint256 amount, address submitter);

    error ZeroAddress();
    error NotGovernor();
    error NotPoster();
    error ZeroRoot();
    error ZeroTotal();
    error WrongEpoch(uint256 epoch, uint256 expected);
    error UnknownEpoch(uint256 epoch);
    error AlreadyClaimed(uint256 epoch, address account);
    error InvalidProof();
    error ExceedsEpochTotal(uint256 epoch);

    constructor(IERC20 sats_, address governor_, address rebatePoster_) {
        if (address(sats_) == address(0) || governor_ == address(0)) revert ZeroAddress();
        sats = sats_;
        governor = governor_;
        rebatePoster = rebatePoster_;
        emit RebatePosterSet(rebatePoster_);
    }

    /// @param poster may be zero to stop new roots.
    function setRebatePoster(address poster) external {
        if (msg.sender != governor) revert NotGovernor();
        rebatePoster = poster;
        emit RebatePosterSet(poster);
    }

    /// @notice Post the root for `epoch` (must be `lastEpoch + 1`). Roots are never overwritten.
    function postRoot(uint256 epoch, bytes32 root, uint256 total) external {
        if (msg.sender != rebatePoster || msg.sender == address(0)) revert NotPoster();
        if (epoch != lastEpoch + 1) revert WrongEpoch(epoch, lastEpoch + 1);
        if (root == bytes32(0)) revert ZeroRoot();
        if (total == 0) revert ZeroTotal();
        lastEpoch = epoch;
        epochs[epoch] = Epoch({root: root, total: total, claimed: 0, postedAt: uint64(block.timestamp)});
        emit RootPosted(epoch, root, total);
    }

    function claim(uint256 epoch, address account, uint256 amount, bytes32[] calldata proof) external nonReentrant {
        Epoch storage e = epochs[epoch];
        if (e.root == bytes32(0)) revert UnknownEpoch(epoch);
        if (isClaimed[epoch][account]) revert AlreadyClaimed(epoch, account);
        if (!MerkleProof.verifyCalldata(proof, e.root, leaf(epoch, account, amount))) revert InvalidProof();
        uint256 c = e.claimed + amount;
        if (c > e.total) revert ExceedsEpochTotal(epoch);
        e.claimed = c;
        isClaimed[epoch][account] = true;
        sats.safeTransfer(account, amount);
        emit Claimed(epoch, account, amount, msg.sender);
    }

    function leaf(uint256 epoch, address account, uint256 amount) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(epoch, account, amount))));
    }
}
