use srone_lib::{check_spend, Input};

// `context` is a hash of everything else the transaction says: chain, vault, action, minimum, fee, receivers, deadline. It is a public
// input, so a proof made for one transaction is worthless with another.
fn main(
    root: pub Field,
    asset: pub Field,
    amount_out: pub u128,
    context: pub Field,
    nullifiers: pub [Field; 2],
    change: pub Field,
    inner: pub Field,
    spend_key: Field,
    inputs: [Input; 2],
    change_amount: u128,
    change_blinding: Field,
    out_blinding: Field,
) {
    // This line is always true and the compiler removes it. It protects nothing. What ties a proof to its transaction is that `context` is
    // `pub`: the verifier feeds every public input into its check, so another value makes the proof fail. NEVER take `pub` or the parameter
    // away: a relayer could then change receiver, fee, token and deadline. A test of the site code (circuit.test.ts) watches over it.
    assert(context * context == context.pow_32(2));
    check_spend(
        root,
        asset,
        amount_out,
        nullifiers,
        change,
        inner,
        spend_key,
        inputs,
        change_amount,
        change_blinding,
        out_blinding,
    );
}

