// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {SroneVault} from "../src/SroneVault.sol";
import {HostileReceiver, HostileToken} from "./helpers/Hostile.sol";
import {MockFactory, MockPoolManager, MockToken} from "./helpers/MockPons.sol";
import {VaultWorld} from "./helpers/VaultWorld.sol";

/// Random people do random things in random order, next to a token that eats balances. After every step the books must be exact,
/// and at the end everybody must be able to leave with everything.
contract World is VaultWorld {
    MockPoolManager public pm = new MockPoolManager();
    MockFactory curve = new MockFactory();
    MockFactory instant = new MockFactory();
    MockToken public good = new MockToken();
    HostileToken public bad = new HostileToken();
    HostileReceiver public refuser = new HostileReceiver();
    address owner = makeAddr("owner");
    address relayer = makeAddr("relayer");
    address receiver = makeAddr("receiver");
    uint256 public eaten;
    uint256 public ethIn;
    uint256 public ethOutOfNotes;
    mapping(string => uint256) public done;

    constructor() {
        vm.warp(1_800_000_000);
        vault = _makeVault(address(pm), address(curve), address(instant), owner, new address[](0));
        vm.prank(owner);
        vault.openDeposits();
        instant.launch(address(good), address(0), 2, address(0xbeef));
        curve.launch(address(bad), address(0), 2, address(0));
        curve.setHook(address(0xbeef));
        good.transfer(address(pm), 5e26);
        bad.transfer(address(pm), 5e26);
        pm.setPrice(address(good), 1000e18);
        pm.setPrice(address(bad), 5000e18);
        vm.deal(address(pm), 10_000 ether);
        refuser.set(true, false);
    }

    function theVault() external view returns (SroneVault) {
        return vault;
    }

    function sumOf(address asset) external view returns (uint256) {
        return _sumOf(asset);
    }

    function _find(uint256 seed, bool eth) internal view returns (uint256) {
        uint256 n = notes.length;
        for (uint256 i; i < n; ++i) {
            uint256 id = (seed % n + i) % n;
            if (!notes[id].used && (notes[id].asset == ETH) == eth) return id;
        }
        return NONE;
    }

    /// Another unspent note of the same person and asset.
    function _partner(uint256 id) internal view returns (uint256) {
        for (uint256 i; i < notes.length; ++i) if (i != id && !notes[i].used && notes[i].asset == notes[id].asset && notes[i].key == notes[id].key) return i;
        return NONE;
    }

    function deposit(uint256 seed) external {
        uint256[3] memory sizes = [uint256(0.005 ether), 0.02 ether, 0.05 ether];
        uint256 amount = sizes[seed % 3];
        if (vault.held(ETH) + amount > 5 ether) return;
        vm.deal(address(this), amount);
        _deposit(address(this), 1 + (seed >> 8) % 4, amount);
        ethIn += amount;
        done["deposit"]++;
    }

    function buy(uint256 seed, uint256 part) external {
        uint256 id = _find(seed, true);
        if (id == NONE) return;
        uint256 id2 = seed % 2 == 0 ? _partner(id) : NONE;
        uint256 total = notes[id].amount + (id2 == NONE ? 0 : notes[id2].amount);
        uint256 amount = bound(part, 1, total);
        (, uint256 room) = vault.rooms();
        uint256 fee = amount > 0.001 ether ? seed % 0.001 ether : 0;
        address token = (seed >> 9) % 3 == 0 ? address(bad) : address(good);
        if (amount > room || (amount - fee) < 1e6 || bad.balanceOf(address(vault)) < vault.held(address(bad))) return;
        _buy(id, id2, token, amount, fee, relayer);
        done["buy"]++;
    }

    function sell(uint256 seed, uint256 part, uint256 price) external {
        uint256 id = _find(seed, false);
        if (id == NONE) return;
        if (notes[id].asset == address(bad) && bad.balanceOf(address(vault)) < vault.held(address(bad))) return;
        pm.setPrice(notes[id].asset, bound(price, 1e18, 100_000e18));
        uint256 id2 = seed % 2 == 0 ? _partner(id) : NONE;
        uint256 amount = bound(part, 1, notes[id].amount + (id2 == NONE ? 0 : notes[id2].amount));
        if (amount < 1e15) return;
        _sell(id, id2, amount, 0, address(0));
        done["sell"]++;
    }

    function withdraw(uint256 seed, uint256 part) external {
        uint256 id = _find(seed, seed % 3 != 0);
        if (id == NONE) return;
        uint256 id2 = seed % 2 == 0 ? _partner(id) : NONE;
        bool eth = notes[id].asset == ETH;
        uint256 amount = bound(part, 0, notes[id].amount + (id2 == NONE ? 0 : notes[id2].amount));
        (uint256 room,) = vault.rooms();
        if (eth && amount > room) amount = room;
        if (!eth && bad.balanceOf(address(vault)) < vault.held(address(bad)) && notes[id].asset == address(bad)) return;
        uint256 fee = eth && amount > 0.001 ether ? seed % 0.001 ether : 0;
        _withdraw(id, id2, amount, receiver, fee, relayer);
        done["withdraw"]++;
    }

    function together(uint256 seed) external {
        uint256[3] memory sizes = [uint256(0.005 ether), 0.02 ether, 0.05 ether];
        uint256 size = sizes[seed % 3];
        uint256 want = 3 + (seed >> 8) % 5;
        uint256[] memory ids = new uint256[](want);
        uint256 got;
        for (uint256 i; i < notes.length && got < want; ++i) if (!notes[i].used && notes[i].asset == ETH && notes[i].amount >= size) ids[got++] = i;
        (uint256 room,) = vault.rooms();
        if (got < want || size * want > room) return;
        address[] memory to = new address[](want);
        for (uint256 i; i < want; ++i) to[i] = (seed >> (16 + i)) % 4 == 0 ? address(refuser) : receiver;
        _together(ids, to, SroneVault.Group(size, seed % 0.001 ether, relayer, block.timestamp));
        done["together"]++;
    }

    function claim() external {
        uint256 amount = vault.unclaimed(address(refuser));
        if (amount == 0) return;
        refuser.set(false, false);
        vault.claim(address(refuser));
        refuser.set(true, false);
        done["claim"]++;
    }

    function wait_(uint256 t) external {
        vm.warp(block.timestamp + bound(t, 1, 3 hours));
    }

    function strayMoney(uint256 amount) external {
        vm.deal(address(vault), address(vault).balance + amount % 1 ether);
        good.mint(address(vault), amount % 1e18);
    }

    function eat(uint256 amount) external {
        uint256 b = bad.balanceOf(address(vault));
        if (b == 0 || amount % 5 != 0) return;
        amount = bound(amount, 1, b);
        bad.burnFrom(address(vault), amount);
        done["eat"]++;
    }

    function pause(uint256 seed) external {
        vm.startPrank(owner);
        vault.pauseDeposits(seed % 2 == 0);
        vault.pauseTrades(seed % 3 == 0);
        vault.pauseDeposits(false);
        vault.pauseTrades(false);
        vm.stopPrank();
    }

    /// Everybody leaves, while deposits and trades are paused and the exchange is gone.
    function leaveAll() external {
        vm.startPrank(owner);
        vault.pauseDeposits(true);
        vault.pauseTrades(true);
        vm.stopPrank();
        vm.etch(address(pm), "");
        for (uint256 i; i < notes.length; ++i) {
            if (notes[i].used || notes[i].asset == address(bad)) continue;
            uint256 id = i;
            while (id != NONE) {
                uint256 amount = notes[id].amount;
                if (notes[id].asset == ETH) {
                    vm.warp(block.timestamp + 1 hours);
                    (uint256 room,) = vault.rooms();
                    if (amount > room) amount = room;
                }
                id = _withdraw(id, NONE, amount, receiver, 0, address(0));
            }
        }
        if (vault.unclaimed(address(refuser)) > 0) {
            refuser.set(false, false);
            vault.claim(address(refuser));
        }
    }
}

