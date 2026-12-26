// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHonkVerifier, SroneVault} from "../src/SroneVault.sol";
import {IPonsCurveFactory, IPonsInstantFactory, IPoolManager} from "../src/PonsPools.sol";
import {SroneSpendVerifier} from "../src/verifiers/SroneSpendVerifier.sol";
import {MockFactory, MockPoolManager, MockToken} from "./helpers/MockPons.sol";

/// Real proofs (fixtures/proofs.json) against the real verifier. Only the exchange is a stand-in with fixed prices.
contract SroneVaultProofsTest is Test {
    uint256 constant P = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    address constant ETH = address(0);
    uint256 constant FEE = 0.0002 ether;
    uint256 constant DEADLINE = 4_000_000_000;

    string json;
    address deployer;
    address relayer;
    address bob;
    MockToken token;
    MockPoolManager pm = new MockPoolManager();
    MockFactory curve = new MockFactory();
    MockFactory instant = new MockFactory();
    SroneVault vault;
    SroneSpendVerifier verifier = new SroneSpendVerifier();
    address team = makeAddr("team");
    address owner = makeAddr("owner");

    function setUp() public {
        vm.chainId(4663);
        json = vm.readFile("test/fixtures/proofs.json");
        deployer = vm.parseJsonAddress(json, ".deployer");
        relayer = vm.parseJsonAddress(json, ".relayer");
        bob = vm.parseJsonAddress(json, ".bob");
        address[] memory list = new address[](1);
        list[0] = team;
        vm.startPrank(deployer);
        token = new MockToken();
        vault = new SroneVault(
            IHonkVerifier(address(verifier)), IPoolManager(address(pm)), IPonsCurveFactory(address(curve)), IPonsInstantFactory(address(instant)), owner, list
        );
        token.transfer(address(pm), 1e27);
        vm.stopPrank();
        assertEq(address(token), vm.parseJsonAddress(json, ".token"));
        assertEq(address(vault), vm.parseJsonAddress(json, ".vault"));
        instant.launch(address(token), address(0), 2, address(0xbeef));
        pm.setPrice(address(token), 1000e18);
        vm.deal(address(pm), 1000 ether);
        vm.deal(team, 100 ether);
        for (uint256 i; i < 4; ++i) _deposit(["Alice", "Bob", "Carol", "Dave"][i]);
    }

    // ------------------------------------------------------------------ helpers

    function _deposit(string memory name) internal {
        string memory k = string.concat(".deposit", name);
        vm.prank(team);
        vault.deposit{value: vm.parseUint(vm.parseJsonString(json, string.concat(k, ".amount")))}(
            vm.parseJsonBytes32(json, string.concat(k, ".inner")), vm.parseJsonBytes32(json, string.concat(k, ".salt"))
        );
    }

    function _s(string memory name) internal view returns (SroneVault.Spend memory) {
        return abi.decode(vm.parseJsonBytes(json, string.concat(".", name, ".spend")), (SroneVault.Spend));
    }

    function _buyTerms() internal view returns (SroneVault.Trade memory) {
        return SroneVault.Trade(address(token), 0.03 ether, 28e18, FEE, relayer, DEADLINE);
    }

    function _sellTerms() internal view returns (SroneVault.Trade memory) {
        return SroneVault.Trade(address(token), 10e18, 0.009 ether, FEE, relayer, DEADLINE);
    }

    function _pay(address asset, uint256 amount, address to, uint256 fee) internal view returns (SroneVault.Payment memory) {
        return SroneVault.Payment(asset, amount, to, fee, fee > 0 ? relayer : address(0), DEADLINE);
    }

    function _group() internal view returns (SroneVault.Group memory) {
        return SroneVault.Group(0.02 ether, FEE, relayer, DEADLINE);
    }

    function _receivers() internal view returns (address[] memory) {
        return vm.parseJsonAddressArray(json, ".receivers");
    }

    function _exits(uint256 n) internal view returns (SroneVault.Exit[] memory list) {
        list = new SroneVault.Exit[](n);
        address[] memory to = _receivers();
        for (uint256 i; i < n; ++i) list[i] = SroneVault.Exit(_s(["togetherAlice", "togetherBob", "togetherCarol", "togetherDave"][i]), to[i]);
    }

    function _upToInKind() internal {
        vault.buy(_s("buy"), _buyTerms());
        vault.sell(_s("sell"), _sellTerms());
        vault.withdraw(_s("combine"), _pay(ETH, FEE, relayer, FEE));
        vault.withdraw(_s("inKind"), _pay(address(token), 29.502e18 - 10e18 - 1, bob, 0));
    }

    // ------------------------------------------------------------------ the whole way

    function test_full_cycle_with_real_proofs() public {
        assertEq(vault.held(ETH), 0.17 ether);
        assertEq(vault.buy(_s("buy"), _buyTerms()), 29.502e18, "0.0298 ETH at 1000 less 1%");
        assertEq(vault.held(address(token)), 29.502e18);
        assertEq(relayer.balance, FEE);
        assertEq(vault.sell(_s("sell"), _sellTerms()), 0.0097 ether, "10 tokens at 0.001 less 1% and the fee");
        assertEq(relayer.balance, 2 * FEE);
        vault.withdraw(_s("combine"), _pay(ETH, FEE, relayer, FEE));
        assertEq(relayer.balance, 3 * FEE);
        vault.withdraw(_s("inKind"), _pay(address(token), 19.502e18 - 1, bob, 0));
        assertEq(token.balanceOf(bob), 19.502e18 - 1);
        assertEq(vault.held(address(token)), 1);
        uint256 before = vault.held(ETH);
        vault.exitTogether(_exits(4), _group());
        address[] memory to = _receivers();
        for (uint256 i; i < 4; ++i) assertEq(to[i].balance, 0.02 ether - FEE);
        assertEq(relayer.balance, 7 * FEE);
        assertEq(vault.held(ETH), before - 0.08 ether);
        assertEq(address(vault).balance, vault.held(ETH));
    }

    function test_gas() public {
        SroneVault.Spend memory s = _s("buy");
        SroneVault.Trade memory t = _buyTerms();
        uint256 g = gasleft();
        vault.buy(s, t);
        emit log_named_uint("buy (stand-in exchange)", g - gasleft());
        s = _s("sell");
        t = _sellTerms();
        g = gasleft();
        vault.sell(s, t);
        emit log_named_uint("sell (stand-in exchange)", g - gasleft());
        vault.withdraw(_s("combine"), _pay(ETH, FEE, relayer, FEE));
        vault.withdraw(_s("inKind"), _pay(address(token), 19.502e18 - 1, bob, 0));
        SroneVault.Exit[] memory three = _exits(3);
        SroneVault.Exit[] memory four = _exits(4);
        SroneVault.Group memory group = _group();
        s = _s("soloDave");
        SroneVault.Payment memory p = _pay(ETH, 0.01 ether, bob, FEE);
        uint256 snap = vm.snapshotState();
        g = gasleft();
        vault.exitTogether(three, group);
        emit log_named_uint("three together", g - gasleft());
        vm.revertToState(snap);
        g = gasleft();
        vault.exitTogether(four, group);
        emit log_named_uint("four together", g - gasleft());
        vm.revertToState(snap);
        g = gasleft();
        vault.withdraw(s, p);
        emit log_named_uint("alone, with change", g - gasleft());
        emit log_named_uint("bytes of one entry", abi.encode(four[0]).length);
    }

    // ------------------------------------------------------------------ forged and changed proofs

    function test_every_public_value_is_bound() public {
        SroneVault.Trade memory t = _buyTerms();
        SroneVault.Spend memory s = _s("buy");
        t.minOut = 1;
        _refuse(s, t);
        t = _buyTerms();
        t.fee = FEE - 1;
        _refuse(s, t);
        t = _buyTerms();
        t.feeTo = bob;
        _refuse(s, t);
        t = _buyTerms();
        t.deadline = DEADLINE + 1;
        _refuse(s, t);
        t = _buyTerms();
        t.amount = 0.02 ether;
        _refuse(s, t);
        t = _buyTerms();
        MockToken other = new MockToken();
        instant.launch(address(other), address(0), 2, address(0xbeef));
        pm.setPrice(address(other), 1e24);
        other.transfer(address(pm), 1e26);
        t.token = address(other);
        _refuse(s, t);
        s = _s("buy");
        s.inner = bytes32(uint256(s.inner) ^ 1);
        _refuse(s, _buyTerms());
        s = _s("buy");
        s.change = bytes32(uint256(s.change) ^ 1);
        _refuse(s, _buyTerms());
        s = _s("buy");
        s.change = 0;
        _refuse(s, _buyTerms());
        s = _s("buy");
        s.nullifiers[1] = bytes32(uint256(s.nullifiers[1]) ^ 1);
        _refuse(s, _buyTerms());
        s = _s("buy");
        s.root = vault.root() == s.root ? bytes32(0) : vault.root();
        vm.expectRevert();
        vault.buy(s, _buyTerms());
        // Untouched, the same proof still works.
        vault.buy(_s("buy"), _buyTerms());
    }

    function _refuse(SroneVault.Spend memory s, SroneVault.Trade memory t) internal {
        vm.expectRevert();
        vault.buy(s, t);
    }

    function test_withdrawal_cannot_be_redirected_or_enlarged() public {
        _upToInKind();
        SroneVault.Spend memory s = _s("soloDave");
        address thief = makeAddr("thief");
        vm.startPrank(thief);
        vm.expectRevert();
        vault.withdraw(s, _pay(ETH, 0.01 ether, thief, FEE));
        vm.expectRevert();
        vault.withdraw(s, _pay(ETH, 0.05 ether, bob, FEE));
        vm.expectRevert();
        vault.withdraw(s, _pay(address(token), 0.01 ether, bob, 0));
        vm.expectRevert();
        vault.withdraw(s, _pay(ETH, 0.01 ether, bob, 0));
        // A stranger may send the untouched one: it pays the receiver the holder chose.
        vault.withdraw(s, _pay(ETH, 0.01 ether, bob, FEE));
        vm.stopPrank();
        assertEq(bob.balance, 0.01 ether - FEE);
        assertEq(thief.balance, 0);
    }

    function test_a_proof_works_for_one_action_only() public {
        _upToInKind();
        SroneVault.Exit[] memory list = _exits(3);
        vm.expectRevert();
        vault.withdraw(list[1].spend, SroneVault.Payment(ETH, 0.02 ether, list[1].to, FEE, relayer, DEADLINE));
        list[2].spend = _s("soloCarol");
        vm.expectRevert();
        vault.exitTogether(list, _group());
    }

    function test_together_receivers_cannot_be_swapped() public {
        _upToInKind();
        SroneVault.Exit[] memory list = _exits(3);
        (list[0].to, list[1].to) = (list[1].to, list[0].to);
        vm.expectRevert();
        vault.exitTogether(list, _group());
    }

    function test_other_chain_and_other_vault() public {
        vm.chainId(1);
        SroneVault.Spend memory s = _s("buy");
        vm.expectRevert();
        vault.buy(s, _buyTerms());
        vm.chainId(4663);
        SroneVault twin = new SroneVault(
            IHonkVerifier(address(verifier)), IPoolManager(address(pm)), IPonsCurveFactory(address(curve)), IPonsInstantFactory(address(instant)), owner, new address[](0)
        );
        vm.prank(owner);
        twin.openDeposits();
        vm.deal(address(this), 1 ether);
        for (uint256 i; i < 4; ++i) {
            string memory k = string.concat(".deposit", ["Alice", "Bob", "Carol", "Dave"][i]);
            twin.deposit{value: vm.parseUint(vm.parseJsonString(json, string.concat(k, ".amount")))}(
                vm.parseJsonBytes32(json, string.concat(k, ".inner")), vm.parseJsonBytes32(json, string.concat(k, ".salt"))
            );
        }
        assertEq(twin.root(), vault.root());
        vm.expectRevert();
        twin.buy(s, _buyTerms());
    }

    function testFuzz_changed_proof(uint256 at, uint8 bit) public {
        SroneVault.Spend memory s = _s("buy");
        at = bound(at, 0, s.proof.length - 1);
        s.proof[at] = bytes1(uint8(s.proof[at]) ^ uint8(1 << (bit % 8)));
        vm.expectRevert();
        vault.buy(s, _buyTerms());
    }

    function test_empty_short_and_foreign_proofs() public {
        SroneVault.Spend memory s = _s("buy");
        bytes memory good = s.proof;
        s.proof = "";
        _refuse(s, _buyTerms());
        s.proof = new bytes(good.length);
        _refuse(s, _buyTerms());
        s.proof = bytes.concat(good, bytes32(0));
        _refuse(s, _buyTerms());
        s.proof = _s("sell").proof;
        _refuse(s, _buyTerms());
    }

    // ------------------------------------------------------------------ spending twice

    function test_same_note_twice() public {
        SroneVault.Spend memory rival = _s("buyRival");
        SroneVault.Spend memory s = _s("buy");
        assertEq(rival.nullifiers[0], s.nullifiers[0], "both valid, same note");
        vault.buy(s, _buyTerms());
        vm.expectRevert(abi.encodeWithSelector(SroneVault.AlreadySpent.selector, s.nullifiers[0]));
        vault.buy(s, _buyTerms());
        vm.expectRevert(abi.encodeWithSelector(SroneVault.AlreadySpent.selector, s.nullifiers[0]));
        vault.withdraw(rival, _pay(ETH, 0.02 ether, bob, 0));
        // The same number under its other name.
        rival.nullifiers[0] = bytes32(uint256(rival.nullifiers[0]) + P);
        vm.expectRevert(SroneVault.NotAField.selector);
        vault.withdraw(rival, _pay(ETH, 0.02 ether, bob, 0));
    }

    function test_same_entry_twice_in_a_group_counts_once() public {
        _upToInKind();
        SroneVault.Exit[] memory list = _exits(3);
        list[2] = list[1];
        vm.expectRevert(SroneVault.TooFewLeft.selector);
        vault.exitTogether(list, _group());
        SroneVault.Exit[] memory four = _exits(4);
        four[3] = four[0];
        vault.exitTogether(four, _group());
        address[] memory to = _receivers();
        assertEq(to[0].balance, 0.02 ether - FEE, "paid once");
        assertEq(to[3].balance, 0);
    }

    function test_leaving_alone_does_not_stop_the_group() public {
        _upToInKind();
        vault.withdraw(_s("soloCarol"), _pay(ETH, 0.02 ether, bob, 0));
        vault.exitTogether(_exits(4), _group());
        address[] memory to = _receivers();
        assertEq(to[2].balance, 0);
        assertEq(to[3].balance, 0.02 ether - FEE);
    }
}
