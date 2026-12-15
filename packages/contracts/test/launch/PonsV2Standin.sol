// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPonsV2LaunchFactory} from "../../src/launch/IPonsV2.sol";

/// @dev Test-only stand-in for the Pons v2 factory and curve. It implements the exact external ABI the
///      registry reads (getLaunchedToken; curve token/factory/launchedAt) and the launch entry points' caller
///      semantics: a direct launchToken records msg.sender as `deployer`; launchTokenFor, callable only by the
///      configured forwarder, records the forwarded original launcher. Nothing else of Pons is modelled.
contract StandinCurve {
    address public token;
    address public immutable factory;
    uint256 public launchedAt;

    constructor(address factory_) {
        factory = factory_;
    }

    function initialize(address token_) external {
        require(msg.sender == factory, "only factory");
        token = token_;
        launchedAt = block.timestamp;
    }

    /// @dev Lets a test point a curve at another token to exercise the registry's cross-check.
    function forceToken(address token_) external {
        token = token_;
    }
}

contract StandinToken {
    string public name;
    address public immutable curve;

    constructor(string memory name_, address curve_) {
        name = name_;
        curve = curve_;
    }
}

contract PonsV2FactoryStandin is IPonsV2LaunchFactory {
    mapping(address => LaunchedToken) internal _launched;
    address public launchForwarder;

    event TokenLaunched(
        address indexed token,
        address indexed curve,
        address indexed deployer,
        address pairToken,
        uint256 launchConfigId,
        uint256 graduationThreshold
    );

    function setLaunchForwarder(address f) external {
        launchForwarder = f;
    }

    /// @dev `pairToken` is recorded as given (zero = native ETH), as Pons records the launch's quote asset.
    function launchToken(string calldata name, address creatorFeeRecipient, address pairToken)
        external
        payable
        returns (address token, address curve)
    {
        return _launch(name, creatorFeeRecipient, msg.sender, pairToken);
    }

    function launchTokenFor(
        string calldata name,
        address creatorFeeRecipient,
        address originalDeployer,
        address pairToken
    ) external payable returns (address token, address curve) {
        require(msg.sender == launchForwarder, "NotLaunchForwarder");
        return _launch(name, creatorFeeRecipient, originalDeployer, pairToken);
    }

    function _launch(string calldata name, address creatorFeeRecipient, address deployer, address pairToken)
        internal
        returns (address token, address curve)
    {
        StandinCurve c = new StandinCurve(address(this));
        StandinToken t = new StandinToken(name, address(c));
        c.initialize(address(t));
        token = address(t);
        curve = address(c);
        LaunchedToken storage l = _launched[token];
        l.token = token;
        l.curve = curve;
        l.deployer = deployer;
        l.creatorFeeRecipient = creatorFeeRecipient == address(0) ? deployer : creatorFeeRecipient;
        l.pairToken = pairToken;
        l.graduationThreshold = 4.2 ether;
        l.tickSpacing = 200;
        l.exists = true;
        emit TokenLaunched(token, curve, deployer, pairToken, 0, l.graduationThreshold);
    }

    /// @dev Mirrors Pons' transferCreatorFeeRecipient: changes the fee recipient, never the deployer.
    function transferCreatorFeeRecipient(address token, address newRecipient) external {
        require(msg.sender == _launched[token].creatorFeeRecipient, "NotCreatorFeeRecipient");
        _launched[token].creatorFeeRecipient = newRecipient;
    }

    function getLaunchedToken(address token) external view returns (LaunchedToken memory) {
        return _launched[token];
    }
}

/// @dev Stand-in for Pons' launch-and-buy router: forwards its caller as the original launcher.
contract LaunchForwarderStandin {
    PonsV2FactoryStandin public immutable factory;

    constructor(PonsV2FactoryStandin factory_) {
        factory = factory_;
    }

    function launchAndBuy(string calldata name, address creatorFeeRecipient, address pairToken)
        external
        returns (address, address)
    {
        return factory.launchTokenFor(name, creatorFeeRecipient, msg.sender, pairToken);
    }
}

/// @dev Stand-in for a BTC ERC-20 used as a Pons quote asset. The registry only compares its address; it has code
///      so the deploy script's pre-flight accepts it.
contract StandinBtc {
    string public constant symbol = "cbBTC";
    uint8 public constant decimals = 8;
}

/// @dev A factory that answers getLaunchedToken for any address with a forged record, to prove the registry
///      binds to one factory address and checks the curve back.
contract ForgingFactory is IPonsV2LaunchFactory {
    address public curve;
    address public pairToken;

    function setCurve(address c) external {
        curve = c;
    }

    function setPairToken(address p) external {
        pairToken = p;
    }

    function getLaunchedToken(address token) external view returns (LaunchedToken memory l) {
        l.token = token;
        l.curve = curve;
        l.deployer = tx.origin;
        l.pairToken = pairToken;
        l.exists = true;
    }
}
