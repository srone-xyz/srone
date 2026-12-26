import { encodeAbiParameters, keccak256 } from "viem";
import { hex32, P, randomField } from "@/lib/zk/field";
import { commitmentOf, innerOf, nullifierOf } from "@/lib/zk/hash";
import { blindingFor, type Keys } from "@/lib/zk/keys";
import { DEPTH, type NoteTree } from "@/lib/zk/tree";

export type Hex = `0x${string}`;
export type Where = { chainId: number; vault: Hex };
/** ETH is asset 0 in the vault. */
export const ETH: Hex = "0x0000000000000000000000000000000000000000";
export const MAX_AMOUNT = (1n << 128n) - 1n;

export type OwnedNote = { asset: Hex; amount: bigint; blinding: bigint; index: number; commitment: bigint };

export type Trade = { token: Hex; amount: bigint; minOut: bigint; fee: bigint; feeTo: Hex; deadline: bigint };
export type Payment = { asset: Hex; amount: bigint; to: Hex; fee: bigint; feeTo: Hex; deadline: bigint };
export type Group = { size: bigint; fee: bigint; feeTo: Hex; deadline: bigint };

export type Order = { kind: "buy"; trade: Trade } | { kind: "sell"; trade: Trade } | { kind: "withdraw"; payment: Payment } | { kind: "together"; to: Hex; group: Group };

const a = (type: string) => ({ type });
const TRADE = { type: "tuple", components: [a("address"), a("uint256"), a("uint256"), a("uint256"), a("address"), a("uint256")] };
const PAYMENT = { type: "tuple", components: [a("address"), a("uint256"), a("address"), a("uint256"), a("address"), a("uint256")] };
const GROUP = { type: "tuple", components: [a("uint256"), a("uint256"), a("address"), a("uint256")] };

/** Same as in SroneVault: ties a proof to one chain, one vault, one action and every parameter of it. Order of `enum Action`. */
export function contextOf(where: Where, o: Order): bigint {
  const head = [a("uint256"), a("address"), a("uint8")];
  const start = (action: number) => [BigInt(where.chainId), where.vault, action];
  let data: Hex;
  if (o.kind === "buy" || o.kind === "sell") {
    const t = o.trade;
    data = encodeAbiParameters([...head, TRADE], [...start(o.kind === "buy" ? 0 : 1), [t.token, t.amount, t.minOut, t.fee, t.feeTo, t.deadline]] as never);
  } else if (o.kind === "withdraw") {
    const p = o.payment;
    data = encodeAbiParameters([...head, PAYMENT], [...start(2), [p.asset, p.amount, p.to, p.fee, p.feeTo, p.deadline]] as never);
  } else {
    const g = o.group;
    data = encodeAbiParameters([...head, a("address"), GROUP], [...start(3), o.to, [g.size, g.fee, g.feeTo, g.deadline]] as never);
  }
  return BigInt(keccak256(data)) % P;
}

export const assetOf = (o: Order): Hex => (o.kind === "sell" ? o.trade.token : o.kind === "withdraw" ? o.payment.asset : ETH);
export const amountOf = (o: Order): bigint => (o.kind === "withdraw" ? o.payment.amount : o.kind === "together" ? o.group.size : o.trade.amount);

export type Built = {
  order: Order;
  /** Values for the circuit, keyed as in its ABI. They contain the spending key and never leave the browser. */
  witness: Record<string, unknown>;
  root: Hex;
  nullifiers: [Hex, Hex];
  change: Hex;
  inner: Hex;
  changeAmount: bigint;
  /** What the verifier reads next to the proof, in the order of `_spend` in SroneVault. */
  publicInputs: Hex[];
};

/** The part of a transaction that goes to the vault (and to a relayer). Nothing in it is secret. */
export type Spend = { root: Hex; nullifiers: [Hex, Hex]; change: Hex; inner: Hex; proof: Hex };
export const spendOf = (b: Built, proof: Hex): Spend => ({ root: b.root, nullifiers: b.nullifiers, change: b.change, inner: b.inner, proof });

/**
 * Prepares one spend of one or two notes.
 * `dropEmptyChange` publishes that nothing is left; only needed when the tree is full. Otherwise a change note is always made, also for 0.
 */
export function build(o: { where: Where; keys: Keys; tree: NoteTree; spend: OwnedNote[]; order: Order; dropEmptyChange?: boolean }): Built {
  const { keys, tree, order } = o;
  const asset = assetOf(order).toLowerCase() as Hex;
  const amount = amountOf(order);
  if (o.spend.length < 1 || o.spend.length > 2) throw new Error("One transaction spends one or two notes.");
  if (o.spend.length === 2 && o.spend[0].index === o.spend[1].index) throw new Error("The same note was picked twice.");
  if (o.spend.some((n) => n.asset.toLowerCase() !== asset)) throw new Error("A note of another asset was picked.");
  const left = o.spend.reduce((s, n) => s + n.amount, 0n) - amount;
  if (amount < 0n || left < 0n) throw new Error("The notes do not cover the amount.");
  if (left > MAX_AMOUNT) throw new Error("The change does not fit in one note.");
  if (o.dropEmptyChange && left !== 0n) throw new Error("There is change left. It would be lost.");

  const assetNumber = BigInt(asset);
  const inputs = o.spend.map((n) => ({ amount: n.amount, blinding: n.blinding, index: BigInt(n.index), siblings: tree.siblings(n.index) }));
  while (inputs.length < 2) inputs.push({ amount: 0n, blinding: randomField(), index: 0n, siblings: Array<bigint>(DEPTH).fill(0n) });
  const nullifiers = inputs.map((n) => nullifierOf(commitmentOf(innerOf(keys.owner, n.blinding), assetNumber, n.amount), n.index, keys.spendKey));

  // Both blindings follow from the first nullifier, which is public and used once. See keys.ts.
  const changeBlinding = blindingFor(keys, "change", nullifiers[0]);
  const outBlinding = blindingFor(keys, "out", nullifiers[0]);
  const change = o.dropEmptyChange ? 0n : commitmentOf(innerOf(keys.owner, changeBlinding), assetNumber, left);
  const inner = innerOf(keys.owner, outBlinding);
  const root = tree.root;
  const context = contextOf(o.where, order);
  return {
    order,
    witness: {
      root: hex32(root),
      asset: hex32(assetNumber),
      amount_out: hex32(amount),
      context: hex32(context),
      nullifiers: nullifiers.map(hex32),
      change: hex32(change),
      inner: hex32(inner),
      spend_key: hex32(keys.spendKey),
      inputs: inputs.map((n) => ({ amount: hex32(n.amount), blinding: hex32(n.blinding), index: hex32(n.index), siblings: n.siblings.map(hex32) })),
      change_amount: hex32(left),
      change_blinding: hex32(changeBlinding),
      out_blinding: hex32(outBlinding),
    },
    root: hex32(root),
    nullifiers: [hex32(nullifiers[0]), hex32(nullifiers[1])],
    change: hex32(change),
    inner: hex32(inner),
    changeAmount: left,
    publicInputs: [root, assetNumber, amount, context, nullifiers[0], nullifiers[1], change, inner].map(hex32),
  };
}
