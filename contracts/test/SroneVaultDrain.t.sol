// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SroneVault, IHonkVerifier} from "../src/SroneVault.sol";
import {IPoolManager, IPonsCurveFactory, IPonsInstantFactory} from "../src/PonsPools.sol";
import {MockFactory, MockPoolManager, MockToken} from "./helpers/MockPons.sol";

/// Accepts every proof: the worst mistake a verifier or a circuit can have.
contract BrokenVerifier {
    function verify(bytes calldata, bytes32[] calldata) external pure returns (bool) {
        return true;
    }
}

/// How fast a full vault could be emptied if proofs could be forged. The site and the README quote these numbers.
/// Buys count as a way out, because a thief can buy a token whose pool belongs to him.
contract SroneVaultDrainTest is Test {
    MockPoolManager pm = new MockPoolManager();
    MockFactory curve = new MockFactory();
    MockFactory instant = new MockFactory();
    MockToken token = new MockToken();
    SroneVault vault;
    address thief = makeAddr("thief");
    uint256 constant FULL = 5 ether;
    uint256 private _n;

    function setUp() public {
        vm.chainId(4663);
        vm.warp(1_800_000_000);
        address[] memory team = new address[](1);
        team[0] = address(this);
        vault = new SroneVault(IHonkVerifier(address(new BrokenVerifier())), IPoolManager(address(pm)), IPonsCurveFactory(address(curve)), IPonsInstantFactory(address(instant)), makeAddr("owner"), team);
        instant.launch(address(token), address(0), 2, address(0xbeef));
        pm.setPrice(address(token), 1000e18);
        token.transfer(address(pm), 1e26);
        vm.deal(address(this), FULL);
        for (uint256 i; i < 100; ++i) vault.deposit{value: 0.05 ether}(bytes32(++_n), 0);
        assertEq(vault.held(address(0)), FULL);
        // Long enough for both limits to be at their full height.
        skip(2 hours);
    }

    function _forged() private returns (SroneVault.Spend memory s) {
        s.root = vault.root();
        s.nullifiers = [bytes32(++_n), bytes32(++_n)];
        s.change = bytes32(++_n);
        s.inner = bytes32(++_n);
    }

    function _leave(address asset, uint256 amount) private {
        vault.withdraw(_forged(), SroneVault.Payment(asset, amount, thief, 0, address(0), block.timestamp));
    }

    function _buy(uint256 amount) private {
        vault.buy(_forged(), SroneVault.Trade(address(token), amount, 1, 0, address(0), block.timestamp));
    }

    function _least(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }

    /// Takes all that both limits allow at this moment, in turns of `step`.
    function _takeAll(uint256 step) private {
        for (bool some = true; some;) {
            some = false;
            (uint256 exits,) = vault.rooms();
            uint256 x = _least(_least(exits, step), vault.held(address(0)));
            if (x > 0.0001 ether) {
                some = true;
                _leave(address(0), x);
            }
            (, uint256 buys) = vault.rooms();
            x = _least(_least(buys, step), vault.held(address(0)));
            if (x > 0.0001 ether) {
                some = true;
                _buy(x);
            }
        }
    }

    function test_two_large_steps_take_2_25_eth_at_once() public {
        _takeAll(FULL);
        assertEq(FULL - vault.held(address(0)), 2.25 ether);
    }

    /// In small turns the falling limits never bite, so half of a full vault goes.
    function test_small_turns_take_half_of_a_full_vault_at_once() public {
        _takeAll(0.05 ether);
        uint256 gone = FULL - vault.held(address(0));
        emit log_named_decimal_uint("gone at once", gone, 18);
        assertGt(gone, 2.45 ether);
        assertLe(gone, 2.5 ether);
    }

    function test_everything_is_gone_in_about_an_hour_and_a_quarter() public {
        uint256 start = block.timestamp;
        _takeAll(0.05 ether);
        while (vault.held(address(0)) > 0.001 ether) {
            skip(1 minutes);
            _takeAll(0.05 ether);
        }
        uint256 minutes_ = (block.timestamp - start) / 60;
        emit log_named_uint("minutes until empty", minutes_);
        assertGe(minutes_, 74);
        assertLe(minutes_, 78);
    }

    function test_tokens_of_users_have_no_hourly_limit() public {
        _buy(1 ether);
        uint256 all = vault.held(address(token));
        assertGt(all, 0);
        _leave(address(token), all);
        assertEq(IERC20(address(token)).balanceOf(thief), all);
        assertEq(vault.held(address(token)), 0);
    }

    function test_the_owner_cannot_halt_withdrawals() public {
        vm.startPrank(vault.owner());
        vault.pauseDeposits(true);
        vault.pauseTrades(true);
        vm.stopPrank();
        _leave(address(0), 1.25 ether);
        assertEq(thief.balance, 1.25 ether);
    }
}
