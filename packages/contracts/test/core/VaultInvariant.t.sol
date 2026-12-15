// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {PqTestBase} from "./utils/PqTestBase.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {SableVault} from "../../src/core/SableVault.sol";
import {PqGuard} from "../../src/core/PqGuard.sol";
import {TestToken, ForceSend} from "./utils/TestTokens.sol";

/// Handler for the Q8 invariants. All WOTS+ signatures are real (TS signer via vm.ffi) and pre-generated in
/// `init()` for a fixed menu of actions per actor and root; the fuzzer then picks actions in any order.
contract VaultHandler is PqTestBase {
    SableVault public vault;
    TestToken public tok;
    address public owner;
    address public constant SINK = address(0x51A4);
    uint256 public constant AMT = 1_000;

    address[3] public actors;
    bytes32[3] internal masters;
    /// roots[i][e] = root of actor i at epoch e (0 initial, 1 after rotation)
    bytes32[2][3] public roots;

    uint32 internal constant W_LEAVES = 4; // withdraw leaves 0..3 per root (token alternates tok / native)
    uint32 internal constant C_BASE = 10; // cancel leaves 10..13 for nonces 1..4
    uint64 internal constant C_NONCES = 4;
    uint32 internal constant ROT_OLD_LEAF = 20;
    uint32 internal constant ROT_NEW_LEAF = 30;

    // pre-generated signatures
    mapping(bytes32 => mapping(uint32 => bytes)) internal wSig; // root => leaf => withdraw sig
    mapping(bytes32 => mapping(uint64 => bytes)) internal cSig; // root => nonce => cancel sig
    mapping(uint256 => bytes) internal rotOld; // actor => sig by epoch-0 tree
    mapping(uint256 => bytes) internal rotNew; // actor => sig by epoch-1 tree
    mapping(bytes32 => uint32) internal nextW; // root => next withdraw leaf to try

    // ghosts
    mapping(bytes32 => mapping(uint32 => uint256)) public consumed; // successful uses of (root, leaf)
    uint256 public maxConsumed;
    mapping(address => mapping(uint64 => uint256)) public executedCount;
    uint256 public maxExecuted;
    mapping(bytes32 => address) public firstOwner;
    bool public rootOwnerChanged;
    bool public ownerLoweredBalance;
    bool public closedRegainedRoot;
    uint256 public calls;
    /// successful actions, for the run summary
    uint256 public okWithdraw;
    uint256 public okCancel;
    uint256 public okRotate;
    uint256 public okExit;
    uint256 public okClaim;
    uint256 public okSweep;

    // the last successful withdraw, for replay attempts
    address internal lastAccount;
    bytes32 internal lastRoot;
    uint32 internal lastLeaf;
    address internal lastToken;

    constructor(SableVault vault_, TestToken tok_, address owner_) {
        vault = vault_;
        tok = tok_;
        owner = owner_;
        actors = [makeAddr("inv-alice"), makeAddr("inv-bob"), makeAddr("inv-carol")];
        masters = [MASTER_A, MASTER_B, MASTER_C];
    }

    function _tokenFor(uint32 leaf) internal view returns (address) {
        return leaf % 2 == 0 ? address(tok) : address(0);
    }

    /// Generates every signature the handler can use (ffi). Called once from the test's setUp.
    function init() external {
        for (uint256 i; i < 3; ++i) {
            for (uint32 e; e < 2; ++e) {
                roots[i][e] = _treeRoot(masters[i], address(vault), e);
            }
            for (uint32 e; e < 2; ++e) {
                bytes32 r = roots[i][e];
                for (uint32 l; l < W_LEAVES; ++l) {
                    bytes32 d = keccak256(
                        abi.encode(
                            vault.WITHDRAW_TAG(),
                            block.chainid,
                            address(vault),
                            actors[i],
                            r,
                            _tokenFor(l),
                            SINK,
                            AMT,
                            uint256(l)
                        )
                    );
                    (, wSig[r][l]) = _wots(masters[i], address(vault), e, l, d);
                }
                for (uint64 n = 1; n <= C_NONCES; ++n) {
                    bytes32 d = keccak256(
                        abi.encode(vault.CANCEL_TAG(), block.chainid, address(vault), actors[i], r, uint256(n))
                    );
                    (, cSig[r][n]) = _wots(masters[i], address(vault), e, C_BASE + uint32(n) - 1, d);
                }
            }
            bytes32 rd = vault.rotateDigest(actors[i], roots[i][0], roots[i][1]);
            (, rotOld[i]) = _wots(masters[i], address(vault), 0, ROT_OLD_LEAF, rd);
            (, rotNew[i]) = _wots(masters[i], address(vault), 1, ROT_NEW_LEAF, rd);
            vm.deal(actors[i], 1_000 ether);
        }
    }

    function actor(uint256 i) external view returns (address) {
        return actors[i];
    }

    function rootAt(uint256 i, uint256 e) external view returns (bytes32) {
        return roots[i][e];
    }

    // ------------------------------------------------------------------ bookkeeping helpers

    function _markConsumed(bytes32 r, uint32 leaf) internal {
        uint256 c = ++consumed[r][leaf];
        if (c > maxConsumed) maxConsumed = c;
    }

    function _observeRoots() internal {
        for (uint256 i; i < 3; ++i) {
            for (uint256 e; e < 2; ++e) {
                bytes32 r = roots[i][e];
                address o = vault.rootOwner(r);
                if (o == address(0)) continue;
                if (firstOwner[r] == address(0)) firstOwner[r] = o;
                else if (firstOwner[r] != o) rootOwnerChanged = true;
            }
            if (vault.closed(actors[i]) && vault.rootOf(actors[i]) != bytes32(0)) closedRegainedRoot = true;
        }
    }

    /// Registers the actor's own epoch-0 root if it has none and can (keeps runs from stalling before setRoot).
    function _ensureRoot(uint256 i) internal {
        address a = actors[i];
        if (vault.rootOf(a) != bytes32(0) || vault.closed(a) || vault.rootOwner(roots[i][0]) != address(0)) return;
        vm.prank(a);
        vault.setRoot(roots[i][0]);
    }

    modifier tick() {
        ++calls;
        _;
        _observeRoots();
    }

    // ------------------------------------------------------------------ actions

    function setRoot(uint256 who, uint256 which, bool foreign) external tick {
        who %= 3;
        uint256 owner_ = foreign ? (who + 1) % 3 : who; // foreign: try to register someone else's root
        bytes32 r = roots[owner_][which % 2];
        vm.prank(actors[who]);
        try vault.setRoot(r) {} catch {}
    }

    function deposit(uint256 who, uint256 amount) external tick {
        address a = actors[who % 3];
        _ensureRoot(who % 3);
        amount = bound(amount, 1, 1e24);
        tok.mint(a, amount);
        vm.startPrank(a);
        tok.approve(address(vault), amount);
        try vault.deposit(address(tok), amount) {} catch {}
        vm.stopPrank();
    }

    function depositNative(uint256 who, uint256 amount) external tick {
        address a = actors[who % 3];
        _ensureRoot(who % 3);
        amount = bound(amount, 1, 10 ether);
        vm.prank(a);
        try vault.depositNative{value: amount}() {} catch {}
    }

    function withdraw(uint256 who) external tick {
        uint256 i = who % 3;
        address a = actors[i];
        bytes32 r = vault.rootOf(a);
        if (r == bytes32(0)) return;
        uint32 l = nextW[r];
        if (l >= W_LEAVES) return;
        address token = _tokenFor(l);
        if (vault.balanceOf(a, token) < AMT) {
            vm.startPrank(a);
            if (token == address(0)) {
                vault.depositNative{value: AMT}();
            } else {
                tok.mint(a, AMT);
                tok.approve(address(vault), AMT);
                vault.deposit(address(tok), AMT);
            }
            vm.stopPrank();
        }
        vm.prank(a);
        try vault.withdraw(token, SINK, AMT, l, wSig[r][l]) {
            _markConsumed(r, l);
            nextW[r] = l + 1;
            ++okWithdraw;
            (lastAccount, lastRoot, lastLeaf, lastToken) = (a, r, l, token);
        } catch {}
    }

    /// Replays the last successful withdraw signature (must always fail).
    function replayWithdraw() external tick {
        if (lastAccount == address(0)) return;
        vm.prank(lastAccount);
        try vault.withdraw(lastToken, SINK, AMT, lastLeaf, wSig[lastRoot][lastLeaf]) {
            _markConsumed(lastRoot, lastLeaf);
        } catch {}
    }

    function requestExit(uint256 who, bool toSink) external tick {
        address a = actors[who % 3];
        _ensureRoot(who % 3);
        vm.prank(a);
        try vault.requestExit(toSink ? SINK : a) {} catch {}
    }

    function cancelExit(uint256 who, uint256 nonceSeed, address caller) external tick {
        address a = actors[who % 3];
        bytes32 r = vault.rootOf(a);
        if (r == bytes32(0)) return;
        uint64 n = uint64(bound(nonceSeed, 1, C_NONCES));
        uint32 leaf = C_BASE + uint32(n) - 1;
        vm.prank(caller);
        try vault.cancelExit(a, n, leaf, cSig[r][n]) {
            _markConsumed(r, leaf);
            ++okCancel;
        } catch {}
    }

    function rotate(uint256 who) external tick {
        uint256 i = who % 3;
        address a = actors[i];
        vm.prank(a);
        try vault.rotateRoot(roots[i][1], ROT_OLD_LEAF, rotOld[i], ROT_NEW_LEAF, rotNew[i]) {
            _markConsumed(roots[i][0], ROT_OLD_LEAF);
            _markConsumed(roots[i][1], ROT_NEW_LEAF);
            ++okRotate;
        } catch {}
    }

    function warp(uint256 secs) external tick {
        vm.warp(block.timestamp + bound(secs, 0, 15 days));
    }

    function executeExit(uint256 who) external tick {
        address a = actors[who % 3];
        (, PqGuard.Exit memory e) = vault.exitState(a);
        vm.prank(a);
        try vault.executeExit() {
            uint256 c = ++executedCount[a][e.nonce];
            if (c > maxExecuted) maxExecuted = c;
            ++okExit;
        } catch {}
    }

    function claimClosed(uint256 who, bool native) external tick {
        address a = actors[who % 3];
        vm.prank(a);
        try vault.claimClosed(native ? address(0) : address(tok), a) {
            ++okClaim;
        } catch {}
    }

    function donate(uint256 amount, bool native) external tick {
        amount = bound(amount, 1, 1 ether);
        if (native) {
            vm.deal(address(this), amount);
            new ForceSend{value: amount}(payable(address(vault)));
        } else {
            tok.mint(address(vault), amount);
        }
    }

    /// The owner's only function; no sequence of owner calls may lower any account balance (I3).
    function ownerSweep(bool native, address to) external tick {
        if (to == address(0) || to == address(vault)) to = owner;
        address token = native ? address(0) : address(tok);
        uint256[3] memory before;
        for (uint256 i; i < 3; ++i) {
            before[i] = vault.balanceOf(actors[i], token);
        }
        vm.prank(owner);
        try vault.sweepSurplus(token, to) {
            ++okSweep;
        } catch {}
        for (uint256 i; i < 3; ++i) {
            if (vault.balanceOf(actors[i], token) < before[i]) ownerLoweredBalance = true;
        }
    }
}

