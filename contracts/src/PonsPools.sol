// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// Uniswap v4 types and calls, reduced to what one swap needs. Same ABI as v4-core.
struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPoolManager {
    function unlock(bytes calldata data) external returns (bytes memory);
    /// @return delta Upper 128 bits: currency0, lower 128 bits: currency1. Negative is owed to the pool.
    function swap(PoolKey memory key, SwapParams memory params, bytes calldata hookData) external returns (int256 delta);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
    function take(address currency, address to, uint256 amount) external;
}

/// The launch record of both Pons factories. Field order is the ABI.
struct LaunchedToken {
    address token;
    address curve;
    address deployer;
    address creatorFeeRecipient;
    address pairToken;
    uint256 graduationThreshold;
    uint24 poolFee;
    int24 tickSpacing;
    uint16 creatorTaxBps;
    bool buybackEnabled;
    uint8 phase;
    uint256 sweptQuote;
    uint256 sweptTokens;
    uint256 sweptAt;
    bool exists;
}

interface IPonsFactory {
    function getLaunchedToken(address token) external view returns (LaunchedToken memory);
}

interface IPonsCurveFactory is IPonsFactory {
    /// One hook for every graduated launch; immutable in the factory.
    function memeHook() external view returns (address);
}

interface IPonsInstantFactory is IPonsFactory {
    function hookOf(address token) external view returns (address);
}

/// @title PonsPools: finds the one pool Pons made for a token.
/// @dev Anybody can open other pools for the same token. Only the pool that follows from the factory's own record is ever used.
abstract contract PonsPools {
    /// GraduationPhase.PoolCreated in both factories.
    uint8 private constant POOL_CREATED = 2;

    IPoolManager public immutable poolManager;
    IPonsCurveFactory public immutable curveFactory;
    IPonsInstantFactory public immutable instantFactory;

    error NotTradable(address token);

    constructor(IPoolManager poolManager_, IPonsCurveFactory curveFactory_, IPonsInstantFactory instantFactory_) {
        poolManager = poolManager_;
        curveFactory = curveFactory_;
        instantFactory = instantFactory_;
    }

    /// @notice The pool in which this contract trades `token`. Reverts for anything Pons did not launch, for launches priced in another
    /// asset than ETH, and for tokens that are still on their bonding curve.
    function poolOf(address token) public view returns (PoolKey memory key) {
        if (token == address(0) || token == address(this) || token == address(poolManager)) revert NotTradable(token);
        LaunchedToken memory launch = curveFactory.getLaunchedToken(token);
        address hook;
        if (launch.exists) {
            hook = curveFactory.memeHook();
        } else {
            launch = instantFactory.getLaunchedToken(token);
            if (!launch.exists) revert NotTradable(token);
            hook = instantFactory.hookOf(token);
        }
        if (launch.token != token || launch.pairToken != address(0) || launch.phase != POOL_CREATED || hook == address(0)) revert NotTradable(token);
        // ETH is address 0, so it is always currency0.
        key = PoolKey({currency0: address(0), currency1: token, fee: launch.poolFee, tickSpacing: launch.tickSpacing, hooks: hook});
    }
}
