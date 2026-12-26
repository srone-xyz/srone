//! The rules of one SRONE spend.
//!
//! A note is an amount of one asset that belongs to a key. The vault stores only its commitment, built in two steps:
//!   inner      = H(TAG_INNER, owner, blinding)      made by the holder, says nothing about asset or amount
//!   commitment = H(inner, asset, amount)            the vault can finish this step itself, with an amount it has measured
//! That is how a swap can create a note although its size is known only after the swap.
use poseidon::poseidon::bn254::{hash_1, hash_2, hash_3, hash_4};

pub global TREE_DEPTH: u32 = 24;

global TAG_INNER: Field = 0x53524f4e455f494e4e4552; // "SRONE_INNER"
global TAG_SPEND: Field = 0x53524f4e455f5350454e44; // "SRONE_SPEND"

pub fn owner_of(spend_key: Field) -> Field {
    hash_1([spend_key])
}

pub fn inner_of(owner: Field, blinding: Field) -> Field {
    hash_3([TAG_INNER, owner, blinding])
}

pub fn commitment_of(inner: Field, asset: Field, amount: u128) -> Field {
    hash_3([inner, asset, amount as Field])
}

pub fn nullifier_of(commitment: Field, index: Field, spend_key: Field) -> Field {
    hash_4([TAG_SPEND, commitment, index, spend_key])
}

pub fn root_of(leaf: Field, index_bits: [bool; TREE_DEPTH], siblings: [Field; TREE_DEPTH]) -> Field {
    let mut node = leaf;
    for level in 0..TREE_DEPTH {
        let (left, right) = if index_bits[level] {
            (siblings[level], node)
        } else {
            (node, siblings[level])
        };
        node = hash_2([left, right]);
    }
    node
}

pub struct Input {
    pub amount: u128,
    pub blinding: Field,
    pub index: Field,
    pub siblings: [Field; TREE_DEPTH],
}

/// Checks one spend of up to two notes of the same asset and the same key:
/// 1. every input that is worth something is in the tree, has the public asset and belongs to `spend_key`,
/// 2. the published nullifiers are the real ones and differ,
/// 3. inputs = amount_out + change, counted over the field with 128-bit amounts, so nothing can wrap around,
/// 4. the change goes back to the same key; `change` is 0 only if nothing is left,
/// 5. `inner`, on which the vault builds the note for what a swap returns, belongs to the same key.
pub fn check_spend(
    root: Field,
    asset: Field,
    amount_out: u128,
    nullifiers: [Field; 2],
    change: Field,
    inner: Field,
    spend_key: Field,
    inputs: [Input; 2],
    change_amount: u128,
    change_blinding: Field,
    out_blinding: Field,
) {
    let owner = owner_of(spend_key);
    let mut total_in = 0;
    for i in 0..2 {
        let note = inputs[i];
        // Also proves that the index has no more than TREE_DEPTH bits: a second index for one leaf would be a second nullifier.
        let index_bits: [bool; TREE_DEPTH] = note.index.to_le_bits();
        let commitment = commitment_of(inner_of(owner, note.blinding), asset, note.amount);
        // An input of zero is padding: it adds nothing, so it does not have to exist.
        if note.amount != 0 {
            assert(root_of(commitment, index_bits, note.siblings) == root, "note is not in the tree");
        }
        assert(nullifiers[i] == nullifier_of(commitment, note.index, spend_key), "wrong nullifier");
        total_in += note.amount as Field;
    }
    assert(nullifiers[0] != nullifiers[1], "same note twice");
    assert(total_in == amount_out as Field + change_amount as Field, "amounts do not match");

    if change == 0 {
        assert(change_amount == 0, "change would be lost");
    } else {
        assert(
            change == commitment_of(inner_of(owner, change_blinding), asset, change_amount),
            "wrong change",
        );
    }
    assert(inner == inner_of(owner, out_blinding), "wrong inner");
}

mod tests;
