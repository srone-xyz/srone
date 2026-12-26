import { RULES } from "@/config/contracts";
import { P } from "@/lib/zk/field";
import { ETH, type Group, type Hex, type Order, type Payment, type Spend, type Trade } from "@/lib/zk/spend";

/*
 * What the relayer accepts. Everything it sends is built here from checked values: a caller can never hand over a target or call data.
 * Kept apart from the server so it can be tested.
 */
export type Wish = { kind: "buy" | "sell"; spend: Spend; trade: Trade } | { kind: "withdraw"; spend: Spend; payment: Payment };

/** Gas of one action, measured with the tests and the fork run, with a margin. The quote uses these numbers. */
export const GAS = { buy: 4_800_000n, sell: 4_700_000n, withdraw: 4_300_000n, together: 3_900_000n } as const;
/** No single transaction of the relayer may use more. Seven withdrawals together need about 21 million. */
export const GAS_LIMIT = { one: 8_000_000n, group: 30_000_000n } as const;
export const PROOF_BYTES = { min: 4_000, max: 12_000 } as const;
/** A transaction made for later than this is refused. */
export const LONGEST_DEADLINE = 2 * 3600;
const STEP = 10n ** 13n; // 0.00001 ETH

/** The fee for one action at this gas price: cost plus 30%, rounded up to a coarse step so that everybody pays the same figure. */
export function feeFor(kind: keyof typeof GAS, gasPrice: bigint): bigint {
  const raw = (GAS[kind] * gasPrice * 13n) / 10n;
  const fee = ((raw + STEP - 1n) / STEP) * STEP;
  return fee < STEP ? STEP : fee;
}

const word = (v: unknown): v is Hex => typeof v === "string" && /^0x[0-9a-f]{64}$/.test(v) && BigInt(v) < P;
const address = (v: unknown): v is Hex => typeof v === "string" && /^0x[0-9a-f]{40}$/.test(v);
const number = (v: unknown): bigint | null => (typeof v === "string" && /^(0|[1-9]\d{0,38})$/.test(v) ? BigInt(v) : null);

export function readSpend(v: unknown): Spend | null {
  const s = v as Spend | null;
  if (!s || typeof s !== "object" || !word(s.root) || !Array.isArray(s.nullifiers) || s.nullifiers.length !== 2 || !s.nullifiers.every(word) || s.nullifiers[0] === s.nullifiers[1] || !word(s.change) || !word(s.inner)) return null;
  if (typeof s.proof !== "string" || !/^0x([0-9a-f]{64})+$/.test(s.proof)) return null;
  const bytes = s.proof.length / 2 - 1;
  if (bytes < PROOF_BYTES.min || bytes > PROOF_BYTES.max) return null;
  return { root: s.root, nullifiers: [s.nullifiers[0], s.nullifiers[1]], change: s.change, inner: s.inner, proof: s.proof };
}

type Rule = { relayer: string; now: number };
const deadlineOk = (d: bigint, now: number) => d > BigInt(now + 10) && d <= BigInt(now + LONGEST_DEADLINE);

export function readWish(body: unknown, r: Rule): Wish | { error: string } {
  const b = body as { kind?: unknown; spend?: unknown; trade?: Record<string, unknown>; payment?: Record<string, unknown> } | null;
  const spend = readSpend(b?.spend);
  if (!b || !spend) return { error: "This is not a finished transaction." };
  const d = (b.kind === "withdraw" ? b.payment : b.trade) ?? {};
  const [amount, fee, deadline] = [number(d.amount), number(d.fee), number(d.deadline)];
  if (amount === null || fee === null || deadline === null || !address(d.feeTo)) return { error: "This is not a finished transaction." };
  if (d.feeTo !== r.relayer.toLowerCase()) return { error: "The fee does not go to this relayer." };
  if (fee > RULES.maxFee) return { error: "The fee is above what the vault allows." };
  if (!deadlineOk(deadline, r.now)) return { error: "The time limit is too short or too far away." };
  if (b.kind === "buy" || b.kind === "sell") {
    const minOut = number(d.minOut);
    if (!address(d.token) || d.token === ETH || minOut === null || amount <= 0n) return { error: "This is not a finished transaction." };
    return { kind: b.kind, spend, trade: { token: d.token, amount, minOut, fee, feeTo: d.feeTo, deadline } };
  }
  if (b.kind !== "withdraw" || !address(d.asset) || !address(d.to)) return { error: "This is not a finished transaction." };
  if (d.asset !== ETH) return { error: "Tokens leave the vault without a fee, so the relayer cannot send this. Send it with a wallet." };
  return { kind: "withdraw", spend, payment: { asset: d.asset, amount, to: d.to, fee, feeTo: d.feeTo, deadline } };
}

export const orderOf = (w: Wish): Order => (w.kind === "withdraw" ? { kind: "withdraw", payment: w.payment } : { kind: w.kind, trade: w.trade });

/* ---- shared exits ---- */
/** One group per size and round. Everybody in it signs the same four values, so they are fixed before anybody joins. */
export type Round = { size: string; fee: string; feeTo: Hex; deadline: string; closes: number };
export const GRACE = 600;
/** When the running round ends, for rounds of `length` seconds. Late in a round the next one is offered, so that nobody has to hurry. */
export function roundEnd(now: number, length: number): number {
  const end = Math.ceil((now + 1) / length) * length;
  return end - now < Math.min(60, length / 4) ? end + length : end;
}
export const groupOf = (r: Round): Group => ({ size: BigInt(r.size), fee: BigInt(r.fee), feeTo: r.feeTo, deadline: BigInt(r.deadline) });

export function readJoin(body: unknown): { spend: Spend; to: Hex; size: bigint; deadline: bigint } | null {
  const b = body as { spend?: unknown; to?: unknown; size?: unknown; deadline?: unknown } | null;
  const spend = readSpend(b?.spend);
  const [size, deadline] = [number(b?.size), number(b?.deadline)];
  if (!b || !spend || !address(b.to) || /^0x0{40}$/.test(b.to) || size === null || deadline === null || !(RULES.sizes as readonly bigint[]).includes(size)) return null;
  return { spend, to: b.to, size, deadline };
}
