import type { Hex } from "@/lib/zk/spend";

/*
 * Transactions that were sent and never confirmed. A missing answer says nothing: they may be on the chain. Until the chain shows it, the
 * old notes are kept aside, so that a second try cannot take other notes for the same purpose. If the transaction counted, the vault's
 * events use up the old notes and bring the new ones by themselves. If its time limit passes without that, it can never count any more.
 */
export type Held = { nullifiers: string[]; what: "buy" | "sell" | "withdraw" | "combine"; asset: Hex; amount: bigint; hash: Hex | null; /** Unix time after which the contract refuses it. */ until: number };

/** Clocks differ a little, and the last block before the limit has to be read first. */
const MARGIN = 120;
/** `has`: is this note still unspent in a complete reading of the vault? */
export const stillOpen = (list: Held[], has: (nullifier: string) => boolean, now: number) => list.filter((h) => h.nullifiers.every(has) && now < h.until + MARGIN);

/** The relayer or the chain did not say what became of a transaction. */
export class MaybeSent extends Error {
  readonly hash: Hex | null;
  constructor(message: string, hash: Hex | null = null) {
    super(message);
    this.hash = hash;
  }
}
const NO_ANSWER = "No answer arrived. It may have been sent all the same, so look at your balance and history in the vault before you try again.";
/** What the relayer said: its answer, a refusal in words (nothing was sent), or MaybeSent. `body` is null when no readable answer came. */
export function relayAnswer(ok: boolean, body: unknown, words: (name: string) => string): Record<string, unknown> {
  const j = body as { error?: unknown; unsure?: unknown; hash?: unknown } | null;
  if (!j || typeof j !== "object") throw new MaybeSent(NO_ANSWER);
  if (ok) return j as Record<string, unknown>;
  if (typeof j.error !== "string") throw new MaybeSent(NO_ANSWER);
  if (j.unsure) throw new MaybeSent(j.error, typeof j.hash === "string" && /^0x[0-9a-f]{64}$/.test(j.hash) ? (j.hash as Hex) : null);
  throw new Error(words(j.error));
}