contract VaultInvariantTest is StdInvariant, Test {
    VaultHandler h;
    SableVault vault;
    TestToken tok;

    function setUp() public {
        string[] memory c = new string[](2);
        c[0] = "node";
        c[1] = "--version";
        try vm.ffi(c) {}
        catch {
            vm.skip(true);
        }
        vm.warp(1_750_000_000);
        vault = new SableVault(new WotsVerifier(), makeAddr("vault-owner"));
        tok = new TestToken("INV");
        h = new VaultHandler(vault, tok, vault.owner());
        h.init();
        targetContract(address(h));
        bytes4[] memory sel = new bytes4[](16);
        sel[0] = VaultHandler.setRoot.selector;
        sel[1] = VaultHandler.deposit.selector;
        sel[2] = VaultHandler.depositNative.selector;
        sel[3] = VaultHandler.withdraw.selector;
        sel[4] = VaultHandler.replayWithdraw.selector;
        sel[5] = VaultHandler.requestExit.selector;
        sel[6] = VaultHandler.cancelExit.selector;
        sel[7] = VaultHandler.rotate.selector;
        sel[8] = VaultHandler.warp.selector;
        sel[9] = VaultHandler.executeExit.selector;
        sel[10] = VaultHandler.claimClosed.selector;
        sel[11] = VaultHandler.donate.selector;
        sel[12] = VaultHandler.ownerSweep.selector;
        // weight registration and exits a little higher so more runs reach CLOSED
        sel[13] = VaultHandler.setRoot.selector;
        sel[14] = VaultHandler.executeExit.selector;
        sel[15] = VaultHandler.requestExit.selector;
        targetSelector(FuzzSelector({addr: address(h), selectors: sel}));
    }

    /// I1: a (root, leaf) is consumed at most once.
    function invariant_I1_leafConsumedAtMostOnce() public view {
        assertLe(h.maxConsumed(), 1);
        for (uint256 i; i < 3; ++i) {
            for (uint256 e; e < 2; ++e) {
                bytes32 r = h.rootAt(i, e);
                for (uint32 l; l < 40; ++l) {
                    if (h.consumed(r, l) == 1) assertTrue(vault.isUsed(r, l));
                }
            }
        }
    }

    /// I2: for every token, sum of balances == totalHeld <= actual holdings.
    function invariant_I2_accounting() public view {
        address[2] memory tokens = [address(tok), address(0)];
        for (uint256 t; t < 2; ++t) {
            uint256 sum;
            for (uint256 i; i < 3; ++i) {
                sum += vault.balanceOf(h.actor(i), tokens[t]);
            }
            assertEq(sum, vault.totalHeld(tokens[t]));
            uint256 actual = tokens[t] == address(0) ? address(vault).balance : tok.balanceOf(address(vault));
            assertLe(vault.totalHeld(tokens[t]), actual);
        }
    }

    /// I3: no owner call sequence lowers any balance.
    function invariant_I3_ownerCannotLowerBalances() public view {
        assertFalse(h.ownerLoweredBalance());
    }

    /// I4: a closed account never regains a root.
    function invariant_I4_closedNeverRegainsRoot() public view {
        assertFalse(h.closedRegainedRoot());
        for (uint256 i; i < 3; ++i) {
            if (vault.closed(h.actor(i))) assertEq(vault.rootOf(h.actor(i)), bytes32(0));
        }
    }

    /// I5: a root has at most one rootOwner, ever.
    function invariant_I5_singleRootOwner() public view {
        assertFalse(h.rootOwnerChanged());
        for (uint256 i; i < 3; ++i) {
            for (uint256 e; e < 2; ++e) {
                bytes32 r = h.rootAt(i, e);
                address o = vault.rootOwner(r);
                if (o != address(0)) assertEq(o, h.firstOwner(r));
            }
        }
    }

    /// I6: an executed exit nonce never pays twice.
    function invariant_I6_exitPaysOnce() public view {
        assertLe(h.maxExecuted(), 1);
    }

    /// Per-run summary of successful actions (visible with -vv); shows the handler reaches every path.
    function afterInvariant() external view {
        console2.log("calls", h.calls());
        console2.log("ok withdraw / cancel / rotate", h.okWithdraw(), h.okCancel(), h.okRotate());
        console2.log("ok exit / claim / sweep", h.okExit(), h.okClaim(), h.okSweep());
    }
}
