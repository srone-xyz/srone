// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SroneVault} from "../../src/SroneVault.sol";

/// Calls the vault back with prepared data at the moment of a transfer, a swap or a payment, and remembers what came of it.
contract Caller {
    address public target;
    bytes public data;
    uint256 public value;
    uint256 public tries;
    uint256 public successes;
    bytes public answer;

    function arm(address target_, bytes calldata data_, uint256 value_) external {
        (target, data, value, tries, successes) = (target_, data_, value_, 0, 0);
    }

    function _fire() internal {
        if (target == address(0)) return;
        tries++;
        (bool ok, bytes memory r) = target.call{value: value}(data);
        if (ok) successes++;
        answer = r;
    }
}

contract HostileReceiver is Caller {
    bool public refuse;
    bool public burnGas;

    function set(bool refuse_, bool burnGas_) external {
        (refuse, burnGas) = (refuse_, burnGas_);
    }

    receive() external payable {
        if (refuse) revert("no");
        if (burnGas) while (true) {}
        _fire();
    }
}

contract HostileHook is Caller {
    receive() external payable {}

    function beforeSwap(address) external {
        _fire();
    }
}

contract HostileToken is ERC20, Caller {
    uint256 public transferFeeBps;
    bool public frozen;
    mapping(address => uint256) public lie;

    constructor() ERC20("Hostile", "HOST") {
        _mint(msg.sender, 1e27);
    }

    receive() external payable {}

    function setFee(uint256 bps) external {
        transferFeeBps = bps;
    }

    function freeze(bool on) external {
        frozen = on;
    }

    function burnFrom(address who, uint256 amount) external {
        _burn(who, amount);
    }

    function setLie(address who, uint256 more) external {
        lie[who] = more;
    }

    function balanceOf(address who) public view override returns (uint256) {
        return super.balanceOf(who) + lie[who];
    }

    function _update(address from, address to, uint256 amount) internal override {
        require(!frozen, "frozen");
        if (from != address(0) && to != address(0)) {
            _fire();
            uint256 cut = (amount * transferFeeBps) / 10_000;
            if (cut > 0) super._update(from, address(0xdead), cut);
            super._update(from, to, amount - cut);
        } else {
            super._update(from, to, amount);
        }
    }
}
