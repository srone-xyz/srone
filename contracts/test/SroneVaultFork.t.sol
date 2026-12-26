// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SroneVault} from "../src/SroneVault.sol";
import {PonsPools, PoolKey} from "../src/PonsPools.sol";
import {VaultWorld} from "./helpers/VaultWorld.sol";

/// Real Pons factories, hooks, tokens and the real Uniswap v4 PoolManager, on a copy of Robinhood Chain.
///   node scripts/rpc-relay.mjs &
///   FORK=true forge test --match-contract Fork --fork-url http://127.0.0.1:49411 -vv
/// Proofs are replaced by the same rules in Solidity. scripts/fork-cycle.mts runs the same way with real proofs.
contract SroneVaultForkTest is VaultWorld {
    address constant PM = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address constant CURVE_FACTORY = 0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e;
    address constant INSTANT_FACTORY = 0x134216dE473810945cD63d6c874e7a5c42E64ced;
    uint256 constant LARGE = 0.05 ether;
    address relayer = makeAddr("relayer");
    address receiver = makeAddr("receiver");
    address[] tradable;

    function setUp() public {
        if (!vm.envOr("FORK", false)) vm.skip(true);
        address[] memory team = new address[](1);
        team[0] = address(this);
        vault = _makeVault(PM, CURVE_FACTORY, INSTANT_FACTORY, address(this), team);
        vm.deal(address(this), 100 ether);
        // Launched by the instant factory.
        tradable.push(0x52EBc3753eFd91476102fBb261CC4C9A92de57A1);
        tradable.push(0xfEC6791013c94f4078E508584a18FF13cF5bC8D6);
        tradable.push(0xDbb5a2C44da7bf2219902F800593E35f0fe88cc8);
        // Left their bonding curve for a pool.
        tradable.push(0x9AA68a205954083361669187E79809b459658c14);
        tradable.push(0x1e786d31934fC64F450eE47e3F61B41516312f4E);
    }

    receive() external payable {}

    function test_fork_buy_sell_and_leave_in_kind() public {
        for (uint256 i; i < tradable.length; ++i) {
            address token = tradable[i];
            uint256 id = _deposit(address(this), 1, LARGE);
            uint256 g = gasleft();
            (uint256 t, uint256 got) = _buy(id, NONE, token, 0.04 ether, 0.0002 ether, relayer);
            g -= gasleft();
            assertEq(IERC20(token).balanceOf(address(vault)), got);
            assertEq(vault.held(token), got);
            (uint256 e, uint256 back) = _sell(t, NONE, got / 2, 0.0002 ether, relayer);
            assertGt(back, 0.012 ether, "more than 60% of half the money");
            uint256 rest = notes.length - 2; // change of the sell
            assertEq(notes[rest].asset, token);
            _withdraw(rest, NONE, notes[rest].amount, receiver, 0, address(0));
            assertEq(IERC20(token).balanceOf(receiver), got - got / 2);
            assertEq(vault.held(token), 0);
            _withdraw(e, NONE, notes[e].amount, receiver, 0, address(0));
            emit log_named_address("token", token);
            emit log_named_decimal_uint("  ETH back for half of 0.04", back, 18);
            emit log_named_uint("  gas of the buy without the proof", g);
            assertEq(address(vault).balance, vault.held(ETH));
        }
    }

    function test_fork_largest_hourly_buy() public {
        for (uint256 i; i < 20; ++i) _deposit(address(this), 1, LARGE);
        uint256 spentNow;
        while (spentNow < 1 ether) {
            uint256 k = 2 * (spentNow / 0.1 ether);
            _buy(k, k + 1, tradable[0], 0.1 ether, 0, address(0));
            spentNow += 0.1 ether;
        }
        (uint256 exits, uint256 buys) = vault.rooms();
        assertEq(buys, 0);
        assertEq(exits, 1 ether);
        assertEq(address(vault).balance, 0);
        assertEq(IERC20(tradable[0]).balanceOf(address(vault)), vault.held(tradable[0]));
    }

    function test_fork_refuses_everything_else() public {
        uint256 id = _deposit(address(this), 1, LARGE);
        address[4] memory no = [
            0x2bFb3Edf3f7282453A4eC1B91deC87AbcA37F505, // still on its bonding curve
            0xe5D966Eb5799C9C4b36F1b9cfcc04874128425A6, // priced in another token
            0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168, // USDG, not a Pons token
            0xb0992820E760d836549ba69BC7598b4af75dEE03 // a stock token
        ];
        for (uint256 i; i < 4; ++i) {
            (SroneVault.Spend memory s,) = _spend(id, NONE, LARGE, false);
            SroneVault.Trade memory t = _trade(no[i], LARGE, 1, 0, address(0));
            vm.expectRevert(abi.encodeWithSelector(PonsPools.NotTradable.selector, no[i]));
            vault.buy(s, t);
        }
    }

    /// The factory of instant launches can be replaced by its owner after eight hours. If it breaks, tokens still leave.
    function test_fork_broken_factory_does_not_lock_tokens() public {
        uint256 id = _deposit(address(this), 1, LARGE);
        (uint256 t, uint256 got) = _buy(id, NONE, tradable[0], LARGE, 0, address(0));
        vm.etch(INSTANT_FACTORY, hex"fd");
        (SroneVault.Spend memory s,) = _spend(t, NONE, got, false);
        SroneVault.Trade memory trade = _trade(tradable[0], got, 1, 0, address(0));
        vm.expectRevert();
        vault.sell(s, trade);
        _withdraw(t, NONE, got, receiver, 0, address(0));
        assertEq(IERC20(tradable[0]).balanceOf(receiver), got);
    }
}
