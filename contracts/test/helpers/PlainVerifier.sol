// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PoseidonT2} from "poseidon-solidity/PoseidonT2.sol";
import {PoseidonT4} from "poseidon-solidity/PoseidonT4.sol";
import {PoseidonT5} from "poseidon-solidity/PoseidonT5.sol";

struct In {
    uint256 amount;
    uint256 blinding;
    uint256 index;
}

struct Witness {
    uint256 key;
    In[2] inputs;
    uint256 changeAmount;
    uint256 changeBlinding;
    uint256 outBlinding;
}

/// TEST ONLY. The rules of circuits/lib/src/lib.nr in Solidity, with the secret values lying open in `proof`. Tests that run thousands
/// of transactions use it in place of real proofs. It keeps its own list of leaves instead of walking tree paths.
contract PlainVerifier {
    uint256 internal constant TAG_INNER = 0x53524f4e455f494e4e4552;
    uint256 internal constant TAG_SPEND = 0x53524f4e455f5350454e44;
    mapping(uint256 index => bytes32) public leaf;

    function addPair(uint256 pair, bytes32 left, bytes32 right) external {
        leaf[2 * pair] = left;
        leaf[2 * pair + 1] = right;
    }

    function innerOf(uint256 key, uint256 blinding) public pure returns (uint256) {
        return PoseidonT4.hash([TAG_INNER, PoseidonT2.hash([key]), blinding]);
    }

    function commitmentOf(uint256 inner, uint256 asset, uint256 amount) public pure returns (uint256) {
        return PoseidonT4.hash([inner, asset, amount]);
    }

    function nullifierOf(uint256 commitment, uint256 index, uint256 key) public pure returns (uint256) {
        return PoseidonT5.hash([TAG_SPEND, commitment, index, key]);
    }

    function verify(bytes calldata proof, bytes32[] calldata pub) external view returns (bool) {
        Witness memory w = abi.decode(proof, (Witness));
        uint256 asset = uint256(pub[1]);
        uint256 total;
        for (uint256 i; i < 2; ++i) {
            In memory n = w.inputs[i];
            uint256 c = commitmentOf(innerOf(w.key, n.blinding), asset, n.amount);
            if (n.amount != 0 && (n.index >= 1 << 24 || leaf[n.index] != bytes32(c))) return false;
            if (n.amount > type(uint128).max || uint256(pub[4 + i]) != nullifierOf(c, n.index, w.key)) return false;
            total += n.amount;
        }
        if (pub[4] == pub[5] || total != uint256(pub[2]) + w.changeAmount || w.changeAmount > type(uint128).max) return false;
        if (pub[6] == 0) {
            if (w.changeAmount != 0) return false;
        } else if (uint256(pub[6]) != commitmentOf(innerOf(w.key, w.changeBlinding), asset, w.changeAmount)) {
            return false;
        }
        return uint256(pub[7]) == innerOf(w.key, w.outBlinding);
    }
}
