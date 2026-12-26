"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorNote, StageNote, TxLink } from "@/components/app/parts";
import { HeldNotes } from "@/components/app/HeldNotes";
import { useEngine, useJob, useRelay } from "@/components/app/hooks";
import { useLocalStore } from "@/components/wallet/useLocalStore";
import { storageKey } from "@/config/storage";
import { vaultLive } from "@/config/contracts";
import { exact, parseAmount, showAmount } from "@/lib/amount";
import { ETH, balanceOf, deadlineFrom, mostOf, perform, type Result } from "@/lib/engine";
import { EMPTY_PAPER, paperBuy, paperSell, type Paper } from "@/lib/paper";
import type { Hex, Order } from "@/lib/zk/spend";

type Quote = { out: string | null; why: string | null };
export type TicketToken = { address: string; symbol: string; refused: string | null };
export const usePaper = () => useLocalStore<Paper>(storageKey("paper"), EMPTY_PAPER);

/** What the pool pays for an amount, asked again while the ticket is open. */
function useQuote(token: string, side: "buy" | "sell", amount: bigint) {
  const url = amount > 0n ? `/api/quote?token=${token}&side=${side}&amount=${amount}` : "";
  const [q, setQ] = useState<{ url: string; quote: Quote | null }>({ url: "", quote: null });
  useEffect(() => {
    if (!url) return;
    let off = false;
    const ask = () =>
      fetch(url)
        .then(async (r) => (r.ok ? ((await r.json()) as Quote) : { out: null, why: ((await r.json()) as { error?: string }).error ?? "No price right now." }))
        .catch(() => ({ out: null, why: "No price right now." }))
        .then((quote) => !off && setQ({ url, quote }));
    const first = setTimeout(ask, 300);
    const again = setInterval(() => !document.hidden && void ask(), 12_000);
    return () => {
      off = true;
      clearTimeout(first);
      clearInterval(again);
    };
  }, [url]);
  return url && q.url === url ? q.quote : null;
}

const stamp = () => Date.now();
const BUYS = ["0.005", "0.01", "0.02", "0.04"];
const SLIPS = [2, 5, 10];

