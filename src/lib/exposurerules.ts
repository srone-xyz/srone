import { PONS } from "@/config/contracts";
import { shortAddress } from "@/config/brand";
import { TOPICS, cleanName, word } from "@/lib/pons";

/*
 * What a token movement says about a wallet, and what it does not. A token contract can report any movement of any wallet, and people
 * use that: they put an address that looks familiar into somebody's history and hope that it is copied. So a movement counts as the
 * wallet's own only when the wallet signed the transaction, or when a token whose code is known to be honest was taken by a contract
 * the wallet had allowed. Everything else is kept apart.
 */
export type EventLog = { address: string; topics: string[]; data: string };
export type WalletLog = EventLog & { blockNumber: string; transactionHash: string; logIndex: string; blockTimestamp?: string };
export type TxFacts = { from: string; value: bigint; logs: EventLog[] };

/** Swap events of Uniswap v3 and v2 pools, and the buys and sales on a bonding curve of Pons. Those of v4 come from one contract, the PoolManager. */
const POOL_SWAPS = new Set<string>([TOPICS.curveBuy, TOPICS.curveSell, "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67", "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822"]);
const low = (s: string | undefined) => (s ?? "").toLowerCase();
/** Four topics would be a collectible. */
export const isTransfer = (l: EventLog) => l.topics.length === 3 && low(l.topics[0]) === TOPICS.transfer && l.data.length === 66;

export type Limits = { /** The wallet's own transactions. */ ownTx: number; /** Movements in one of them. */ perTx: number; /** Movements that strangers reported. */ others: number };
/**
 * Splits movements by who signed them, before any limit is applied, and gives each side a budget of its own. Otherwise strangers could
 * push a wallet's real transactions out of its report by sending it rubbish. Newest first; `left` counts what does not fit.
 */
export function budget<L extends WalletLog>(wallet: string, logs: L[], signers: Map<string, string>, max: Limits, honest: Set<string> = new Set()): { mine: L[]; others: L[]; othersTotal: number; left: { own: number; big: number } } {
  const n = (v: string) => Number(BigInt(v));
  const list = [...logs].sort((a, b) => n(b.blockNumber) - n(a.blockNumber) || n(b.logIndex) - n(a.logIndex));
  const own = new Map<string, L[]>();
  const others: L[] = [];
  for (const l of list) {
    const signer = signers.get(l.transactionHash);
    if (!signer) throw new Error("A transaction could not be read.");
    if (low(signer) !== low(wallet)) others.push(l);
    else {
      const known = own.get(l.transactionHash);
      if (known) known.push(l);
      else own.set(l.transactionHash, [l]);
    }
  }
  const fit = [...own.values()].filter((part) => part.length <= max.perTx);
  // Movements that count as its own although somebody else signed come before the rest, or rubbish would hide them.
  const allowed = others.filter((l) => isAllowed(wallet, l, honest));
  const rest = others.filter((l) => !isAllowed(wallet, l, honest));
  return { mine: fit.slice(0, max.ownTx).flat(), others: [...allowed.slice(0, ALLOWED), ...rest.slice(0, max.others)], othersTotal: rest.length, left: { own: Math.max(0, fit.length - max.ownTx) + Math.max(0, allowed.length - ALLOWED), big: own.size - fit.length } };
}

const ALLOWED = 300;
/** An honest token was taken from the wallet: that needs its permission. Zero does not, anybody may "move" that from anywhere. */
const isAllowed = (wallet: string, l: WalletLog, honest: Set<string>) => BigInt(l.data) > 0n && low(l.topics[1]) === word(wallet) && honest.has(low(l.address));
export function sortMoves<L extends WalletLog>(wallet: string, logs: L[], txs: Map<string, Pick<TxFacts, "from">>, honest: Set<string>): { own: { log: L; how: "signed" | "allowed" }[]; apart: L[] } {
  const own: { log: L; how: "signed" | "allowed" }[] = [];
  const apart: L[] = [];
  for (const log of logs) {
    const t = txs.get(log.transactionHash);
    if (!t) throw new Error("A transaction could not be read.");
    if (BigInt(log.data) > 0n && low(t.from) === low(wallet)) own.push({ log, how: "signed" });
    else if (isAllowed(wallet, log, honest)) own.push({ log, how: "allowed" });
    else apart.push(log);
  }
  return { own, apart };
}

/** Purchases and sales in one transaction: the wallet signed it, a pool swapped in it, and that pool gave or took this very token. */
export type PlainTrade = { token: string; side: "buy" | "sell"; raw: bigint };
export function tradesIn(wallet: string, tx: TxFacts): PlainTrade[] {
  if (low(tx.from) !== low(wallet)) return [];
  const pools = new Set(tx.logs.filter((l) => (low(l.topics[0]) === TOPICS.swap ? low(l.address) === PONS.poolManager : POOL_SWAPS.has(low(l.topics[0])))).map((l) => word(l.address)));
  const me = word(wallet);
  const net = new Map<string, bigint>();
  const gave = new Set<string>();
  const took = new Set<string>();
  for (const l of tx.logs.filter(isTransfer)) {
    const token = low(l.address);
    const [from, to, raw] = [low(l.topics[1]), low(l.topics[2]), BigInt(l.data)];
    if (raw === 0n) continue;
    if (to === me) net.set(token, (net.get(token) ?? 0n) + raw);
    if (from === me) net.set(token, (net.get(token) ?? 0n) - raw);
    if (pools.has(from)) gave.add(token);
    if (pools.has(to)) took.add(token);
  }
  return [...net].flatMap(([token, n]): PlainTrade[] => {
    if (n > 0n && gave.has(token)) return [{ token, side: "buy", raw: n }];
    if (n < 0n && took.has(token)) return [{ token, side: "sell", raw: -n }];
    return [];
  });
}

/** Movements per hour of the day (UTC). Null while the day is not read in full, because a part of it would show false quiet hours. */
export function hoursOf(times: number[], read: { from: number; to: number; whole: boolean; cut: boolean }): number[] | null {
  if (!read.whole || read.cut) return null;
  const since = Math.max(read.from, read.to - 86_400);
  const hours = Array.from({ length: 24 }, () => 0);
  for (const t of times) if (t > since) hours[new Date(t * 1000).getUTCHours()]++;
  return hours;
}

/** Letters used on this chain's honest tokens. Greek, Cyrillic, wide and other look-alikes of Latin letters are not among them. */
const PLAIN = /^[\u0020-\u007e\u00a1-\u00ff\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]+$/u;
const WIDE = /[\uff00-\uffef]/;
const ADVERT = /:\/\/|\/|www\.|(^|[^a-z0-9])[a-z0-9-]+\.[a-z]{2,}\b|discord|telegram|claim|airdrop/i;
const MONEY = /^(w?eth|w?btc|usd[a-z0-9.]{0,2}|dai|(wrapped)?(ether(eum)?|bitcoin)|tether(usd)?|usdcoin|usdollarcoin)$/i;
/** Cleans first and cuts first, then judges exactly the string that will be shown. Null: do not show it. */
function plain(raw: string | null, max: number): string | null {
  const s = cleanName(raw, max);
  return !s || !PLAIN.test(s) || WIDE.test(s) || ADVERT.test(s) || MONEY.test(s.replace(/[^a-z0-9.]/gi, "")) ? null : s;
}
/** The symbol a stranger gave a token, or its short address where the symbol imitates money, uses look-alike letters or advertises. */
export const plainSymbol = (raw: string | null, token: string, max = 14): string => plain(raw, max) ?? shortAddress(token);
export const plainName = (raw: string | null, max = 40): string => plain(raw, max) ?? "Name not shown";
