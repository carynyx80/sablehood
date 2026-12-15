// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IWotsVerifier} from "../interfaces/IWotsVerifier.sol";

/// @title SableGovernor
/// @notice Two signatures + time. Every action needs (1) the multisig (ECDSA threshold) to propose it and
///         (2) a one-time WOTS+ signature from the guardian tree over `govDigest` to queue it, and is executable
///         only once its ETA has passed. Targets and selectors are fixed at deploy; nothing else can be called.
/// @dev Design choice for the ETA (the guardian digest commits to it): `propose` fixes
///      `eta = block.timestamp + delayFor(target, selector)` and stores it, so the guardian signs a digest
///      over a value that is already on-chain. `queue` is accepted only while `block.timestamp < eta`; a
///      proposal that was not approved in time must be proposed again. The timelock therefore runs from the
///      moment the full calldata became public (propose), and execution is never possible before `eta`.
contract SableGovernor is ReentrancyGuard {
    // ------------------------------------------------------------------ constants
    uint32 public constant LEAVES = 1024;

    /// Crypto tags (frozen at sablehood/v1).
    bytes32 public constant GOV_TAG = keccak256("sablehood/v1/governor");
    /// Addition to the spec (section 4.4 encoding style): guardian rotation digest tag.
    bytes32 public constant GOV_ROTATE_TAG = keccak256("sablehood/v1/governor-rotate");
    /// Addition to the spec (section 4.4 encoding style): guardian cancel digest tag.
    bytes32 public constant GOV_CANCEL_TAG = keccak256("sablehood/v1/governor-cancel");

    /// Timelock bounds (packages/config/src/risk.ts `governor`).
    uint64 public constant MIN_STANDARD_DELAY = 24 hours;
    uint64 public constant MAX_STANDARD_DELAY = 30 days;
    uint64 public constant MIN_BRIDGE_UNPAUSE_DELAY = 1 hours;
    uint64 public constant MAX_BRIDGE_UNPAUSE_DELAY = 30 days;

    /// Delay classes for allowlist entries.
    uint8 public constant CLASS_STANDARD = 0;
    uint8 public constant CLASS_BRIDGE_UNPAUSE = 1;

    /// Proposal kinds.
    uint8 public constant KIND_CALL = 1;
    uint8 public constant KIND_ROTATE_GUARDIAN = 2;

    /// KeyUsed actions.
    uint8 public constant ACTION_QUEUE = 1;
    uint8 public constant ACTION_ROTATE_OLD = 2;
    uint8 public constant ACTION_ROTATE_NEW = 3;
    uint8 public constant ACTION_CANCEL = 4;

    // ------------------------------------------------------------------ types
    enum State {
        None,
        Proposed,
        Queued,
        Executed,
        Cancelled
    }

    struct AllowEntry {
        address target;
        bytes4 selector;
        uint8 delayClass;
    }

    struct Proposal {
        uint8 kind;
        State state;
        uint64 proposedAt;
        uint64 eta;
        address target; // KIND_CALL: call target; KIND_ROTATE_GUARDIAN: address(this)
        bytes32 newGuardianRoot; // KIND_ROTATE_GUARDIAN only
        bytes32 approvedByRoot; // guardian root that queued it (old root for rotations)
        bytes callData; // KIND_CALL only
    }

    // ------------------------------------------------------------------ immutables
    address public immutable multisig;
    IWotsVerifier public immutable verifier;
    /// The vault has no admin; recorded so the constructor can refuse it as a target and /contracts can show it.
    address public immutable vault;

    // ------------------------------------------------------------------ storage
    bytes32 public guardianRoot;
    mapping(bytes32 => bool) public rootRetired;
    mapping(bytes32 => uint256[4]) internal _used;

    uint64 public standardDelay;
    uint64 public bridgeUnpauseDelay;

    /// key = keccak256(abi.encode(target, selector)); value = delayClass + 1 (0 = not allowed)
    mapping(bytes32 => uint8) internal _allowed;
    AllowEntry[] internal _allowlist;

    uint256 public proposalCount;
    mapping(uint256 => Proposal) internal _proposals;

    // ------------------------------------------------------------------ events
    event AllowlistEntry(address indexed target, bytes4 indexed selector, uint8 delayClass);
    event DelaysSet(uint64 standardDelay, uint64 bridgeUnpauseDelay);
    event Proposed(uint256 indexed id, address indexed target, bytes4 indexed selector, bytes callData, uint64 eta);
    event GuardianRotationProposed(uint256 indexed id, bytes32 indexed oldRoot, bytes32 indexed newRoot, uint64 eta);
    event Queued(uint256 indexed id, bytes32 indexed guardianRoot, uint32 leaf, uint64 eta);
    event Executed(uint256 indexed id, address indexed target, bytes4 indexed selector, bytes returnData);
    event Cancelled(uint256 indexed id, address indexed by, uint32 guardianLeaf, bool byGuardian);
    event KeyUsed(bytes32 indexed root, uint32 leaf, uint8 action);
    event GuardianRotated(bytes32 indexed oldRoot, bytes32 indexed newRoot, uint256 indexed id);
    event RootRetired(bytes32 indexed root);

    // ------------------------------------------------------------------ errors
    error ZeroAddress();
    error ZeroRoot();
    error NotMultisig();
    error NotSelf();
    error DelayOutOfBounds(uint64 value, uint64 min, uint64 max);
    error BadDelayClass(uint8 delayClass);
    error ForbiddenTarget(address target);
    error DuplicateEntry(address target, bytes4 selector);
    error VerifierMismatch();
    error CallDataTooShort();
    error NotAllowed(address target, bytes4 selector);
    error UnknownProposal(uint256 id);
    error WrongState(uint256 id, State state);
    error WrongKind(uint256 id, uint8 kind);
    error ApprovalWindowClosed(uint256 id, uint64 eta);
    error TimelockNotPassed(uint256 id, uint64 eta);
    error LeafOutOfRange(uint32 leaf);
    error KeyAlreadyUsed(bytes32 root, uint32 leaf);
    error BadSignature();
    error RootUnavailable(bytes32 root);
    error StaleRotation(bytes32 expectedOldRoot, bytes32 currentRoot);
    error ExecutionFailed(uint256 id, bytes returnData);
    error TargetHasNoCode(address target);

    // ------------------------------------------------------------------ modifiers
    modifier onlyMultisig() {
        if (msg.sender != multisig) revert NotMultisig();
        _;
    }

    modifier onlySelf() {
        if (msg.sender != address(this)) revert NotSelf();
        _;
    }

    // ------------------------------------------------------------------ constructor
    /// @param multisig_ Safe (V11) or SableMultisig; the only proposer.
    /// @param verifier_ immutable WOTS+ verifier (WotsVerifier).
    /// @param guardianRoot_ initial guardian WOTS+ root.
    /// @param vault_ SableVault address; refused as a target (may be zero before the vault exists).
    /// @param standardDelay_ default timelock, bounded [24 h, 30 d] ([DEFAULT] 48 h).
    /// @param bridgeUnpauseDelay_ timelock for CLASS_BRIDGE_UNPAUSE entries, bounded [1 h, 30 d] ([DEFAULT] 24 h).
    /// @param allowlist_ (target, selector, delayClass) entries; fixed forever after deploy.
    constructor(
        address multisig_,
        IWotsVerifier verifier_,
        bytes32 guardianRoot_,
        address vault_,
        uint64 standardDelay_,
        uint64 bridgeUnpauseDelay_,
        AllowEntry[] memory allowlist_
    ) {
        if (multisig_ == address(0) || address(verifier_) == address(0)) revert ZeroAddress();
        if (guardianRoot_ == bytes32(0)) revert ZeroRoot();
        if (verifier_.LEAVES() != LEAVES) revert VerifierMismatch();
        multisig = multisig_;
        verifier = verifier_;
        vault = vault_;
        guardianRoot = guardianRoot_;
        _setDelays(standardDelay_, bridgeUnpauseDelay_);

        for (uint256 i = 0; i < allowlist_.length; ++i) {
            AllowEntry memory e = allowlist_[i];
            if (e.target == address(0)) revert ZeroAddress();
            if (e.target == address(this) || (vault_ != address(0) && e.target == vault_)) {
                revert ForbiddenTarget(e.target);
            }
            if (e.delayClass > CLASS_BRIDGE_UNPAUSE) revert BadDelayClass(e.delayClass);
            _addEntry(e);
        }
        // The governor's own timelock values are changeable only through a full proposal.
        _addEntry(AllowEntry(address(this), this.setDelays.selector, CLASS_STANDARD));
    }

    function _addEntry(AllowEntry memory e) private {
        bytes32 k = keccak256(abi.encode(e.target, e.selector));
        if (_allowed[k] != 0) revert DuplicateEntry(e.target, e.selector);
        _allowed[k] = e.delayClass + 1;
        _allowlist.push(e);
        emit AllowlistEntry(e.target, e.selector, e.delayClass);
    }

    // ------------------------------------------------------------------ proposals
    /// @notice Multisig proposes a call. ETA is fixed now: `block.timestamp + delayFor(target, selector)`.
    function propose(address target, bytes calldata callData) external onlyMultisig returns (uint256 id) {
        if (callData.length < 4) revert CallDataTooShort();
        bytes4 sel = bytes4(callData[:4]);
        uint8 a = _allowed[keccak256(abi.encode(target, sel))];
        if (a == 0) revert NotAllowed(target, sel);
        uint64 eta = uint64(block.timestamp) + _delayOfClass(a - 1);
        id = ++proposalCount;
        Proposal storage p = _proposals[id];
        p.kind = KIND_CALL;
        p.state = State.Proposed;
        p.proposedAt = uint64(block.timestamp);
        p.eta = eta;
        p.target = target;
        p.callData = callData;
        emit Proposed(id, target, sel, callData, eta);
    }

    /// @notice Anyone may submit the guardian's one-time signature over `govDigest(id)`; it is the authorization.
    function queue(uint256 id, uint32 guardianLeaf, bytes calldata guardianSig) external {
        Proposal storage p = _proposal(id);
        if (p.kind != KIND_CALL) revert WrongKind(id, p.kind);
        _requireApprovable(id, p);
        bytes32 root = guardianRoot;
        _consume(root, guardianLeaf, govDigest(id), guardianSig, ACTION_QUEUE);
        p.state = State.Queued;
        p.approvedByRoot = root;
        emit Queued(id, root, guardianLeaf, p.eta);
    }

    /// @notice Anyone may execute a queued call proposal once `block.timestamp >= eta`.
    function execute(uint256 id) external nonReentrant returns (bytes memory ret) {
        Proposal storage p = _proposal(id);
        if (p.kind != KIND_CALL) revert WrongKind(id, p.kind);
        if (p.state != State.Queued) revert WrongState(id, p.state);
        if (block.timestamp < p.eta) revert TimelockNotPassed(id, p.eta);
        bytes memory data = p.callData;
        bytes4 sel = bytes4(data);
        // Allowlist is immutable; re-checked as defence in depth.
        if (_allowed[keccak256(abi.encode(p.target, sel))] == 0) revert NotAllowed(p.target, sel);
        if (p.target.code.length == 0) revert TargetHasNoCode(p.target);
        p.state = State.Executed;
        bool ok;
        (ok, ret) = p.target.call(data);
        if (!ok) revert ExecutionFailed(id, ret);
        emit Executed(id, p.target, sel, ret);
    }

    /// @notice Multisig cancels any Proposed or Queued proposal.
    function cancel(uint256 id) external onlyMultisig {
        Proposal storage p = _proposal(id);
        _requireCancellable(id, p);
        p.state = State.Cancelled;
        emit Cancelled(id, msg.sender, 0, false);
    }

    /// @notice Guardian cancels any Proposed or Queued proposal with a one-time signature over `govCancelDigest(id)`.
    ///         Anyone may submit it.
    function guardianCancel(uint256 id, uint32 guardianLeaf, bytes calldata guardianSig) external {
        Proposal storage p = _proposal(id);
        _requireCancellable(id, p);
        _consume(guardianRoot, guardianLeaf, govCancelDigest(id), guardianSig, ACTION_CANCEL);
        p.state = State.Cancelled;
        emit Cancelled(id, msg.sender, guardianLeaf, true);
    }

    // ------------------------------------------------------------------ guardian rotation
    /// @notice Multisig proposes replacing the guardian root. ETA = now + standardDelay.
    function proposeGuardianRotation(bytes32 newRoot) external onlyMultisig returns (uint256 id) {
        _requireFreshRoot(newRoot);
        uint64 eta = uint64(block.timestamp) + standardDelay;
        id = ++proposalCount;
        Proposal storage p = _proposals[id];
        p.kind = KIND_ROTATE_GUARDIAN;
        p.state = State.Proposed;
        p.proposedAt = uint64(block.timestamp);
        p.eta = eta;
        p.target = address(this);
        p.newGuardianRoot = newRoot;
        emit GuardianRotationProposed(id, guardianRoot, newRoot, eta);
    }

    /// @notice Queue a rotation with one-time signatures over `govRotateDigest(id)` from the current (old)
    ///         guardian tree AND the new tree (Q rotate pattern: both keys prove possession).
    function queueGuardianRotation(
        uint256 id,
        uint32 oldLeaf,
        bytes calldata oldSig,
        uint32 newLeaf,
        bytes calldata newSig
    ) external {
        Proposal storage p = _proposal(id);
        if (p.kind != KIND_ROTATE_GUARDIAN) revert WrongKind(id, p.kind);
        _requireApprovable(id, p);
        bytes32 newRoot = p.newGuardianRoot;
        _requireFreshRoot(newRoot);
        bytes32 oldRoot = guardianRoot;
        bytes32 d = govRotateDigest(id);
        _consume(oldRoot, oldLeaf, d, oldSig, ACTION_ROTATE_OLD);
        _consume(newRoot, newLeaf, d, newSig, ACTION_ROTATE_NEW);
        p.state = State.Queued;
        p.approvedByRoot = oldRoot;
        emit Queued(id, oldRoot, oldLeaf, p.eta);
    }

    /// @notice Anyone may apply a queued rotation after its ETA. The old root is retired forever.
    function executeGuardianRotation(uint256 id) external {
        Proposal storage p = _proposal(id);
        if (p.kind != KIND_ROTATE_GUARDIAN) revert WrongKind(id, p.kind);
        if (p.state != State.Queued) revert WrongState(id, p.state);
        if (block.timestamp < p.eta) revert TimelockNotPassed(id, p.eta);
        bytes32 oldRoot = guardianRoot;
        if (p.approvedByRoot != oldRoot) revert StaleRotation(p.approvedByRoot, oldRoot);
        bytes32 newRoot = p.newGuardianRoot;
        _requireFreshRoot(newRoot);
        p.state = State.Executed;
        rootRetired[oldRoot] = true;
        guardianRoot = newRoot;
        emit RootRetired(oldRoot);
        emit GuardianRotated(oldRoot, newRoot, id);
    }

    // ------------------------------------------------------------------ self-governed parameters
    /// @notice Change timelock values within bounds. Callable only by the governor itself (i.e. via a proposal).
    function setDelays(uint64 standardDelay_, uint64 bridgeUnpauseDelay_) external onlySelf {
        _setDelays(standardDelay_, bridgeUnpauseDelay_);
    }

    function _setDelays(uint64 s, uint64 b) private {
        if (s < MIN_STANDARD_DELAY || s > MAX_STANDARD_DELAY) {
            revert DelayOutOfBounds(s, MIN_STANDARD_DELAY, MAX_STANDARD_DELAY);
        }
        if (b < MIN_BRIDGE_UNPAUSE_DELAY || b > MAX_BRIDGE_UNPAUSE_DELAY) {
            revert DelayOutOfBounds(b, MIN_BRIDGE_UNPAUSE_DELAY, MAX_BRIDGE_UNPAUSE_DELAY);
        }
        standardDelay = s;
        bridgeUnpauseDelay = b;
        emit DelaysSet(s, b);
    }

    // ------------------------------------------------------------------ digests (public views)
    /// govDigest = keccak256(abi.encode(GOV_TAG, block.chainid, address(this), proposalId, target, keccak256(callData), eta))
    function govDigest(uint256 proposalId) public view returns (bytes32) {
        Proposal storage p = _proposals[proposalId];
        return computeGovDigest(proposalId, p.target, p.callData, p.eta);
    }

    /// Same as `govDigest` for arbitrary inputs (lets signers and KATs check the encoding).
    function computeGovDigest(uint256 proposalId, address target, bytes memory callData, uint64 eta)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(GOV_TAG, block.chainid, address(this), proposalId, target, keccak256(callData), uint256(eta))
        );
    }

    /// Addition: govRotateDigest = keccak256(abi.encode(GOV_ROTATE_TAG, block.chainid, address(this), proposalId,
    ///           oldRoot, newRoot, eta)), with oldRoot = the guardian root at the time of signing.
    function govRotateDigest(uint256 proposalId) public view returns (bytes32) {
        Proposal storage p = _proposals[proposalId];
        return computeGovRotateDigest(proposalId, guardianRoot, p.newGuardianRoot, p.eta);
    }

    function computeGovRotateDigest(uint256 proposalId, bytes32 oldRoot, bytes32 newRoot, uint64 eta)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(GOV_ROTATE_TAG, block.chainid, address(this), proposalId, oldRoot, newRoot, uint256(eta))
        );
    }

    /// Addition: govCancelDigest = keccak256(abi.encode(GOV_CANCEL_TAG, block.chainid, address(this), proposalId, root)),
    ///           with root = the current guardian root.
    function govCancelDigest(uint256 proposalId) public view returns (bytes32) {
        return computeGovCancelDigest(proposalId, guardianRoot);
    }

    function computeGovCancelDigest(uint256 proposalId, bytes32 root) public view returns (bytes32) {
        return keccak256(abi.encode(GOV_CANCEL_TAG, block.chainid, address(this), proposalId, root));
    }

    // ------------------------------------------------------------------ views
    function getProposal(uint256 id) external view returns (Proposal memory) {
        return _proposals[id];
    }

    function proposalState(uint256 id) external view returns (State) {
        return _proposals[id].state;
    }

    /// Selector of a call proposal (zero for rotations / unknown ids).
    function proposalSelector(uint256 id) public view returns (bytes4) {
        Proposal storage p = _proposals[id];
        if (p.kind != KIND_CALL) return bytes4(0);
        return bytes4(p.callData);
    }

    /// Ids in [fromId, fromId+count) that are Proposed or Queued (paged so it never runs out of gas).
    function pendingProposalIds(uint256 fromId, uint256 count) external view returns (uint256[] memory ids) {
        uint256 end = fromId + count;
        if (end > proposalCount + 1) end = proposalCount + 1;
        if (fromId == 0) fromId = 1;
        uint256 n;
        uint256[] memory tmp = new uint256[](end > fromId ? end - fromId : 0);
        for (uint256 i = fromId; i < end; ++i) {
            State s = _proposals[i].state;
            if (s == State.Proposed || s == State.Queued) tmp[n++] = i;
        }
        ids = new uint256[](n);
        for (uint256 i = 0; i < n; ++i) {
            ids[i] = tmp[i];
        }
    }

    function isAllowed(address target, bytes4 selector) public view returns (bool) {
        return _allowed[keccak256(abi.encode(target, selector))] != 0;
    }

    /// Timelock that `propose` would apply to (target, selector); reverts if not allowed.
    function delayFor(address target, bytes4 selector) external view returns (uint64) {
        uint8 a = _allowed[keccak256(abi.encode(target, selector))];
        if (a == 0) revert NotAllowed(target, selector);
        return _delayOfClass(a - 1);
    }

    function allowlist() external view returns (AllowEntry[] memory) {
        return _allowlist;
    }

    function allowlistLength() external view returns (uint256) {
        return _allowlist.length;
    }

    function isUsed(bytes32 root, uint32 leaf) public view returns (bool) {
        if (leaf >= LEAVES) return false;
        return (_used[root][leaf >> 8] >> (leaf & 255)) & 1 == 1;
    }

    function usedBitmap(bytes32 root, uint256 word) external view returns (uint256) {
        return _used[root][word];
    }

    function usedCount(bytes32 root) external view returns (uint256 c) {
        for (uint256 w = 0; w < 4; ++w) {
            uint256 x = _used[root][w];
            while (x != 0) {
                x &= x - 1;
                ++c;
            }
        }
    }

    // ------------------------------------------------------------------ internals
    function _proposal(uint256 id) private view returns (Proposal storage p) {
        p = _proposals[id];
        if (p.state == State.None) revert UnknownProposal(id);
    }

    function _requireApprovable(uint256 id, Proposal storage p) private view {
        if (p.state != State.Proposed) revert WrongState(id, p.state);
        if (block.timestamp >= p.eta) revert ApprovalWindowClosed(id, p.eta);
    }

    function _requireCancellable(uint256 id, Proposal storage p) private view {
        if (p.state != State.Proposed && p.state != State.Queued) revert WrongState(id, p.state);
    }

    function _requireFreshRoot(bytes32 r) private view {
        if (r == bytes32(0)) revert ZeroRoot();
        if (r == guardianRoot || rootRetired[r]) revert RootUnavailable(r);
    }

    function _delayOfClass(uint8 c) private view returns (uint64) {
        return c == CLASS_BRIDGE_UNPAUSE ? bridgeUnpauseDelay : standardDelay;
    }

    /// leaf < 1024 else LeafOutOfRange; bit set → KeyAlreadyUsed; set bit; verify else BadSignature (revert undoes bit).
    function _consume(bytes32 root, uint32 leaf, bytes32 d, bytes calldata sig, uint8 action) private {
        if (leaf >= LEAVES) revert LeafOutOfRange(leaf);
        uint256 w = leaf >> 8;
        uint256 bit = uint256(1) << (leaf & 255);
        uint256 word = _used[root][w];
        if (word & bit != 0) revert KeyAlreadyUsed(root, leaf);
        _used[root][w] = word | bit;
        if (!verifier.verify(d, root, leaf, sig)) revert BadSignature();
        emit KeyUsed(root, leaf, action);
    }
}
