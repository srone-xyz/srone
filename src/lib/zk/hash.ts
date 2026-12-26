import { poseidon1, poseidon2, poseidon3, poseidon4 } from "poseidon-lite";

/* The hashes of circuits/lib/src/lib.nr. Poseidon over BN254 with the circomlib constants, from poseidon-lite. */
const tag = (text: string) => BigInt(`0x${Array.from(new TextEncoder().encode(text), (b) => b.toString(16)).join("")}`);
const TAG_INNER = tag("SRONE_INNER");
const TAG_SPEND = tag("SRONE_SPEND");

export const ownerOf = (spendKey: bigint) => poseidon1([spendKey]);
export const innerOf = (owner: bigint, blinding: bigint) => poseidon3([TAG_INNER, owner, blinding]);
export const commitmentOf = (inner: bigint, asset: bigint, amount: bigint) => poseidon3([inner, asset, amount]);
export const nullifierOf = (commitment: bigint, index: bigint, spendKey: bigint) => poseidon4([TAG_SPEND, commitment, index, spendKey]);
export const hashPair = (left: bigint, right: bigint) => poseidon2([left, right]);
