import { MONEY } from "@/config/contracts";
import { hoursOf } from "@/lib/exposurerules";

/* One report in plain words: trades with both sides, the hours of the day, and one sentence. Shared by the page and the picture. */
type Side = { token: string; symbol: string; amount: string | null };
export type Leg = Side & { tx: string; time: number; side: "buy" | "sell"; eth: string | null };
export type Deal = { tx: string; time: number; kind: "buy" | "sell" | "swap"; main: Side; /** What went the other way, when that is certain. */ against: Side | null; eth: string | null };
type MoveLike = { tx: string; time: number; token: string; other: string };

/**
 * One purchase and one sale in the same transaction are one trade. That is said only when the wallet moved exactly these two tokens in it
 * and sent no ETH along; anything else stays as the single lines that were read.
 */
export function joinTrades(legs: Leg[], moves: MoveLike[]): Deal[] {
  const moved = new Map<string, Set<string>>();
  for (const m of moves) moved.set(m.tx, (moved.get(m.tx) ?? new Set()).add(m.token));
  const byTx = new Map<string, Leg[]>();
  for (const l of legs) byTx.set(l.tx, [...(byTx.get(l.tx) ?? []), l]);
  const side = ({ token, symbol, amount }: Leg): Side => ({ token, symbol, amount });
  return [...byTx.values()].flatMap((part): Deal[] => {
    const [buy, sell] = [part.find((l) => l.side === "buy"), part.find((l) => l.side === "sell")];
    if (part.length === 2 && buy && sell && !buy.eth && moved.get(buy.tx)?.size === 2) {
      const at = { tx: buy.tx, time: buy.time, eth: null };
      const [gotMoney, paidMoney] = [Boolean(MONEY[buy.token]), Boolean(MONEY[sell.token])];
      if (paidMoney && !gotMoney) return [{ ...at, kind: "buy", main: side(buy), against: side(sell) }];
      return [{ ...at, kind: gotMoney && !paidMoney ? "sell" : "swap", main: side(sell), against: side(buy) }];
    }
    return part.map((l) => ({ tx: l.tx, time: l.time, kind: l.side, main: side(l), against: null, eth: l.eth }));
  });
}

export type Day = { deals: Deal[]; /** Tokens traded, money not counted. */ tokens: number; partners: number; moves: number; hours: number[] | null; /** The one busiest hour, when there is enough to see and no tie. */ busiest: number | null; hoursRead: number; to: number; cut: boolean };
export function dayOf(f: { moves: MoveLike[]; trades: Leg[]; from: number; to: number; cut: boolean }, whole: boolean): Day {
  const deals = joinTrades(f.trades, f.moves);
  const hours = hoursOf(f.moves.map((m) => m.time), { from: f.from, to: f.to, whole, cut: f.cut });
  const max = hours ? Math.max(...hours) : 0;
  const busiest = hours && max >= 2 && hours.filter((n) => n === max).length === 1 ? hours.indexOf(max) : null;
  return {
    deals,
    tokens: new Set(f.trades.map((t) => t.token).filter((t) => !MONEY[t])).size,
    partners: new Set(f.moves.map((m) => m.other).filter((a) => BigInt(a) !== 0n)).size,
    moves: f.moves.length,
    hours,
    busiest,
    hoursRead: Math.round((f.to - f.from) / 3600),
    to: f.to,
    cut: f.cut,
  };
}
export const hourText = (h: number) => `${String(h).padStart(2, "0")}:00 UTC`;
export function summary(d: Day): string {
  const n = d.deals.length;
  return `${d.cut ? "At least " : ""}${n === 0 ? (d.cut ? "0" : "No") : n} ${n === 1 ? "trade" : "trades"} in ${d.hoursRead} hours${d.busiest === null || n === 0 ? "" : `, most active around ${hourText(d.busiest)}`}.`;
}
/** Text for a post. Never the address: whoever wants it in there can write it. */
export const postText = (d: Day) => `What one wallet told everybody on Robinhood Chain: ${summary(d).replace(/^(No|At)/, (w) => w.toLowerCase())}\n\nCheck any wallet:`;

/* An address on its way from the home page to the check. In memory only. */
let handed = "";
export const handOver = (address: string) => void (handed = address);
export function takeHanded(): string {
  const a = handed;
  handed = "";
  return a;
}
