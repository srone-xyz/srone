use crate::{check_spend, commitment_of, inner_of, Input, nullifier_of, owner_of, root_of, TREE_DEPTH};

global SIBLINGS: [Field; TREE_DEPTH] = [7; TREE_DEPTH];
global ETH: Field = 0;
global TOKEN: Field = 0xabc;
global KEY: Field = 11;
global MAX: u128 = 0xffffffffffffffffffffffffffffffff;

fn note(amount: u128, blinding: Field, index: Field) -> Input {
    Input { amount, blinding, index, siblings: SIBLINGS }
}

fn leaf(n: Input, asset: Field, key: Field) -> Field {
    commitment_of(inner_of(owner_of(key), n.blinding), asset, n.amount)
}

fn root_for(n: Input, asset: Field, key: Field) -> Field {
    root_of(leaf(n, asset, key), n.index.to_le_bits(), n.siblings)
}

/// An honest spend by KEY of `a` and padding, with everything computed the right way.
fn run(root: Field, asset: Field, a: Input, b: Input, out: u128, change: u128) {
    let nullifiers = [
        nullifier_of(leaf(a, asset, KEY), a.index, KEY),
        nullifier_of(leaf(b, asset, KEY), b.index, KEY),
    ];
    let change_note = commitment_of(inner_of(owner_of(KEY), 21), asset, change);
    check_spend(root, asset, out, nullifiers, change_note, inner_of(owner_of(KEY), 22), KEY, [a, b], change, 21, 22);
}

#[test]
fn spend_one_note() {
    let a = note(100, 3, 5);
    run(root_for(a, ETH, KEY), ETH, a, note(0, 4, 0), 30, 70);
}

#[test]
fn combine_without_paying_out() {
    let a = note(MAX, 3, 5);
    run(root_for(a, TOKEN, KEY), TOKEN, a, note(0, 4, 0), 0, MAX);
}

#[test]
fn two_notes_of_the_largest_size() {
    // Two leaves that are neighbours, so both paths are real.
    let l0 = commitment_of(inner_of(owner_of(KEY), 3), TOKEN, MAX);
    let l1 = commitment_of(inner_of(owner_of(KEY), 4), TOKEN, MAX);
    let mut s0 = SIBLINGS;
    let mut s1 = SIBLINGS;
    s0[0] = l1;
    s1[0] = l0;
    let a = Input { amount: MAX, blinding: 3, index: 0, siblings: s0 };
    let b = Input { amount: MAX, blinding: 4, index: 1, siblings: s1 };
    run(root_for(a, TOKEN, KEY), TOKEN, a, b, MAX, MAX);
}

#[test(should_fail_with = "note is not in the tree")]
fn wrong_root() {
    let a = note(100, 3, 5);
    run(root_for(a, ETH, KEY) + 1, ETH, a, note(0, 4, 0), 30, 70);
}

#[test(should_fail_with = "note is not in the tree")]
fn cheap_token_spent_as_eth() {
    let a = note(100, 3, 5);
    run(root_for(a, TOKEN, KEY), ETH, a, note(0, 4, 0), 30, 70);
}

#[test(should_fail_with = "note is not in the tree")]
fn note_of_another_key() {
    let a = note(100, 3, 5);
    run(root_for(a, ETH, 12), ETH, a, note(0, 4, 0), 30, 70);
}

#[test(should_fail_with = "note is not in the tree")]
fn larger_amount_than_the_note() {
    let a = note(100, 3, 5);
    let b = note(101, 3, 5);
    run(root_for(a, ETH, KEY), ETH, b, note(0, 4, 0), 31, 70);
}

#[test(should_fail_with = "note is not in the tree")]
fn second_input_is_checked_too() {
    let a = note(100, 3, 5);
    run(root_for(a, ETH, KEY), ETH, a, note(50, 4, 9), 80, 70);
}

#[test(should_fail_with = "amounts do not match")]
fn money_from_nothing() {
    let a = note(100, 3, 5);
    run(root_for(a, ETH, KEY), ETH, a, note(0, 4, 0), 31, 70);
}

