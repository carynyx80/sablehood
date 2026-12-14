// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {BtcLib} from "../src/bridge/BtcLib.sol";
import {BtcHeaderRelay} from "../src/bridge/BtcHeaderRelay.sol";
import {DepositRegistry} from "../src/bridge/DepositRegistry.sol";
import {IBtcHeaderRelay, IDepositRegistry, IReserveLedger, ISableSats} from "../src/bridge/IBtcBridge.sol";
import {ReserveLedger} from "../src/bridge/ReserveLedger.sol";
import {SableBridge} from "../src/bridge/SableBridge.sol";
import {SableSats} from "../src/bridge/SableSats.sol";

/// @notice LOCAL ONLY (anvil, chain 31337). Deploys the stage-2 bridge stack on a SIGNET_MODE relay
///         checkpointed at a synthetic regtest-difficulty header mined here, then extends the relay by
///         LOCAL_BTC_BLOCKS empty blocks. Used by the services integration test; never for a real network.
///
///         forge script script/DeployLocalStack.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
///             --private-key <anvil key> --offline
///
///         Roles default to the broadcaster: LOCAL_GOVERNOR, LOCAL_OPERATOR, LOCAL_ATTESTER, LOCAL_GUARDIAN.
///         Addresses and deploy transactions are read from broadcast/DeployLocalStack.s.sol/31337/run-latest.json.
contract DeployLocalStack is Script {
    uint32 internal constant REGTEST_BITS = 0x207fffff;

    function _le32(uint256 v) internal pure returns (bytes4) {
        uint32 x = uint32(v);
        return bytes4(((x & 0xff) << 24) | ((x & 0xff00) << 8) | ((x & 0xff0000) >> 8) | (x >> 24));
    }

    function _mine(bytes32 prev, bytes32 root, uint32 ts) internal view returns (bytes memory h, bytes32 hash) {
        (uint256 target,,) = BtcLib.decodeCompact(REGTEST_BITS);
        for (uint256 nonce = 0;; ++nonce) {
            h = abi.encodePacked(_le32(0x20000000), prev, root, _le32(ts), _le32(REGTEST_BITS), _le32(nonce));
            hash = BtcLib.hash256(h);
            if (BtcLib.hashToUint(hash) <= target) return (h, hash);
        }
    }

    address internal governor;
    address internal operator;
    address internal attester;
    address internal guardian;
    BtcHeaderRelay internal relay;
    DepositRegistry internal registry;
    ReserveLedger internal ledger;
    SableSats internal sats;
    SableBridge internal bridge;

    function run() external {
        require(block.chainid == 31337, "DeployLocalStack: local anvil (31337) only");
        address me = msg.sender;
        governor = vm.envOr("LOCAL_GOVERNOR", me);
        operator = vm.envOr("LOCAL_OPERATOR", me);
        attester = vm.envOr("LOCAL_ATTESTER", me);
        guardian = vm.envOr("LOCAL_GUARDIAN", me);
        uint256 blocks = vm.envOr("LOCAL_BTC_BLOCKS", uint256(12));

        // synthetic Bitcoin chain: genesis one day in the past, one block per 10 minutes
        uint32 t = uint32(block.timestamp - 1 days);
        (bytes memory genesis, bytes32 tip) = _mine(bytes32(0), keccak256("local genesis"), t);

        vm.startBroadcast();
        relay = new BtcHeaderRelay(genesis, 0, BtcLib.work(REGTEST_BITS), new uint32[](0), true);
        registry = new DepositRegistry(governor, operator);
        _deployLinked(me);
        _extend(tip, t, blocks);
        vm.stopBroadcast();

        console.log("BtcHeaderRelay", address(relay));
        console.log("DepositRegistry", address(registry));
        console.log("ReserveLedger", address(ledger));
        console.log("SableSats", address(sats));
        console.log("SableBridge", address(bridge));
    }

    /// @dev ReserveLedger, SableSats and SableBridge reference each other: predict the next two addresses.
    function _deployLinked(address me) internal {
        uint256 nonce = vm.getNonce(me);
        address predictedSats = vm.computeCreateAddress(me, nonce + 1);
        address predictedBridge = vm.computeCreateAddress(me, nonce + 2);
        ledger = new ReserveLedger(
            IBtcHeaderRelay(address(relay)), ISableSats(predictedSats), predictedBridge, governor, attester, 2 hours
        );
        sats = new SableSats("Sable Sats", "sbSATS", predictedBridge);
        address[] memory guardians = new address[](1);
        guardians[0] = guardian;
        bridge = new SableBridge(
            IBtcHeaderRelay(address(relay)),
            IDepositRegistry(address(registry)),
            ISableSats(address(sats)),
            IReserveLedger(address(ledger)),
            governor,
            guardians,
            SableBridge.Params({
                minConf: 6,
                minDepositSats: 10_000,
                perDepositCapSats: 10_000_000,
                mintLimitPer24hSats: 200_000_000,
                globalSupplyCapSats: 1_000_000_000,
                minWithdrawalSats: 20_000,
                payoutSlaSec: 24 hours,
                pauseExpirySec: 14 days
            })
        );
        require(address(bridge) == predictedBridge && address(sats) == predictedSats, "address prediction");
    }

    function _extend(bytes32 tip, uint32 t, uint256 blocks) internal {
        if (blocks == 0) return;
        bytes memory batch;
        for (uint256 i = 0; i < blocks; ++i) {
            t += 600;
            (bytes memory h, bytes32 hash) = _mine(tip, keccak256(abi.encode("local coinbase", i + 1)), t);
            batch = abi.encodePacked(batch, h);
            tip = hash;
        }
        relay.submitHeaders(batch);
    }
}
