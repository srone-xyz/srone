// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IHonkVerifier, SroneVault} from "../../src/SroneVault.sol";
import {IPonsCurveFactory, IPonsInstantFactory, IPoolManager} from "../../src/PonsPools.sol";
import {In, PlainVerifier, Witness} from "./PlainVerifier.sol";

/// TEST ONLY. Keeps every note of every person in the open and carries out actions for them.
abstract contract VaultWorld is Test {
    struct Note {
        address asset;
        uint256 amount;
        uint256 blinding;
        uint256 index;
        uint256 key;
        bool used;
    }

    address constant ETH = address(0);
    uint256 constant NONE = type(uint256).max;
    PlainVerifier plain;
    SroneVault vault;
    Note[] public notes;
    uint256 private _counter;

    function _makeVault(address pm, address curve, address instant, address owner, address[] memory team) internal returns (SroneVault v) {
        plain = new PlainVerifier();
        v = new SroneVault(IHonkVerifier(address(plain)), IPoolManager(pm), IPonsCurveFactory(curve), IPonsInstantFactory(instant), owner, team);
    }

    function _fresh() internal returns (uint256) {
        return uint256(keccak256(abi.encode("blinding", ++_counter))) >> 8;
    }

    function _absorb() internal returns (uint256 lastPair) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(vault) || logs[i].topics[0] != SroneVault.Notes.selector) continue;
            (bytes32 left, bytes32 right) = abi.decode(logs[i].data, (bytes32, bytes32));
            lastPair = uint256(logs[i].topics[1]);
            plain.addPair(lastPair, left, right);
        }
    }

    function _keep(address asset, uint256 amount, uint256 blinding, uint256 index, uint256 key) internal returns (uint256 id) {
        if (amount == 0) return NONE;
        id = notes.length;
        notes.push(Note(asset, amount, blinding, index, key, false));
    }

    function noteCount() public view returns (uint256) {
        return notes.length;
    }

    function _deposit(address from, uint256 key, uint256 amount) internal returns (uint256) {
        uint256 b = _fresh();
        bytes32 inner = bytes32(plain.innerOf(key, b));
        vm.recordLogs();
        vm.prank(from);
        vault.deposit{value: amount}(inner, bytes32(b));
        return _keep(ETH, amount, b, 2 * _absorb(), key);
    }

    /// A correct spend of note `id` (and `id2` unless NONE).
    function _spend(uint256 id, uint256 id2, uint256 amount, bool drop) internal returns (SroneVault.Spend memory s, Witness memory w) {
        Note memory n = notes[id];
        w.key = n.key;
        w.inputs[0] = In(n.amount, n.blinding, n.index);
        uint256 total = n.amount;
        if (id2 != NONE) {
            w.inputs[1] = In(notes[id2].amount, notes[id2].blinding, notes[id2].index);
            total += notes[id2].amount;
        } else {
            w.inputs[1] = In(0, _fresh(), 0);
        }
        w.changeAmount = total > amount ? total - amount : 0;
        w.changeBlinding = _fresh();
        w.outBlinding = _fresh();
        uint256 asset = uint256(uint160(n.asset));
        s.root = vault.root();
        for (uint256 i; i < 2; ++i) {
            uint256 c = plain.commitmentOf(plain.innerOf(n.key, w.inputs[i].blinding), asset, w.inputs[i].amount);
            s.nullifiers[i] = bytes32(plain.nullifierOf(c, w.inputs[i].index, n.key));
        }
        s.change = drop ? bytes32(0) : bytes32(plain.commitmentOf(plain.innerOf(n.key, w.changeBlinding), asset, w.changeAmount));
        s.inner = bytes32(plain.innerOf(n.key, w.outBlinding));
        s.proof = abi.encode(w);
    }

    function _use(uint256 id, uint256 id2) internal {
        notes[id].used = true;
        if (id2 != NONE) notes[id2].used = true;
    }

    function _trade(address token, uint256 amount, uint256 minOut, uint256 fee, address feeTo) internal view returns (SroneVault.Trade memory) {
        return SroneVault.Trade(token, amount, minOut, fee, feeTo, block.timestamp + 1 hours);
    }

    function _buy(uint256 id, uint256 id2, address token, uint256 ethIn, uint256 fee, address feeTo) internal returns (uint256 out, uint256 got) {
        (SroneVault.Spend memory s, Witness memory w) = _spend(id, id2, ethIn, false);
        SroneVault.Trade memory t = _trade(token, ethIn, 1, fee, feeTo);
        vm.recordLogs();
        got = vault.buy(s, t);
        out = _afterTrade(id, id2, w, token, got);
    }

    function _sell(uint256 id, uint256 id2, uint256 amount, uint256 fee, address feeTo) internal returns (uint256 out, uint256 got) {
        (SroneVault.Spend memory s, Witness memory w) = _spend(id, id2, amount, false);
        SroneVault.Trade memory t = _trade(notes[id].asset, amount, 1, fee, feeTo);
        vm.recordLogs();
        got = vault.sell(s, t);
        out = _afterTrade(id, id2, w, ETH, got);
    }

    function _afterTrade(uint256 id, uint256 id2, Witness memory w, address asset, uint256 got) private returns (uint256) {
        uint256 pair = _absorb();
        _use(id, id2);
        _keep(notes[id].asset, w.changeAmount, w.changeBlinding, 2 * pair, w.key);
        return _keep(asset, got, w.outBlinding, 2 * pair + 1, w.key);
    }

    function _payment(address asset, uint256 amount, address to, uint256 fee, address feeTo) internal view returns (SroneVault.Payment memory) {
        return SroneVault.Payment(asset, amount, to, fee, feeTo, block.timestamp + 1 hours);
    }

    function _withdraw(uint256 id, uint256 id2, uint256 amount, address to, uint256 fee, address feeTo) internal returns (uint256 change) {
        (SroneVault.Spend memory s, Witness memory w) = _spend(id, id2, amount, false);
        SroneVault.Payment memory p = _payment(notes[id].asset, amount, to, fee, feeTo);
        vm.recordLogs();
        vault.withdraw(s, p);
        uint256 pair = _absorb();
        _use(id, id2);
        return _keep(notes[id].asset, w.changeAmount, w.changeBlinding, 2 * pair, w.key);
    }

    /// One entry per note. Notes of `ids` must be worth `size` or more.
    function _together(uint256[] memory ids, address[] memory to, SroneVault.Group memory g) internal {
        SroneVault.Exit[] memory list = new SroneVault.Exit[](ids.length);
        Witness[] memory w = new Witness[](ids.length);
        for (uint256 i; i < ids.length; ++i) {
            (list[i].spend, w[i]) = _spend(ids[i], NONE, g.size, false);
            list[i].to = to[i];
        }
        uint256 first = vault.pairCount();
        vm.recordLogs();
        vault.exitTogether(list, g);
        _absorb();
        for (uint256 i; i < ids.length; ++i) {
            _use(ids[i], NONE);
            _keep(ETH, w[i].changeAmount, w[i].changeBlinding, 2 * first + i, w[i].key);
        }
    }

    function _sumOf(address asset) internal view returns (uint256 sum) {
        for (uint256 i; i < notes.length; ++i) if (!notes[i].used && notes[i].asset == asset) sum += notes[i].amount;
    }
}