#[test(should_fail_with = "amounts do not match")]
fn money_that_disappears() {
    let a = note(100, 3, 5);
    run(root_for(a, ETH, KEY), ETH, a, note(0, 4, 0), 30, 69);
}

#[test(should_fail_with = "amounts do not match")]
fn sum_that_would_wrap_128_bits() {
    // 2^128 - 1 plus 101 is 100 when counted in 128 bits.
    let a = note(100, 3, 5);
    run(root_for(a, ETH, KEY), ETH, a, note(0, 4, 0), MAX, 101);
}

#[test(should_fail_with = "same note twice")]
fn same_note_in_both_inputs() {
    let a = note(100, 3, 5);
    run(root_for(a, ETH, KEY), ETH, a, a, 130, 70);
}

#[test(should_fail)]
fn index_longer_than_the_tree() {
    let a = note(100, 3, 5);
    let b = note(100, 3, 5 + 16777216);
    run(root_for(a, ETH, KEY), ETH, b, note(0, 4, 0), 30, 70);
}

fn raw(nullifier_shift: Field, change: Field, change_amount: u128, inner: Field) {
    let a = note(100, 3, 5);
    let b = note(0, 4, 0);
    let nullifiers = [
        nullifier_of(leaf(a, ETH, KEY), a.index, KEY) + nullifier_shift,
        nullifier_of(leaf(b, ETH, KEY), b.index, KEY),
    ];
    check_spend(root_for(a, ETH, KEY), ETH, 100 - change_amount, nullifiers, change, inner, KEY, [a, b], change_amount, 21, 22);
}

#[test]
fn nothing_left_and_no_change_note() {
    raw(0, 0, 0, inner_of(owner_of(KEY), 22));
}

#[test]
fn change_note_worth_nothing() {
    raw(0, commitment_of(inner_of(owner_of(KEY), 21), ETH, 0), 0, inner_of(owner_of(KEY), 22));
}

#[test(should_fail_with = "change would be lost")]
fn change_dropped_by_mistake() {
    raw(0, 0, 40, inner_of(owner_of(KEY), 22));
}

#[test(should_fail_with = "wrong change")]
fn change_note_larger_than_the_change() {
    raw(0, commitment_of(inner_of(owner_of(KEY), 21), ETH, 41), 40, inner_of(owner_of(KEY), 22));
}

#[test(should_fail_with = "wrong change")]
fn change_in_another_asset() {
    raw(0, commitment_of(inner_of(owner_of(KEY), 21), TOKEN, 40), 40, inner_of(owner_of(KEY), 22));
}

#[test(should_fail_with = "wrong change")]
fn change_for_another_key() {
    raw(0, commitment_of(inner_of(owner_of(12), 21), ETH, 40), 40, inner_of(owner_of(KEY), 22));
}

#[test(should_fail_with = "wrong nullifier")]
fn another_nullifier() {
    raw(1, 0, 0, inner_of(owner_of(KEY), 22));
}

#[test(should_fail_with = "wrong inner")]
fn inner_of_another_key() {
    raw(0, 0, 0, inner_of(owner_of(12), 22));
}

#[test(should_fail_with = "wrong inner")]
fn inner_that_is_just_a_number() {
    raw(0, 0, 0, 5);
}

#[test]
fn hashes_match_circomlib() {
    // Known answers of the reference implementation (Poseidon over BN254).
    assert(poseidon::poseidon::bn254::hash_1([1]) == 0x29176100eaa962bdc1fe6c654d6a3c130e96a4d1168b33848b897dc502820133);
    assert(poseidon::poseidon::bn254::hash_2([1, 2]) == 0x115cc0f5e7d690413df64c6b9662e9cf2a3617f2743245519e19607a4417189a);
    assert(poseidon::poseidon::bn254::hash_3([1, 2, 3]) == 0x0e7732d89e6939c0ff03d5e58dab6302f3230e269dc5b968f725df34ab36d732);
    assert(poseidon::poseidon::bn254::hash_4([1, 2, 3, 4]) == 0x299c867db6c1fdd79dcefa40e4510b9837e60ebb1ce0663dbaa525df65250465);
}
