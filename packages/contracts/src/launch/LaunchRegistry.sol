// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPonsV2BondingCurve, IPonsV2LaunchFactory} from "./IPonsV2.sol";

/// @title LaunchRegistry
/// @notice Records which Pons v2 launches were made through this app's launch page, so the app lists only those.
///
///         The launch itself happens on Pons' own factory, called directly by the creator's wallet, so Pons records
///         the creator as the launch's `deployer` and fee recipient. This contract never launches, holds funds or
///         touches a token. In the same flow, right after the launch confirms, the creator calls `register(token)`.
///         Registration is accepted only when, read from Pons' own contracts at call time:
///           1. the factory has a launch record for `token` (it is a real Pons v2 launch of that factory);
///           2. the record's `deployer` (the immutable original launcher, not the transferable fee recipient)
///              is `msg.sender`, so nobody can list someone else's token;
///           3. the record's curve agrees it belongs to this token and this factory;
///           4. the launch is paired with `pairToken`, the one quote asset fixed at deploy (the BTC token). An
///              ETH-paired launch (pair token zero) or a launch priced in any other asset is refused;
///           5. the launch is fresh: no more than `registrationWindow` seconds have passed since the curve's
///              `launchedAt`, so old Pons tokens cannot be pulled in after the fact.
///
///         Limits, stated plainly: a contract cannot see which website built a transaction. A creator who launched
///         elsewhere and then calls `register` by hand inside the window is indistinguishable from one who used the
///         launch page. The checks above make that a deliberate act by the token's own creator, within minutes of
///         launch, and never a listing of somebody else's token.
///
///         Which assets a launch may be paired with is decided by Pons (`approvedPairTokens` on the factory is
///         Pons-owner-gated). This contract only narrows the list to one asset; it cannot approve one.
///
///         No owner, no admin, no upgrade, no pause, no delisting. The factory, pair token and window are fixed at
///         deploy.
contract LaunchRegistry {
    /// @notice Longest window the constructor accepts, so a mis-typed deploy cannot open registration for months.
    uint256 public constant MAX_REGISTRATION_WINDOW = 1 days;

    struct Entry {
        address creator;
        address curve;
        uint64 launchedAt;
        uint64 registeredAt;
        uint64 index;
    }

    IPonsV2LaunchFactory public immutable ponsFactory;
    /// @notice The only Pons quote asset a listed launch may be paired with (the BTC token on this chain).
    address public immutable pairToken;
    uint256 public immutable registrationWindow;

    address[] private _tokens;
    mapping(address token => Entry) private _entries;

    event LaunchRegistered(
        address indexed token, address indexed creator, address indexed curve, uint256 launchedAt, uint256 index
    );

    error ZeroAddress();
    error BadWindow(uint256 window);
    error NotAPonsLaunch(address token);
    error NotLaunchCreator(address caller, address creator);
    error CurveMismatch(address token, address curve);
    error WrongPairToken(address token, address pairToken, address expected);
    error RegistrationClosed(uint256 launchedAt, uint256 closedAt);
    error AlreadyRegistered(address token);

    constructor(IPonsV2LaunchFactory ponsFactory_, address pairToken_, uint256 registrationWindow_) {
        if (address(ponsFactory_) == address(0) || pairToken_ == address(0)) revert ZeroAddress();
        if (registrationWindow_ == 0 || registrationWindow_ > MAX_REGISTRATION_WINDOW) {
            revert BadWindow(registrationWindow_);
        }
        ponsFactory = ponsFactory_;
        pairToken = pairToken_;
        registrationWindow = registrationWindow_;
    }

    /// @notice Lists `token` as launched through this app. Callable only by the token's Pons launcher.
    function register(address token) external returns (uint256 index) {
        if (_entries[token].creator != address(0)) revert AlreadyRegistered(token);

        IPonsV2LaunchFactory.LaunchedToken memory launch = ponsFactory.getLaunchedToken(token);
        if (!launch.exists || launch.token != token || launch.curve == address(0)) revert NotAPonsLaunch(token);
        if (launch.deployer != msg.sender) revert NotLaunchCreator(msg.sender, launch.deployer);
        if (launch.pairToken != pairToken) revert WrongPairToken(token, launch.pairToken, pairToken);

        IPonsV2BondingCurve curve = IPonsV2BondingCurve(launch.curve);
        if (curve.token() != token || curve.factory() != address(ponsFactory)) {
            revert CurveMismatch(token, launch.curve);
        }

        uint256 launchedAt = curve.launchedAt();
        uint256 closesAt = launchedAt + registrationWindow;
        if (launchedAt == 0 || block.timestamp > closesAt) revert RegistrationClosed(launchedAt, closesAt);

        index = _tokens.length;
        _tokens.push(token);
        _entries[token] = Entry({
            creator: msg.sender,
            curve: launch.curve,
            launchedAt: uint64(launchedAt),
            registeredAt: uint64(block.timestamp),
            index: uint64(index)
        });
        emit LaunchRegistered(token, msg.sender, launch.curve, launchedAt, index);
    }

    /// @notice Number of registered launches.
    function launchCount() external view returns (uint256) {
        return _tokens.length;
    }

    /// @notice Registered token at `index` (registration order, oldest first).
    function launchAt(uint256 index) external view returns (address) {
        return _tokens[index];
    }

    /// @notice Up to `limit` registered tokens starting at `offset` (registration order). Empty past the end.
    function launches(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 n = _tokens.length;
        if (offset >= n) return new address[](0);
        uint256 end = offset + limit > n ? n : offset + limit;
        page = new address[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            page[i - offset] = _tokens[i];
        }
    }

    /// @notice Whether `token` was registered here.
    function isRegistered(address token) external view returns (bool) {
        return _entries[token].creator != address(0);
    }

    /// @notice The registration record for `token` (all zero when not registered).
    function entryOf(address token) external view returns (Entry memory) {
        return _entries[token];
    }
}