contract SroneVaultInvariantTest is VaultWorld {
    World w;

    function setUp() public {
        w = new World();
        vault = w.theVault();
        targetContract(address(w));
        bytes4[] memory f = new bytes4[](11);
        (f[0], f[1], f[2], f[3], f[4], f[5]) = (w.deposit.selector, w.buy.selector, w.sell.selector, w.withdraw.selector, w.together.selector, w.claim.selector);
        (f[6], f[7], f[8], f[9], f[10]) = (w.wait_.selector, w.strayMoney.selector, w.eat.selector, w.pause.selector, w.deposit.selector);
        targetSelector(FuzzSelector(address(w), f));
    }

    function invariant_books_are_exact_and_covered() public view {
        address good = address(w.good());
        address bad = address(w.bad());
        assertEq(vault.held(ETH), w.sumOf(ETH) + vault.unclaimed(address(w.refuser())), "ETH owed = notes + unclaimed");
        assertEq(vault.held(good), w.sumOf(good));
        assertEq(vault.held(bad), w.sumOf(bad));
        assertGe(address(vault).balance, vault.held(ETH), "ETH covers what is owed");
        assertGe(w.good().balanceOf(address(vault)), vault.held(good));
    }

    function afterInvariant() public {
        w.leaveAll();
        assertEq(vault.held(ETH), 0);
        assertEq(vault.held(address(w.good())), 0);
        string[7] memory names = ["deposit", "buy", "sell", "withdraw", "together", "claim", "eat"];
        for (uint256 i; i < 7; ++i) emit log_named_uint(names[i], w.done(names[i]));
    }
}
