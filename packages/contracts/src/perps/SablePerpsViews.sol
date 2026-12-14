// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {PerpsMath} from "./PerpsMath.sol";
import {SablePerps} from "./SablePerps.sol";
import {SablePerpsCalc} from "./SablePerpsCalc.sol";
import {ISableOracle} from "./interfaces/ISableOracle.sol";
import {IPerpsAggregates} from "./interfaces/IPerpsAggregates.sol";

/// @title SablePerpsViews
/// @notice Read-only companion of one SablePerps deployment (keepers, indexer, web): struct-shaped getters, health
///         and liquidation price with funding/borrow projected to now, and the margin quantum-mode digests of
///         section 4.4. It reads only SablePerps' public getters and SablePerpsCalc; it holds no state and is a
///         separate contract only to keep SablePerps under EIP-170.
contract SablePerpsViews {
    using SafeCast for uint256;

    SablePerps public immutable perps;
    SablePerpsCalc public immutable calc;
    ISableOracle public immutable oracle;

    bytes32 internal immutable _withdrawTag;
    bytes32 internal immutable _rotateTag;
    bytes32 internal immutable _cancelTag;

    error ZeroAddress();
    error NoOpenPosition();

    constructor(SablePerps perps_) {
        if (address(perps_) == address(0)) revert ZeroAddress();
        perps = perps_;
        calc = perps_.calc();
        oracle = perps_.oracle();
        _withdrawTag = perps_.MARGIN_WITHDRAW_TAG();
        _rotateTag = perps_.MARGIN_ROTATE_TAG();
        _cancelTag = perps_.MARGIN_CANCEL_TAG();
    }

    // ------------------------------------------------------------------------------------------ digests (4.4)

    /// @notice keccak256(abi.encode(MARGIN_WITHDRAW_TAG, chainid, perps, account, rootOf(account), token, to, amount,
    ///         uint256(leaf))): what the margin key signs for `withdrawCollateral(to, amount, leaf, sig)` (token = sats).
    function marginWithdrawDigest(address account, address token, address to, uint256 amount, uint32 leaf)
        external
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                _withdrawTag,
                block.chainid,
                address(perps),
                account,
                perps.rootOf(account),
                token,
                to,
                amount,
                uint256(leaf)
            )
        );
    }

    /// @notice keccak256(abi.encode(MARGIN_ROTATE_TAG, chainid, perps, account, oldRoot, newRoot)).
    function marginRotateDigest(address account, bytes32 oldRoot, bytes32 newRoot) external view returns (bytes32) {
        return keccak256(abi.encode(_rotateTag, block.chainid, address(perps), account, oldRoot, newRoot));
    }

    /// @notice keccak256(abi.encode(MARGIN_CANCEL_TAG, chainid, perps, account, rootOf(account), uint256(nonce))).
    function marginCancelDigest(address account, uint64 nonce) external view returns (bytes32) {
        return keccak256(
            abi.encode(_cancelTag, block.chainid, address(perps), account, perps.rootOf(account), uint256(nonce))
        );
    }

    // ------------------------------------------------------------------------------------------ getters

    /// @dev The public getters return all-static tuples whose encoding is identical to the struct's.
    function getPosition(address account, uint256 market) public view returns (SablePerpsCalc.Position memory) {
        return abi.decode(_read(abi.encodeCall(perps.positions, (account, market))), (SablePerpsCalc.Position));
    }

    function getOrder(uint256 id) external view returns (SablePerps.Order memory) {
        return abi.decode(_read(abi.encodeCall(perps.orders, (id))), (SablePerps.Order));
    }

    function getMarketState(uint256 market) public view returns (SablePerps.MarketState memory) {
        return abi.decode(_read(abi.encodeCall(perps.markets, (market))), (SablePerps.MarketState));
    }

    function _read(bytes memory data) internal view returns (bytes memory ret) {
        bool ok;
        (ok, ret) = address(perps).staticcall(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    /// @notice Open interest per side (size units) and the signed skew.
    function openInterest(uint256 market) external view returns (uint256 longOI, uint256 shortOI, int256 skew) {
        SablePerps.MarketState memory s = getMarketState(market);
        longOI = s.longSide.totalSize;
        shortOI = s.shortSide.totalSize;
        skew = longOI.toInt256() - shortOI.toInt256();
    }

    // ------------------------------------------------------------------------------------------ projections

    /// @notice Calc market inputs at the current oracle price with funding/borrow indices projected to now, and
    ///         the funding rate that applies to the current skew.
    function marketView(uint256 market) public view returns (SablePerpsCalc.MarketIn memory m, int256 fundingRate) {
        SablePerps.MarketState memory s = getMarketState(market);
        m.id = market;
        m.price = oracle.getPrice(market).price;
        m.inverse = s.lastAccrual == 0 ? perps.riskConfig().isInverse(market) : s.inverse;
        m.skew = s.longSide.totalSize.toInt256() - s.shortSide.totalSize.toInt256();
        m.fundingIndex = s.fundingIndex;
        m.borrowIndex = s.borrowIndex;
        if (m.price == 0) return (m, 0);
        uint256 dt = s.lastAccrual == 0 ? 0 : block.timestamp - s.lastAccrual;
        (int256 rate, int256 dF, uint256 dB) = calc.indexDeltas(m, dt);
        m.fundingIndex += dF;
        m.borrowIndex += dB;
        fundingRate = rate;
    }

    /// @notice Health of a position at the current oracle price with funding and borrow accrued to now, and its
    ///         liquidation price (SPEC 9.3: long liquidatable at or below, short at or above; 0 /
    ///         type(uint256).max sentinels).
    function positionHealth(address account, uint256 market)
        public
        view
        returns (
            PerpsMath.PositionHealth memory h,
            int256 funding,
            uint256 borrow,
            uint256 liquidationPrice,
            uint256 price
        )
    {
        SablePerpsCalc.Position memory p = getPosition(account, market);
        if (p.size == 0) revert NoOpenPosition();
        (SablePerpsCalc.MarketIn memory m,) = marketView(market);
        price = m.price;
        (h, funding, borrow, liquidationPrice) = calc.health(m, p);
    }

    function isLiquidatable(address account, uint256 market) external view returns (bool) {
        (PerpsMath.PositionHealth memory h,,,,) = positionHealth(account, market);
        return h.liquidatable;
    }

    /// @notice SablePerps.marketAggregates passthrough for the pool page.
    function marketAggregates() external view returns (IPerpsAggregates.MarketAggregate[] memory) {
        return perps.marketAggregates();
    }
}
