// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Test-only tokens for the vault's adversarial suite.

contract TestToken is ERC20 {
    constructor(string memory n) ERC20(n, n) {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Charges `feeBps` on every transfer (burned), like a fee-on-transfer token.
contract FeeOnTransferToken is ERC20 {
    uint256 public feeBps;

    constructor(uint256 feeBps_) ERC20("Fee", "FEE") {
        feeBps = feeBps_;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value * feeBps / 10_000;
            super._update(from, address(0), fee);
            value -= fee;
        }
        super._update(from, to, value);
    }
}

/// USDT-style: transfer / transferFrom return nothing.
contract NoReturnToken {
    string public constant name = "NoReturn";
    string public constant symbol = "NRT";
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function approve(address s, uint256 a) external {
        allowance[msg.sender][s] = a;
    }

    function transfer(address to, uint256 a) external {
        require(balanceOf[msg.sender] >= a, "balance");
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
    }

    function transferFrom(address from, address to, uint256 a) external {
        require(balanceOf[from] >= a && allowance[from][msg.sender] >= a, "balance/allowance");
        allowance[from][msg.sender] -= a;
        balanceOf[from] -= a;
        balanceOf[to] += a;
    }
}

/// Transfers out can be switched to revert (or to return false) after deposit.
contract BrokenToken is ERC20 {
    uint8 public mode; // 0 normal, 1 revert on transfer, 2 return false on transfer, 3 burn all gas

    constructor() ERC20("Broken", "BRK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setMode(uint8 m) external {
        mode = m;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        if (mode == 1) revert("BrokenToken: transfer disabled");
        if (mode == 2) return false;
        if (mode == 3) {
            while (true) {}
        }
        return super.transfer(to, value);
    }
}

/// Returns garbage (a 64-byte word pair that is not `true`) from transfer.
contract WeirdReturnToken is ERC20 {
    constructor() ERC20("Weird", "WRD") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        super.transfer(to, value);
        assembly {
            mstore(0, 2)
            mstore(32, 1)
            return(0, 64)
        }
    }
}

/// Calls a configurable hook on the receiver side of every transfer (reentrancy probe).
contract ReentrantToken is ERC20 {
    address public hookTarget;
    bytes public hookData;
    bool public lastHookOk;
    bytes public lastHookRet;

    constructor() ERC20("Reenter", "RNT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setHook(address target, bytes calldata data) external {
        hookTarget = target;
        hookData = data;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (hookTarget != address(0) && from != address(0)) {
            address t = hookTarget;
            hookTarget = address(0); // one shot
            (lastHookOk, lastHookRet) = t.call(hookData);
        }
    }
}

/// ETH recipient that tries to re-enter `target` with `data` when it receives ETH.
contract ReentrantReceiver {
    address public target;
    bytes public data;
    bool public lastOk;
    bytes public lastRet;
    bool public revertOnReceive;

    function configure(address t, bytes calldata d, bool revertOnReceive_) external {
        target = t;
        data = d;
        revertOnReceive = revertOnReceive_;
    }

    /// Lets the test act through this contract (e.g. to set a root / deposit as this account).
    function exec(address to, uint256 value, bytes calldata d) external returns (bytes memory) {
        (bool ok, bytes memory ret) = to.call{value: value}(d);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }

    receive() external payable {
        if (target != address(0)) {
            (lastOk, lastRet) = target.call(data);
        }
        if (revertOnReceive) revert("ReentrantReceiver: no thanks");
    }
}

/// Forces ETH into an address without calling it (selfdestruct from another contract, test-only).
contract ForceSend {
    constructor(address payable to) payable {
        selfdestruct(to);
    }
}
