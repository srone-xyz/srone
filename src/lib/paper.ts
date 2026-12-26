/* Paper trading: an account of play money in this browser, priced by the real pools. No transaction is ever made. Amounts are decimal strings of the smallest unit. */
export type PaperTrade = { t: number; side: "buy" | "sell"; token: string; symbol: string; eth: string; tokens: string };
export type Paper = { eth: string; bags: Record<string, { symbol: string; amount: string; cost: string }>; log: PaperTrade[] };
export const START = 10n ** 18n;
export const EMPTY_PAPER: Paper = { eth: START.toString(), bags: {}, log: [] };

export function paperBuy(p: Paper, token: string, symbol: string, ethIn: bigint, tokens: bigint, t: number): Paper {
  if (ethIn <= 0n || tokens <= 0n || BigInt(p.eth) < ethIn) throw new Error("Not enough paper ETH.");
  const bag = p.bags[token] ?? { symbol, amount: "0", cost: "0" };
  return {
    eth: (BigInt(p.eth) - ethIn).toString(),
    bags: { ...p.bags, [token]: { symbol, amount: (BigInt(bag.amount) + tokens).toString(), cost: (BigInt(bag.cost) + ethIn).toString() } },
    log: [{ t, side: "buy" as const, token, symbol, eth: ethIn.toString(), tokens: tokens.toString() }, ...p.log].slice(0, 100),
  };
}
export function paperSell(p: Paper, token: string, tokens: bigint, ethOut: bigint, t: number): Paper {
  const bag = p.bags[token];
  if (!bag || tokens <= 0n || BigInt(bag.amount) < tokens) throw new Error("Not enough paper tokens.");
  const amount = BigInt(bag.amount) - tokens;
  const cost = (BigInt(bag.cost) * amount) / BigInt(bag.amount);
  const bags = { ...p.bags };
  if (amount === 0n) delete bags[token];
  else bags[token] = { ...bag, amount: amount.toString(), cost: cost.toString() };
  return { eth: (BigInt(p.eth) + ethOut).toString(), bags, log: [{ t, side: "sell" as const, token, symbol: bag.symbol, eth: ethOut.toString(), tokens: tokens.toString() }, ...p.log].slice(0, 100) };
}
