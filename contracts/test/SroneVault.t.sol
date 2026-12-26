// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {SroneVault} from "../src/SroneVault.sol";
import {PonsPools} from "../src/PonsPools.sol";
import {HostileHook, HostileReceiver, HostileToken} from "./helpers/Hostile.sol";
import {MockFactory, MockPoolManager, MockToken} from "./helpers/MockPons.sol";
import {Witness} from "./helpers/PlainVerifier.sol";
import {VaultWorld} from "./helpers/VaultWorld.sol";

/// Limits, powers and hostile neighbours. Proofs are replaced by the same rules in Solidity (helpers/PlainVerifier.sol).
contract SroneVaultTest is VaultWorld {
    MockPoolManager pm = new MockPoolManager();
    MockFactory curve = new MockFactory();
    MockFactory instant = new MockFactory();
    MockToken token = new MockToken();
    address owner = makeAddr("owner");
    address team = makeAddr("team");
    address user = makeAddr("user");
    address relayer = makeAddr("relayer");
    address receiver = makeAddr("receiver");
    uint256 constant ALICE = 11;
    uint256 constant BOB = 12;
    uint256 constant LARGE = 0.05 ether;

    function setUp() public {
        vm.chainId(4663);
        vm.warp(1_800_000_000);
        address[] memory list = new address[](1);
        list[0] = team;
        vault = _makeVault(address(pm), address(curve), address(instant), owner, list);
        _list(address(token), address(0xbeef));
        vm.deal(address(pm), 1000 ether);
        vm.deal(team, 1000 ether);
        vm.deal(user, 1000 ether);
    }

    function _list(address t, address hook) internal {
        instant.launch(t, address(0), 2, hook);
        pm.setPrice(t, 1000e18);
        MockToken(t).transfer(address(pm), 1e26);
    }

    function _open() internal {
        vm.prank(owner);
        vault.openDeposits();
    }

    function _fill(uint256 key, uint256 count) internal returns (uint256[] memory ids) {
        ids = new uint256[](count);
        for (uint256 i; i < count; ++i) ids[i] = _deposit(team, key, LARGE);
    }

    // ------------------------------------------------------------------ deposits

    function test_only_three_sizes() public {
        uint256[7] memory bad = [uint256(0), 1, 0.005 ether - 1, 0.005 ether + 1, 0.01 ether, 0.1 ether, 5 ether];
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(team);
            vm.expectRevert(SroneVault.BadSize.selector);
            vault.deposit{value: bad[i]}(bytes32(uint256(1)), 0);
        }
        _deposit(team, ALICE, 0.005 ether);
        _deposit(team, ALICE, 0.02 ether);
        _deposit(team, ALICE, LARGE);
        assertEq(vault.held(ETH), 0.075 ether);
    }

    function test_team_first_then_everybody_for_good() public {
        vm.prank(user);
        vm.expectRevert(SroneVault.NotOpenYet.selector);
        vault.deposit{value: LARGE}(bytes32(uint256(1)), 0);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user));
        vault.openDeposits();
        _open();
        _deposit(user, ALICE, LARGE);
        vm.prank(owner);
        vm.expectRevert(SroneVault.AlreadyOpen.selector);
        vault.openDeposits();
        assertTrue(vault.publicDeposits());
    }

    function test_deposits_stop_at_five_eth() public {
        _fill(ALICE, 100);
        assertEq(vault.held(ETH), 5 ether);
        vm.prank(team);
        vm.expectRevert(SroneVault.VaultFull.selector);
        vault.deposit{value: 0.005 ether}(bytes32(uint256(1)), 0);
    }

    function test_profit_may_pass_five_eth_and_everything_can_leave() public {
        uint256[] memory ids = _fill(ALICE, 100);
        (uint256 t,) = _buy(ids[0], NONE, address(token), LARGE, 0, address(0));
        pm.setPrice(address(token), 1e18); // a thousand times up
        (uint256 e, uint256 got) = _sell(t, NONE, notes[t].amount, 0, address(0));
        assertGt(vault.held(ETH), 50 ether);
        vm.prank(team);
        vm.expectRevert(SroneVault.VaultFull.selector);
        vault.deposit{value: 0.005 ether}(bytes32(uint256(1)), 0);
        // The winner's note is far larger than an hour allows. It leaves in pieces, faster while more is held.
        uint256 hoursNeeded;
        uint256 left = got;
        while (left > 0) {
            vm.warp(block.timestamp + 1 hours);
            (uint256 room,) = vault.rooms();
            uint256 part = left < room ? left : room;
            e = _withdraw(e, NONE, part, receiver, 0, address(0));
            left -= part;
            ++hoursNeeded;
        }
        assertEq(receiver.balance, got);
        assertLe(hoursNeeded, 16);
        // And the others are still whole.
        assertEq(vault.held(ETH), _sumOf(ETH));
        assertEq(address(vault).balance, vault.held(ETH));
    }

    function test_plain_eth_is_refused_and_forced_eth_not_counted() public {
        vm.prank(user);
        (bool ok,) = address(vault).call{value: 1 ether}("");
        assertFalse(ok);
        _fill(ALICE, 1);
        vm.deal(address(vault), 3 ether);
        assertEq(vault.held(ETH), LARGE);
    }

    function test_same_inner_twice_gives_two_notes() public {
        uint256 b = 77;
        bytes32 inner = bytes32(plain.innerOf(ALICE, b));
        for (uint256 i; i < 2; ++i) {
            vm.recordLogs();
            vm.prank(team);
            vault.deposit{value: LARGE}(inner, 0);
            _keep(ETH, LARGE, b, 2 * _absorb(), ALICE);
        }
        _withdraw(0, NONE, LARGE, receiver, 0, address(0));
        _withdraw(1, NONE, LARGE, receiver, 0, address(0));
        assertEq(receiver.balance, 2 * LARGE);
    }

    // ------------------------------------------------------------------ hourly limits

    function test_exit_limit_refills_and_deposits_give_back() public {
        uint256[] memory ids = _fill(ALICE, 60);
        for (uint256 i; i < 20; i += 2) _withdraw(ids[i], ids[i + 1], 2 * LARGE, receiver, 0, address(0));
        (uint256 room,) = vault.rooms();
        assertEq(room, 0);
        (SroneVault.Spend memory s,) = _spend(ids[20], NONE, LARGE, false);
        SroneVault.Payment memory p = _payment(ETH, LARGE, receiver, 0, address(0));
        vm.expectRevert(abi.encodeWithSelector(SroneVault.ExitLimit.selector, 0));
        vault.withdraw(s, p);
        vm.warp(block.timestamp + 180); // 0.05 of an hour
        _withdraw(ids[20], NONE, LARGE, receiver, 0, address(0));
        _deposit(team, BOB, LARGE);
        (room,) = vault.rooms();
        assertEq(room, LARGE);
        vm.warp(block.timestamp + 10 days);
        (room,) = vault.rooms();
        assertEq(room, 1 ether);
    }

    /// Going in and out in a circle must not take room from others.
    function test_circling_money_cannot_hold_the_door_shut() public {
        uint256[] memory ids = _fill(BOB, 40);
        for (uint256 i; i < 20; i += 2) _withdraw(ids[i], ids[i + 1], 2 * LARGE, receiver, 0, address(0));
        vm.warp(block.timestamp + 6 minutes); // 0.1 ETH of room is back
        for (uint256 i; i < 50; ++i) {
            uint256 id = _deposit(team, ALICE, LARGE);
            _withdraw(id, NONE, LARGE, user, 0, address(0));
        }
        (uint256 room,) = vault.rooms();
        assertEq(room, 0.1 ether, "fifty rounds used up nothing");
        _withdraw(ids[20], ids[21], 2 * LARGE, receiver, 0, address(0));
    }

    /// ETH that comes in through a sell gives no exit room back: that would let false proofs turn trades into room without end. The price
    /// is that somebody who moves a pool with money of their own can use up the hour, for the cost of the trades. Tokens still leave.
    function test_circling_through_a_pool_can_use_up_the_hour_and_tokens_still_leave() public {
        uint256[] memory ids = _fill(BOB, 40);
        uint256 a = _deposit(team, ALICE, LARGE);
        (uint256 t,) = _buy(a, NONE, address(token), LARGE, 0, address(0));
        pm.setPrice(address(token), 40e18); // twenty-five times up, paid by ALICE from outside
        (uint256 e, uint256 got) = _sell(t, NONE, notes[t].amount, 0, address(0));
        assertGt(got, 1 ether);
        _withdraw(e, NONE, 1 ether, user, 0, address(0));
        (uint256 room,) = vault.rooms();
        assertEq(room, 0, "the hour is used up");
        (SroneVault.Spend memory s, SroneVault.Payment memory p) = _exitOf(ids[0]);
        vm.expectRevert(abi.encodeWithSelector(SroneVault.ExitLimit.selector, 0));
        vault.withdraw(s, p);
        // BOB is not locked in: ETH turns into a token, and tokens have no hourly limit.
        (uint256 b, uint256 bought) = _buy(ids[0], NONE, address(token), LARGE, 0, address(0));
        _withdraw(b, NONE, bought, receiver, 0, address(0));
        assertEq(token.balanceOf(receiver), bought);
        vm.warp(block.timestamp + 6 minutes);
        _withdraw(ids[1], NONE, LARGE, receiver, 0, address(0));
    }

    function _exitOf(uint256 id) private returns (SroneVault.Spend memory s, SroneVault.Payment memory p) {
        (s,) = _spend(id, NONE, LARGE, false);
        p = SroneVault.Payment(ETH, LARGE, receiver, 0, address(0), block.timestamp + 1 hours);
    }

    function test_buys_never_use_up_exit_room() public {
        uint256[] memory ids = _fill(ALICE, 40);
        for (uint256 i; i < 20; i += 2) _buy(ids[i], ids[i + 1], address(token), 2 * LARGE, 0, address(0));
        (uint256 exits, uint256 buys) = vault.rooms();
        assertEq(buys, 0);
        assertEq(exits, 1 ether);
        (SroneVault.Spend memory s,) = _spend(ids[20], NONE, LARGE, false);
        SroneVault.Trade memory t = _trade(address(token), LARGE, 1, 0, address(0));
        vm.expectRevert(abi.encodeWithSelector(SroneVault.BuyLimit.selector, 0));
        vault.buy(s, t);
        _withdraw(ids[20], NONE, LARGE, receiver, 0, address(0));
        // Selling is never limited and gives buy room back.
        for (uint256 i; i < notes.length; ++i) {
            if (notes[i].asset == address(token) && !notes[i].used) {
                _sell(i, NONE, notes[i].amount, 0, address(0));
                break;
            }
        }
        (, buys) = vault.rooms();
        assertGt(buys, 0.09 ether);
    }

    /// forge-config: default.fuzz.runs = 24
    function testFuzz_exit_limit_over_time(uint256 seed) public {
        _fill(ALICE, 100);
        uint256 start = block.timestamp;
        uint256 out;
        uint256 back;
        uint256 next;
        for (uint256 i; i < 40; ++i) {
            seed = uint256(keccak256(abi.encode(seed)));
            if (seed % 3 == 0) vm.warp(block.timestamp + (seed >> 8) % 20 minutes);
            (uint256 room,) = vault.rooms();
            if (seed % 5 == 0 && vault.held(ETH) + LARGE <= 5 ether) {
                _deposit(team, BOB, LARGE);
                back += LARGE;
            } else if (room >= LARGE && next < 100) {
                _withdraw(next++, NONE, LARGE, receiver, 0, address(0));
                out += LARGE;
            }
            // cap is at most 5/4 ETH here: one cap at once plus one per hour plus what came in
            assertLe(out, 1.25 ether + (1.25 ether * (block.timestamp - start)) / 1 hours + back);
        }
    }

    // ------------------------------------------------------------------ pausing, owner

    function test_pausing_stops_deposits_and_trades_but_no_exit() public {
        uint256[] memory ids = _fill(ALICE, 5);
        (uint256 t,) = _buy(ids[0], NONE, address(token), LARGE, 0, address(0));
        vm.startPrank(owner);
        vault.pauseDeposits(true);
        vault.pauseTrades(true);
        vm.stopPrank();
        vm.prank(team);
        vm.expectRevert(SroneVault.Paused.selector);
        vault.deposit{value: LARGE}(bytes32(uint256(1)), 0);
        (SroneVault.Spend memory s,) = _spend(ids[1], NONE, LARGE, false);
        SroneVault.Trade memory trade = _trade(address(token), LARGE, 1, 0, address(0));
        vm.expectRevert(SroneVault.Paused.selector);
        vault.buy(s, trade);
        (s,) = _spend(t, NONE, 1, false);
        trade = _trade(address(token), 1, 1, 0, address(0));
        vm.expectRevert(SroneVault.Paused.selector);
        vault.sell(s, trade);
        _withdraw(t, NONE, notes[t].amount, receiver, 0, address(0));
        _withdraw(ids[1], NONE, LARGE, receiver, 0, address(0));
        _together(_ids(ids[2], ids[3], ids[4]), _to(3), SroneVault.Group(LARGE, 0, address(0), block.timestamp));
        assertEq(vault.held(ETH), 0);
        assertEq(token.balanceOf(receiver), 0.05e21 * 99 / 100);
    }

    function test_exits_need_nothing_from_pons() public {
        uint256[] memory ids = _fill(ALICE, 2);
        (uint256 t,) = _buy(ids[0], NONE, address(token), LARGE, 0, address(0));
        vm.etch(address(instant), "");
        vm.etch(address(curve), "");
        vm.etch(address(pm), "");
        _withdraw(t, NONE, notes[t].amount, receiver, 0, address(0));
        _withdraw(ids[1], NONE, LARGE, receiver, 0, address(0));
    }

    /// Everything the owner can call, tried by the owner and by others. The list of functions is in the ABI; nothing else is guarded.
    function test_owner_powers_are_three_switches() public {
        uint256[] memory ids = _fill(ALICE, 1);
        address[2] memory who = [user, relayer];
        for (uint256 i; i < 2; ++i) {
            vm.startPrank(who[i]);
            vm.expectRevert();
            vault.pauseDeposits(true);
            vm.expectRevert();
            vault.pauseTrades(true);
            vm.expectRevert();
            vault.openDeposits();
            vm.expectRevert();
            vault.transferOwnership(who[i]);
            vm.stopPrank();
        }
        vm.prank(owner);
        vault.renounceOwnership();
        _withdraw(ids[0], NONE, LARGE, receiver, 0, address(0));
    }

    // ------------------------------------------------------------------ fees and receivers

    function test_fee_is_bounded_and_needs_a_receiver() public {
        uint256[] memory ids = _fill(ALICE, 1);
        (SroneVault.Spend memory s,) = _spend(ids[0], NONE, LARGE, false);
        SroneVault.Trade memory t = _trade(address(token), LARGE, 1, 0.001 ether + 1, relayer);
        vm.expectRevert(SroneVault.BadFee.selector);
        vault.buy(s, t);
        t = _trade(address(token), LARGE, 1, 1, address(0));
        vm.expectRevert(SroneVault.BadFee.selector);
        vault.buy(s, t);
        SroneVault.Payment memory p = _payment(address(token), 5, receiver, 1, relayer);
        vm.expectRevert(SroneVault.BadAmount.selector);
        vault.withdraw(s, p);
        p = _payment(ETH, 5, receiver, 6, relayer);
        vm.expectRevert(SroneVault.BadAmount.selector);
        vault.withdraw(s, p);
        address[3] memory bad = [address(0), address(vault), address(pm)];
        for (uint256 i; i < 3; ++i) {
            p = _payment(ETH, LARGE, bad[i], 0, address(0));
            vm.expectRevert(SroneVault.BadReceiver.selector);
            vault.withdraw(s, p);
        }
    }

    function test_deadline() public {
        uint256[] memory ids = _fill(ALICE, 1);
        (SroneVault.Spend memory s,) = _spend(ids[0], NONE, LARGE, false);
        SroneVault.Payment memory p = _payment(ETH, LARGE, receiver, 0, address(0));
        vm.warp(p.deadline + 1);
        vm.expectRevert(SroneVault.Expired.selector);
        vault.withdraw(s, p);
        vm.warp(p.deadline);
        vault.withdraw(s, p);
    }

    /// Without this check anybody could prove notes in a tree of their own. The fork script tries that with a real proof.
    function test_only_roots_the_vault_has_had() public {
        uint256[] memory ids = _fill(ALICE, 1);
        (SroneVault.Spend memory s,) = _spend(ids[0], NONE, LARGE, false);
        SroneVault.Payment memory p = _payment(ETH, LARGE, receiver, 0, address(0));
        bytes32 real = s.root;
        s.root = bytes32(uint256(real) ^ 1);
        vm.expectRevert(SroneVault.UnknownRoot.selector);
        vault.withdraw(s, p);
        s.root = 0;
        vm.expectRevert(SroneVault.UnknownRoot.selector);
        vault.withdraw(s, p);
        s.root = real;
        vault.withdraw(s, p);
    }

    function test_combine_two_notes() public {
        uint256[] memory ids = _fill(ALICE, 2);
        uint256 id = _withdraw(ids[0], ids[1], 0.0002 ether, relayer, 0.0002 ether, relayer);
        assertEq(notes[id].amount, 0.0998 ether);
        assertEq(relayer.balance, 0.0002 ether);
        _withdraw(id, NONE, 0, relayer, 0, address(0));
        assertEq(vault.held(ETH), 0.0998 ether);
    }

    // ------------------------------------------------------------------ groups

    function _ids(uint256 a, uint256 b, uint256 c) internal pure returns (uint256[] memory l) {
        l = new uint256[](3);
        (l[0], l[1], l[2]) = (a, b, c);
    }

    function _to(uint256 n) internal returns (address[] memory l) {
        l = new address[](n);
        for (uint256 i; i < n; ++i) l[i] = makeAddr(string.concat("to", vm.toString(i)));
    }

    function test_group_sizes_and_count() public {
        uint256[] memory ids = _fill(ALICE, 8);
        SroneVault.Group memory g = SroneVault.Group(LARGE, 0.0002 ether, relayer, block.timestamp);
        SroneVault.Exit[] memory list = new SroneVault.Exit[](2);
        vm.expectRevert(SroneVault.WrongCount.selector);
        vault.exitTogether(list, g);
        list = new SroneVault.Exit[](8);
        vm.expectRevert(SroneVault.WrongCount.selector);
        vault.exitTogether(list, g);
        list = new SroneVault.Exit[](3);
        g.size = 0.01 ether;
        vm.expectRevert(SroneVault.BadSize.selector);
        vault.exitTogether(list, g);
        g.size = LARGE;
        uint256[] memory seven = new uint256[](7);
        for (uint256 i; i < 7; ++i) seven[i] = ids[i];
        address[] memory to = _to(7);
        _together(seven, to, g);
        for (uint256 i; i < 7; ++i) assertEq(to[i].balance, LARGE - 0.0002 ether);
        assertEq(relayer.balance, 7 * 0.0002 ether);
        assertEq(vault.held(ETH), LARGE);
        assertEq(address(vault).balance, LARGE);
    }

    function test_group_with_change_keeps_every_rest() public {
        uint256[] memory ids = _fill(ALICE, 5);
        _together(ids, _to(5), SroneVault.Group(0.02 ether, 0, address(0), block.timestamp));
        assertEq(vault.held(ETH), 0.15 ether);
        // Five rests of 0.03: each can be spent, so each sits where the holder expects it.
        for (uint256 i = 5; i < 10; ++i) _withdraw(i, NONE, notes[i].amount, receiver, 0, address(0));
        assertEq(receiver.balance, 0.15 ether);
    }

    function test_a_receiver_that_refuses_or_burns_gas_does_not_stop_the_group() public {
        uint256[] memory ids = _fill(ALICE, 3);
        HostileReceiver no = new HostileReceiver();
        no.set(true, false);
        HostileReceiver burn = new HostileReceiver();
        burn.set(false, true);
        address[] memory to = _to(3);
        to[0] = address(no);
        to[1] = address(burn);
        _together(ids, to, SroneVault.Group(LARGE, 0, address(0), block.timestamp));
        assertEq(to[2].balance, LARGE);
        assertEq(vault.unclaimed(address(no)), LARGE);
        assertEq(vault.unclaimed(address(burn)), LARGE);
        assertEq(vault.held(ETH), 2 * LARGE);
        vm.expectRevert(SroneVault.PaymentFailed.selector);
        vault.claim(address(no));
        no.set(false, false);
        vm.prank(user);
        vault.claim(address(no));
        assertEq(address(no).balance, LARGE);
        vm.expectRevert(SroneVault.BadAmount.selector);
        vault.claim(address(no));
        assertEq(vault.held(ETH), LARGE);
    }

    function test_group_counts_against_the_hour() public {
        uint256[] memory ids = _fill(ALICE, 30);
        for (uint256 i; i < 18; i += 2) _withdraw(ids[i], ids[i + 1], 2 * LARGE, receiver, 0, address(0));
        SroneVault.Exit[] memory list = new SroneVault.Exit[](3);
        for (uint256 i; i < 3; ++i) (list[i].spend,) = _spend(ids[20 + i], NONE, LARGE, false);
        for (uint256 i; i < 3; ++i) list[i].to = receiver;
        vm.expectRevert(abi.encodeWithSelector(SroneVault.ExitLimit.selector, 0.1 ether));
        vault.exitTogether(list, SroneVault.Group(LARGE, 0, address(0), block.timestamp));
    }

    // ------------------------------------------------------------------ which tokens

    function test_only_pons_pools_against_eth() public {
        uint256[] memory ids = _fill(ALICE, 1);
        MockToken x = new MockToken();
        _refusesToken(ids[0], address(x)); // unknown to Pons
        curve.launch(address(x), address(0), 0, address(0));
        curve.setHook(address(0xbeef));
        _refusesToken(ids[0], address(x)); // still on its curve
        curve.launch(address(x), address(0), 1, address(0));
        _refusesToken(ids[0], address(x)); // between curve and pool
        curve.launch(address(x), address(0), 3, address(0));
        _refusesToken(ids[0], address(x)); // rescued
        curve.launch(address(x), address(token), 2, address(0));
        _refusesToken(ids[0], address(x)); // priced in another token
        _refusesToken(ids[0], address(0));
        instant.launch(address(vault), address(0), 2, address(0xbeef));
        _refusesToken(ids[0], address(vault));
        instant.launch(address(pm), address(0), 2, address(0xbeef));
        _refusesToken(ids[0], address(pm));
        curve.launch(address(x), address(0), 2, address(0));
        pm.setPrice(address(x), 1000e18);
        x.transfer(address(pm), 1e26);
        _buy(ids[0], NONE, address(x), LARGE, 0, address(0));
    }

    function _refusesToken(uint256 id, address t) internal {
        (SroneVault.Spend memory s,) = _spend(id, NONE, LARGE, false);
        SroneVault.Trade memory trade = _trade(t, LARGE, 1, 0, address(0));
        vm.expectRevert(abi.encodeWithSelector(PonsPools.NotTradable.selector, t));
        vault.buy(s, trade);
    }

    function test_partly_filled_trade_reverts() public {
        uint256[] memory ids = _fill(ALICE, 2);
        (uint256 t,) = _buy(ids[0], NONE, address(token), LARGE, 0, address(0));
        pm.setFill(9_999);
        (SroneVault.Spend memory s,) = _spend(ids[1], NONE, LARGE, false);
        SroneVault.Trade memory trade = _trade(address(token), LARGE, 1, 0, address(0));
        vm.expectRevert(SroneVault.PartlyFilled.selector);
        vault.buy(s, trade);
        (s,) = _spend(t, NONE, 1e18, false);
        trade = _trade(address(token), 1e18, 1, 0, address(0));
        vm.expectRevert(SroneVault.PartlyFilled.selector);
        vault.sell(s, trade);
    }

    function test_min_out_is_what_is_credited() public {
        uint256[] memory ids = _fill(ALICE, 1);
        (SroneVault.Spend memory s,) = _spend(ids[0], NONE, LARGE, false);
        SroneVault.Trade memory trade = _trade(address(token), LARGE, 49.5e18 + 1, 0, address(0));
        vm.expectRevert(abi.encodeWithSelector(SroneVault.TooLittleReceived.selector, 49.5e18));
        vault.buy(s, trade);
        trade.minOut = 49.5e18;
        vault.buy(s, trade);
    }

    function test_nobody_else_can_use_the_callback() public {
        vm.expectRevert(SroneVault.OnlyPoolManager.selector);
        vault.unlockCallback(abi.encode(uint256(1)));
    }

    // ------------------------------------------------------------------ hostile tokens, hooks and receivers

    function _hostile() internal returns (HostileToken h) {
        h = new HostileToken();
        _list(address(h), address(0xbeef));
    }

    /// While the vault is inside any action, every door is shut, whoever knocks: token, hook, or receiver.
    function test_reentry_is_refused_everywhere() public {
        uint256[] memory ids = _fill(ALICE, 10);
        HostileToken h = _hostile();
        HostileHook hook = new HostileHook();
        instant.launch(address(h), address(0), 2, address(hook));
        HostileReceiver r = new HostileReceiver();
        (uint256 t,) = _buy(ids[0], NONE, address(h), LARGE, 0, address(0));

        // Valid calls that would succeed at any other time.
        bytes[6] memory calls;
        (SroneVault.Spend memory s,) = _spend(ids[1], NONE, LARGE, false);
        calls[0] = abi.encodeCall(vault.withdraw, (s, _payment(ETH, LARGE, address(h), 0, address(0))));
        (s,) = _spend(ids[2], NONE, LARGE, false);
        calls[1] = abi.encodeCall(vault.buy, (s, _trade(address(token), LARGE, 1, 0, address(0))));
        (s,) = _spend(t, NONE, 1e18, false);
        calls[2] = abi.encodeCall(vault.sell, (s, _trade(address(h), 1e18, 1, 0, address(0))));
        calls[3] = abi.encodeCall(vault.deposit, (bytes32(uint256(5)), 0));
        SroneVault.Exit[] memory list = new SroneVault.Exit[](3);
        for (uint256 i; i < 3; ++i) (list[i].spend,) = _spend(ids[3 + i], NONE, LARGE, false);
        for (uint256 i; i < 3; ++i) list[i].to = receiver;
        calls[4] = abi.encodeCall(vault.exitTogether, (list, SroneVault.Group(LARGE, 0, address(0), block.timestamp)));
        calls[5] = abi.encodeCall(vault.claim, (receiver));
        _open();
        vm.deal(address(h), 10 ether);
        vm.deal(address(hook), 10 ether);

        uint256 snap = vm.snapshotState();
        for (uint256 c; c < 6; ++c) {
            uint256 value = c == 3 ? LARGE : 0;
            h.arm(address(vault), calls[c], value);
            hook.arm(address(vault), calls[c], value);
            (uint256 bought,) = _buy(ids[6], NONE, address(h), LARGE, 0, address(0));
            _sell(bought, NONE, notes[bought].amount, 0, address(0));
            _checkRefused(h.tries(), h.successes(), h.answer());
            _checkRefused(hook.tries(), hook.successes(), hook.answer());
            vm.deal(address(r), 0);
            if (c != 3) {
                r.arm(address(vault), calls[c], 0);
                _withdraw(ids[7], NONE, LARGE, address(r), 0, address(0));
                _checkRefused(r.tries(), r.successes(), r.answer());
            }
            vm.revertToState(snap);
            snap = vm.snapshotState();
        }
        // The same calls are good outside: the first one goes through.
        (bool ok,) = address(vault).call(calls[0]);
        assertTrue(ok);
    }

    function _checkRefused(uint256 tries, uint256 successes, bytes memory answer) internal pure {
        assertGt(tries, 0, "the attack never ran");
        assertEq(successes, 0);
        assertEq(bytes4(answer), ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector);
    }

    function test_token_that_takes_a_fee_credits_only_what_arrived() public {
        uint256[] memory ids = _fill(ALICE, 2);
        HostileToken h = _hostile();
        h.setFee(1_000);
        (uint256 t, uint256 got) = _buy(ids[0], NONE, address(h), LARGE, 0, address(0));
        assertEq(got, (49.5e18 * 9) / 10);
        assertEq(h.balanceOf(address(vault)), vault.held(address(h)));
        // Selling it fails (the exchange gets less than the trade says), the token still leaves in kind, and ETH notes are not touched.
        (SroneVault.Spend memory s,) = _spend(t, NONE, 1e18, false);
        SroneVault.Trade memory trade = _trade(address(h), 1e18, 1, 0, address(0));
        vm.expectRevert(bytes("CurrencyNotSettled"));
        vault.sell(s, trade);
        _withdraw(t, NONE, notes[t].amount, receiver, 0, address(0));
        assertEq(vault.held(ETH), LARGE);
        assertEq(address(vault).balance, LARGE);
    }

    function test_token_that_removes_balance_hurts_only_its_own_holders() public {
        uint256[] memory ids = _fill(ALICE, 4);
        HostileToken h = _hostile();
        (uint256 bad,) = _buy(ids[0], NONE, address(h), LARGE, 0, address(0));
        (uint256 good,) = _buy(ids[1], NONE, address(token), LARGE, 0, address(0));
        h.burnFrom(address(vault), 1);
        // No newcomer may fill the hole.
        (SroneVault.Spend memory s,) = _spend(ids[2], NONE, LARGE, false);
        SroneVault.Trade memory trade = _trade(address(h), LARGE, 1, 0, address(0));
        vm.expectRevert(SroneVault.TokenShort.selector);
        vault.buy(s, trade);
        // The holder of the bad token cannot take the whole note but can take what is there.
        _withdraw(bad, NONE, notes[bad].amount - 1, receiver, 0, address(0));
        _withdraw(good, NONE, notes[good].amount, receiver, 0, address(0));
        _withdraw(ids[2], ids[3], 2 * LARGE, receiver, 0, address(0));
        assertEq(receiver.balance, 2 * LARGE);
    }

    function test_token_with_a_false_balance_takes_no_eth() public {
        uint256[] memory ids = _fill(ALICE, 3);
        _fill(BOB, 20);
        HostileToken h = _hostile();
        // The token reports more to the vault once it is bought.
        HostileHook hook = new HostileHook();
        hook.arm(address(h), abi.encodeCall(h.setLie, (address(vault), 1e30)), 0);
        instant.launch(address(h), address(0), 2, address(hook));
        (uint256 t, uint256 got) = _buy(ids[0], NONE, address(h), LARGE, 0, address(0));
        assertGt(got, 1e30);
        uint256 poolEth = address(pm).balance;
        // Selling the invented tokens fails: the exchange never receives them.
        (SroneVault.Spend memory s,) = _spend(t, NONE, 1e25, false);
        SroneVault.Trade memory trade = _trade(address(h), 1e25, 1, 0, address(0));
        vm.expectRevert();
        vault.sell(s, trade);
        assertEq(address(pm).balance, poolEth);
        assertEq(vault.held(ETH), 22 * LARGE);
        assertEq(address(vault).balance, 22 * LARGE);
    }

    function test_amount_above_128_bits_is_refused() public {
        uint256[] memory ids = _fill(ALICE, 1);
        HostileToken h = _hostile();
        HostileHook hook = new HostileHook();
        hook.arm(address(h), abi.encodeCall(h.setLie, (address(vault), 1 << 130)), 0);
        instant.launch(address(h), address(0), 2, address(hook));
        (SroneVault.Spend memory s,) = _spend(ids[0], NONE, LARGE, false);
        SroneVault.Trade memory trade = _trade(address(h), LARGE, 1, 0, address(0));
        vm.expectRevert(SroneVault.BadAmount.selector);
        vault.buy(s, trade);
    }

    function test_frozen_token_keeps_only_itself_in() public {
        uint256[] memory ids = _fill(ALICE, 2);
        HostileToken h = _hostile();
        (uint256 t,) = _buy(ids[0], NONE, address(h), LARGE, 0, address(0));
        h.freeze(true);
        (SroneVault.Spend memory s,) = _spend(t, NONE, 1, false);
        SroneVault.Payment memory p = _payment(address(h), 1, receiver, 0, address(0));
        vm.expectRevert();
        vault.withdraw(s, p);
        _withdraw(ids[1], NONE, LARGE, receiver, 0, address(0));
        h.freeze(false);
        _withdraw(t, NONE, notes[t].amount, receiver, 0, address(0));
    }

    // ------------------------------------------------------------------ full tree

    function test_full_tree_lets_everything_out() public {
        uint256[] memory ids = _fill(ALICE, 60);
        (uint256 t,) = _buy(ids[0], NONE, address(token), LARGE, 0, address(0));
        for (uint256 i = 1; i < 21; i += 2) _withdraw(ids[i], ids[i + 1], 2 * LARGE, receiver, 0, address(0));
        (uint256 room,) = vault.rooms();
        assertEq(room, 0);
        uint256 max = vault.MAX_PAIRS();
        uint256 slot = _slotOfPairCount();
        vm.store(address(vault), bytes32(slot), bytes32(max));
        assertEq(vault.pairCount(), max);
        vm.prank(team);
        vm.expectRevert(SroneVault.TreeFull.selector);
        vault.deposit{value: LARGE}(bytes32(uint256(1)), 0);
        // Whole notes leave, ETH also without room in the hour.
        (SroneVault.Spend memory s,) = _spend(ids[30], ids[31], 2 * LARGE, true);
        SroneVault.Payment memory p = _payment(ETH, 2 * LARGE, receiver, 0, address(0));
        vault.withdraw(s, p);
        (s,) = _spend(t, NONE, notes[t].amount, true);
        p = _payment(address(token), notes[t].amount, receiver, 0, address(0));
        vault.withdraw(s, p);
        // With change it does not work, and nothing is lost by trying.
        (s,) = _spend(ids[32], NONE, 1, false);
        p = _payment(ETH, 1, receiver, 0, address(0));
        vm.expectRevert(SroneVault.TreeFull.selector);
        vault.withdraw(s, p);
    }

    /// The tree library keeps the same number in an earlier slot; pairCount is the last one with this value.
    function _slotOfPairCount() internal view returns (uint256 slot) {
        for (uint256 i; i < 30; ++i) if (uint256(vm.load(address(vault), bytes32(i))) == vault.pairCount()) slot = i;
    }

    // ------------------------------------------------------------------ the stand-in verifier itself

    function test_the_stand_in_refuses_what_the_circuit_refuses() public {
        uint256[] memory ids = _fill(ALICE, 1);
        (SroneVault.Spend memory s, Witness memory w) = _spend(ids[0], NONE, LARGE, false);
        SroneVault.Payment memory p = _payment(ETH, 2 * LARGE, receiver, 0, address(0));
        vm.expectRevert(SroneVault.BadProof.selector);
        vault.withdraw(s, p);
        w.key = BOB;
        s.proof = abi.encode(w);
        p.amount = LARGE;
        vm.expectRevert(SroneVault.BadProof.selector);
        vault.withdraw(s, p);
    }
}
