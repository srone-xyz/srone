// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {LaunchedToken, PoolKey, SwapParams} from "../../src/PonsPools.sol";

contract MockToken is ERC20 {
    constructor() ERC20("Mock", "MOCK") {
        _mint(msg.sender, 1e27);
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

interface IUnlock {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}

/// The PoolManager calls the vault uses, with the same delta rules: nobody leaves `unlock` owing or being owed anything.
/// Price is fixed per token, so the results are known in advance. The real one is used by the fork suite.
contract MockPoolManager {
    mapping(address token => uint256) public perEth;
    mapping(address who => mapping(address currency => int256)) public delta;
    uint256 public open;
    address public synced;
    uint256 public syncedBalance;
    bool public locked = true;
    // Ways to misbehave.
    uint256 public fillBps = 10_000;
    uint256 public extraEthTaken;

    receive() external payable {}

    function setPrice(address token, uint256 tokensPerEth) external {
        perEth[token] = tokensPerEth;
    }

    function setFill(uint256 bps) external {
        fillBps = bps;
    }

    function unlock(bytes calldata data) external returns (bytes memory r) {
        require(locked, "AlreadyUnlocked");
        locked = false;
        r = IUnlock(msg.sender).unlockCallback(data);
        require(open == 0, "CurrencyNotSettled");
        locked = true;
    }

    function _add(address who, address currency, int256 d) private {
        int256 a = delta[who][currency];
        delta[who][currency] = a + d;
        if (a == 0 && a + d != 0) open++;
        if (a != 0 && a + d == 0) open--;
    }

    function swap(PoolKey memory key, SwapParams memory p, bytes calldata) external returns (int256) {
        require(!locked && p.amountSpecified < 0, "swap");
        uint256 rate = perEth[key.currency1];
        require(rate > 0, "PoolNotInitialized");
        if (key.hooks.code.length > 0) IHookLike(key.hooks).beforeSwap(msg.sender);
        uint256 input = (uint256(-p.amountSpecified) * fillBps) / 10_000;
        // 1% each way, like the hook of a real pool.
        uint256 output = p.zeroForOne ? (input * 99 * rate) / (100 * 1e18) : (input * 99 * 1e18) / (100 * rate);
        (int256 d0, int256 d1) = p.zeroForOne ? (-int256(input), int256(output)) : (int256(output), -int256(input));
        _add(msg.sender, address(0), d0);
        _add(msg.sender, key.currency1, d1);
        return (d0 << 128) | int256(uint256(uint128(int128(d1))));
    }

    function sync(address currency) external {
        synced = currency;
        syncedBalance = currency == address(0) ? 0 : IERC20(currency).balanceOf(address(this));
    }

    function settle() external payable returns (uint256 paid) {
        if (synced == address(0)) {
            paid = msg.value;
        } else {
            require(msg.value == 0, "NonzeroNativeValue");
            paid = IERC20(synced).balanceOf(address(this)) - syncedBalance;
        }
        _add(msg.sender, synced, int256(paid));
        synced = address(0);
    }

    function take(address currency, address to, uint256 amount) external {
        _add(msg.sender, currency, -int256(amount));
        if (currency == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            require(ok, "NativeTransferFailed");
        } else {
            IERC20(currency).transfer(to, amount);
        }
    }
}

interface IHookLike {
    function beforeSwap(address sender) external;
}

contract MockFactory {
    mapping(address token => LaunchedToken) private _launches;
    address public memeHook;
    mapping(address token => address) public hookOf;

    function setHook(address hook) external {
        memeHook = hook;
    }

    function launch(address token, address pair, uint8 phase, address hook) external {
        LaunchedToken storage l = _launches[token];
        l.token = token;
        l.pairToken = pair;
        l.tickSpacing = 200;
        l.phase = phase;
        l.exists = true;
        hookOf[token] = hook;
    }

    function getLaunchedToken(address token) external view returns (LaunchedToken memory) {
        return _launches[token];
    }
}