export function Ticket({ token, mode, setMode }: { token: TicketToken; mode: "paper" | "vault"; setMode: (m: "paper" | "vault") => void }) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [text, setText] = useState("");
  const [slip, setSlip] = useState(5);
  const [paper, setPaper] = usePaper();
  const [said, setSaid] = useState("");
  const snap = useEngine();
  const relay = useRelay();
  const job = useJob<Result>();
  const real = mode === "vault";
  const asset = (side === "buy" ? ETH : token.address) as Hex;
  const have = real ? (snap.open ? balanceOf(asset) : 0n) : side === "buy" ? BigInt(paper.eth) : BigInt(paper.bags[token.address]?.amount ?? 0);
  const most = real && snap.open ? mostOf(asset) : have;
  const amount = parseAmount(text) ?? 0n;
  const fee = real ? BigInt(relay.data?.fees?.[side] ?? 0) : 0n;
  // The relayer's fee is part of a buy and comes off the result of a sale.
  const swapped = side === "buy" ? (amount > fee ? amount - fee : 0n) : amount;
  const quote = useQuote(token.address, side, token.refused ? 0n : swapped);
  const out = quote?.out ? BigInt(quote.out) : null;
  const gets = out === null ? null : side === "buy" ? out : out > fee ? out - fee : 0n;
  const least = gets === null ? 0n : (gets * BigInt(100 - slip)) / 100n;
  const unit = side === "buy" ? "ETH" : token.symbol;
  const target = side === "buy" ? token.symbol : "ETH";

  const problem = token.refused
    ? token.refused
    : text && !amount
      ? "Write a number, with a dot for decimals."
      : amount > have
        ? `You have ${showAmount(have)} ${unit}${real ? " in the vault" : " on paper"}.`
        : amount > most
          ? `One order can use two notes, at most ${showAmount(most)} ${unit}. Combine notes on the account page first.`
          : amount && side === "buy" && amount <= fee
            ? "This is less than the relayer's fee."
            : (quote?.why ?? "");
  const closed = !real ? "" : !vaultLive() ? "The vault is not deployed yet." : !snap.open ? "Open your account first." : snap.sync !== "ok" ? "Your balance is still being read." : snap.vault?.tradesPaused ? "The owner has paused trades. Withdrawals stay open." : relay.data && !relay.data.on ? `${relay.data.why ?? "The relayer is off."} Trades wait until it is back; withdrawals work with any wallet.` : "";

  const submit = async () => {
    setSaid("");
    if (gets === null || gets === 0n) return;
    if (!real) {
      const now = stamp();
      setPaper((p) => (side === "buy" ? paperBuy(p, token.address, token.symbol, amount, gets, now) : paperSell(p, token.address, amount, gets, now)));
      setSaid(`On paper: ${side === "buy" ? "bought" : "sold"} ${showAmount(side === "buy" ? gets : amount, 2)} ${token.symbol}. No transaction was made.`);
      setText("");
      return;
    }
    const r = relay.data;
    if (!r?.on || !r.address) return;
    const order: Order = { kind: side, trade: { token: token.address as Hex, amount, minOut: least, fee, feeTo: r.address, deadline: deadlineFrom() } };
    if (await job.run((s) => perform(order, { kind: "relayer" }, s))) setText("");
  };

  return (
    <div className="sv-stack !gap-3" data-testid="ticket">
      <div className="sv-seg" role="group" aria-label="Play money or the vault">
        <button type="button" aria-pressed={!real} onClick={() => { setMode("paper"); setSaid(""); job.clear(); }}>Paper</button>
        <button type="button" aria-pressed={real} onClick={() => { setMode("vault"); setSaid(""); job.clear(); }}>Vault</button>
      </div>
      <div className="sv-seg" role="group" aria-label="Side">
        <button type="button" aria-pressed={side === "buy"} onClick={() => { setSide("buy"); setText(""); job.clear(); }}>Buy</button>
        <button type="button" aria-pressed={side === "sell"} onClick={() => { setSide("sell"); setText(""); job.clear(); }}>Sell</button>
      </div>
      <div>
        <label className="text-[13px] font-semibold" htmlFor="ticket-amount">{side === "buy" ? "Spend" : "Sell"}</label>
        <div className="flex items-end gap-2">
          <input id="ticket-amount" className="sv-amount" inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={(e) => setText(e.target.value.slice(0, 34))} style={text.length > 6 ? { fontSize: Math.max(17, 50 - (text.length - 6) * 4) } : undefined} />
          <span className="max-w-[50%] shrink-0 truncate pb-2 font-semibold">{unit}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {side === "buy"
          ? BUYS.map((b) => <button key={b} type="button" className="sv-chip" onClick={() => setText(b)}>{b}</button>)
          : [25, 50, 100].map((p) => <button key={p} type="button" className="sv-chip" disabled={!most} onClick={() => setText(exact((most * BigInt(p)) / 100n))}>{p}%</button>)}
      </div>
      <div>
        <div className="sv-kv"><span>You have</span><span>{showAmount(have, 4)} {unit}</span></div>
        <div className="sv-kv"><span>Result, about</span><span data-testid="ticket-out">{gets === null ? "–" : `${showAmount(gets, side === "buy" ? 2 : 6)} ${target}`}</span></div>
        {real ? <div className="sv-kv"><span>Relayer&apos;s gas fee</span><span>{relay.data?.fees ? `${showAmount(fee)} ETH` : "–"}</span></div> : null}
        <div className="sv-kv items-center"><span>Price may slip</span><span className="flex gap-1">{SLIPS.map((s) => <button key={s} type="button" className="sv-chip !min-h-[26px] !px-2" aria-pressed={slip === s} onClick={() => setSlip(s)}>{s}%</button>)}</span></div>
      </div>
      <button type="button" className="sv-go dark wide" disabled={Boolean(problem || closed) || !amount || !gets || job.busy} onClick={() => void submit()} data-testid="ticket-go">
        <span className="min-w-0 truncate">{real ? "" : "Paper "}{side === "buy" ? (real ? "Buy" : "buy") : real ? "Sell" : "sell"} {token.symbol}</span>
      </button>
      {closed ? <p className="text-[13.5px] leading-snug">{closed} {vaultLive() && !snap.open ? <Link className="sv-link" href="/account">Account</Link> : null}</p> : problem ? <p className="text-[13.5px] leading-snug" role="status">{problem}</p> : null}
      <StageNote stage={job.stage} />
      <ErrorNote text={job.error} />
      {real ? <HeldNotes /> : null}
      {job.result ? <p className="sv-note good" role="status">Done. The vault traded for you: <TxLink hash={job.result.hash} />. Proof made in {(job.result.proofMs / 1000).toFixed(1)} s.</p> : null}
      {said ? <p className="sv-note good" role="status" data-testid="paper-done">{said}</p> : null}
      {real ? null : <p className="text-[12.5px] leading-snug">Paper means play money at the pool&apos;s real price. Your own trade does not move that price.</p>}
    </div>
  );
}
