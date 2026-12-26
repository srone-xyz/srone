"use client";

import { clockUtc } from "@/lib/format";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorNote, TxLink } from "@/components/app/parts";
import { usePoll } from "@/components/app/hooks";
import { explorerAddress, isAddress, shortAddress } from "@/config/brand";
import { compact } from "@/lib/amount";
import { ShareCard } from "@/components/app/ShareCard";
import { dayOf, summary, takeHanded, type Deal } from "@/lib/deals";
import type { Apart, Exposure, Move, Trade } from "@/lib/server/exposure";

export type Found = { address: string; first: NonNullable<Exposure["first"]>; moves: Move[]; apart: Apart[]; trades: Trade[]; from: number; to: number; done: number; cut: boolean; apartTotal: number; left: Exposure["left"]; partial: boolean; unverified: Apart[]; unverifiedTotal: number };
type Examples = { steps: number; looking: boolean; examples: { address: string; symbol: string; tx: string }[] };

const grow = (f: Found | null, j: Exposure, step: number): Found =>
  f ? { ...f, moves: [...f.moves, ...j.moves], apart: [...f.apart, ...j.apart], trades: [...f.trades, ...j.trades], from: j.from, done: step + 1, cut: f.cut || j.cut, apartTotal: f.apartTotal + j.apartTotal, left: { own: f.left.own + j.left.own, big: f.left.big + j.left.big }, partial: f.partial || j.partial, unverified: [...f.unverified, ...j.unverified], unverifiedTotal: f.unverifiedTotal + j.unverifiedTotal } : { address: j.address, first: j.first!, moves: j.moves, apart: j.apart, trades: j.trades, from: j.from, to: j.to, done: 1, cut: j.cut, apartTotal: j.apartTotal, left: j.left, partial: j.partial, unverified: j.unverified, unverifiedTotal: j.unverifiedTotal };

/** How long to wait before the same question is asked again, when the chain's RPC is busy. */
const WAITS = [3, 6, 10, 15, 20];

/** Reads the last day of one wallet, a quarter at a time, so that results show up while the rest is still being read. */
export function useExposure() {
  const list = usePoll<Examples>("/api/exposure", 20_000);
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [wait, setWait] = useState("");
  const run = useRef(0);
  const steps = list.data?.steps ?? 4;
  const check = useCallback(async (input: string) => {
    const address = input.trim().toLowerCase();
    if (!isAddress(address)) return setError("Enter a full address: 0x and 40 characters.");
    const mine = ++run.current;
    setError("");
    setBusy(true);
    setFound(null);
    let head: number | null = null;
    let sum: Found | null = null;
    try {
      for (let step = 0; step < steps; step++) {
        let j: Exposure & { head: number; error?: string; busy?: boolean };
        for (let again = 0; ; again++) {
          const res = await fetch("/api/exposure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address, step, head }), cache: "no-store" });
          j = await res.json();
          if (mine !== run.current) return;
          if (res.ok) break;
          if (!(j.busy || res.status === 429) || again >= WAITS.length) throw new Error(`${j.error ?? "The chain did not answer."} Try again in a minute.`);
          setWait(`The chain's RPC is busy. Trying again in ${WAITS[again]} seconds, and nothing that was read is lost.`);
          await new Promise((r) => setTimeout(r, WAITS[again] * 1000));
          if (mine !== run.current) return;
          setWait("");
        }
        head = j.head;
        sum = grow(sum, j, step);
        setFound(sum);
      }
    } catch (e) {
      if (mine === run.current) setError(`${(e as Error).message}${sum ? " What was read so far is shown." : ""}`);
    } finally {
      if (mine === run.current) {
        setBusy(false);
        setWait("");
      }
    }
  }, [steps]);
  useEffect(() => () => void run.current++, []);
  return { found, busy, error, wait, check, steps, examples: list.data?.examples ?? [], looking: list.data?.looking ?? !list.error };
}

export function ExposureForm({ x, light = false, id, start = "" }: { x: ReturnType<typeof useExposure>; light?: boolean; id: string; start?: string }) {
  const [text, setText] = useState(start);
  return (
    <div className={`sv-ask ${light ? "light" : ""}`}>
      <form onSubmit={(e) => { e.preventDefault(); void x.check(text); }}>
        <label className="sr-only" htmlFor={id}>Wallet address on Robinhood Chain</label>
        <input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="Any wallet address, 0x…" autoComplete="off" spellCheck={false} />
        <button type="submit" className="sv-go" disabled={x.busy}>{x.busy ? "Reading…" : "Check exposure"}</button>
      </form>
      <div className="flex flex-wrap items-center gap-2 text-[14px]">
        <span className={light ? "text-soft" : "opacity-80"}>{x.examples.length ? "Wallets that traded just now:" : x.looking ? "Looking for wallets that traded just now…" : "No example at the moment. Any address works."}</span>
        {x.examples.map((e) => <button key={e.address} type="button" className="sv-btn-line mini" disabled={x.busy} onClick={() => { setText(e.address); void x.check(e.address); }}>{shortAddress(e.address)} · {e.symbol}</button>)}
      </div>
      {x.wait ? <p className="sv-note" role="status" data-testid="exposure-wait">{x.wait}</p> : null}
      <ErrorNote text={x.error} />
      {x.busy || x.found ? <div className="sv-bar" role="progressbar" aria-label="Part of the last day that was read" aria-valuemin={0} aria-valuemax={x.steps} aria-valuenow={x.found?.done ?? 0}><i style={{ width: `${((x.found?.done ?? 0.3) / x.steps) * 100}%` }} /></div> : null}
    </div>
  );
}

/** Most lines in one list. The heading says when there are more. */
const LIST = 200;
const amountOf = (x: { amount: string | null; symbol: string }) => (x.amount === null ? `an unknown amount of ${x.symbol}` : `${compact(Number(x.amount))} ${x.symbol}`);
const VERB = { buy: "Bought", sell: "Sold", swap: "Swapped" } as const;
function DealLine({ d }: { d: Deal }) {
  return (
    <li>
      <span><b className={d.kind === "buy" ? "sv-up" : d.kind === "sell" ? "sv-down" : ""}>{VERB[d.kind]}</b> {amountOf(d.main)}{d.against ? <> for {amountOf(d.against)}</> : null}{d.against ? null : <small>{d.eth ? `${Number(d.eth).toPrecision(3)} ETH went with it` : "for an amount in the transaction"}</small>}</span>
      <span className="whitespace-nowrap text-right">{clockUtc(d.time)}<small><TxLink hash={d.tx} /></small></span>
    </li>
  );
}

export function ExposureReport({ x }: { x: ReturnType<typeof useExposure> }) {
  const f = x.found;
  if (!f) return null;
  const day = dayOf(f, f.done === x.steps);
  const { hours, deals } = day;
  const max = Math.max(1, ...(hours ?? []));
  const partners = new Map<string, number>();
  for (const m of f.moves) partners.set(m.other, (partners.get(m.other) ?? 0) + 1);
  const top = [...partners].filter(([a]) => BigInt(a) !== 0n).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const spent = f.trades.reduce((n, t) => n + Number(t.eth ?? 0), 0);
  // Six quiet hours in a row, once a full day has been read and there is enough to see.
  let quiet = -1;
  if (hours && f.moves.length >= 20) for (let h = 0; h < 24 && quiet < 0; h++) if ([0, 1, 2, 3, 4, 5].every((k) => hours[(h + k) % 24] === 0)) quiet = h;
  return (
    <>
    {f.cut ? <p className="sv-note warn mt-6" role="status" data-testid="exposure-cut">This wallet does too much for a full reading. Only the newest part of each period is shown, so every number below is a minimum.{f.left.own ? ` Left out: ${f.left.own} older ${f.left.own === 1 ? "transaction" : "transactions"} of its own.` : ""}{f.left.big ? ` Too large to read: ${f.left.big}.` : ""}{f.partial ? " This report is partial: the check stopped at its limit of requests." : ""}</p> : null}
    <div className="sv-two mt-6" data-testid="exposure-report">
      <div className="sv-stack">
        <div className="sv-card ink">
          <span className="sv-lab">Everybody can read this about</span>
          <a className="sv-hash sv-link" href={explorerAddress(f.address)} target="_blank" rel="noreferrer">{f.address}</a>
          <p className="mt-4 font-display text-[22px] font-semibold leading-tight tracking-tight" data-testid="summary">{summary(day)}{x.busy ? " Still reading…" : ""}</p>
          <div className="mt-4">
            <div className="sv-kv"><span>Holds right now</span><span>{Number(f.first.balance).toPrecision(4)} ETH</span></div>
            <div className="sv-kv"><span>Transactions ever sent</span><span>{f.first.sent.toLocaleString("en-US")}</span></div>
            <div className="sv-kv"><span>Kind</span><span>{f.first.contract ? "Contract" : "Ordinary wallet"}</span></div>
            <div className="sv-kv"><span>Time read</span><span>last {day.hoursRead} h</span></div>
            <div className="sv-kv"><span>Its own token movements</span><span data-testid="moves">{f.moves.length}{f.cut ? "+" : ""}</span></div>
            <div className="sv-kv"><span>ETH sent with buys</span><span>{spent ? spent.toPrecision(3) : "0"}{f.cut && spent ? "+" : ""}</span></div>
            <div className="sv-kv"><span>Reported by others, not counted</span><span data-testid="apart">{f.apartTotal}{f.cut ? "+" : ""}</span></div>
            {f.unverifiedTotal ? <div className="sv-kv"><span>Not verified, not counted</span><span data-testid="unverified">{f.unverifiedTotal}</span></div> : null}
          </div>
        </div>
        {!x.busy && f.moves.length ? <ShareCard key={f.address} day={day} address={f.address} /> : null}
        <div className="sv-card">
          <h2>Hours of the day</h2>
          {hours ? (
            <>
              <p className="mt-1 text-[14px] text-soft">Its own token movements per hour, UTC.</p>
              <div className="sv-hours mt-4" role="img" data-testid="hours" aria-label={f.moves.length ? `Busiest hour ${hours.indexOf(Math.max(...hours))}:00 UTC` : "No movement"}>{hours.map((n, h) => <i key={h} style={{ height: `${(n / max) * 100}%` }} title={`${h}:00 · ${n}`} />)}</div>
              <div className="mt-1 flex justify-between text-[12px] text-soft"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
            </>
          ) : null}
          <p className="mt-3 text-[14.5px]">{quiet >= 0 ? <><b>Guess, not a fact:</b> no movement from {String(quiet).padStart(2, "0")}:00 to {String((quiet + 6) % 24).padStart(2, "0")}:00 UTC today. A pause that returns every day can hint at when somebody sleeps.</> : !hours ? (f.cut ? "Not drawn: only a part of the day could be read, and the picture would be wrong." : x.busy ? "Drawn when the whole day has been read." : "Not drawn: the day was not read to its end.") : "One day is too short for a guess about this wallet's rhythm."}</p>
        </div>
        <div className="sv-card">
          <h2>Most frequent partners</h2>
          <ul className="sv-list mt-3">{top.map(([a, n]) => <li key={a}><a className="sv-hash sv-link" href={explorerAddress(a)} target="_blank" rel="noreferrer">{a}</a><b>{n}×</b></li>)}{top.length ? null : <li className="text-soft">None in this time.</li>}</ul>
          <p className="mt-2 text-[14px] text-soft">Only from what the wallet did itself. Often pools and routers, sometimes other wallets. The page does not know who is behind them.</p>
        </div>
      </div>
      <div className="sv-stack">
        <div className="sv-card">
          <h2>Trades it signed</h2>
          <p className="mt-1 text-[14px] text-soft">Read from token transfers and swap events. A trade that this page cannot recognise is missing here.</p>
          <ul className="sv-list sv-scroll mt-3" tabIndex={0} aria-label="Trades" data-testid="trades">
            {deals.slice(0, LIST).map((d) => <DealLine key={d.tx + d.main.token} d={d} />)}
            {deals.length ? null : <li className="text-soft">{x.busy ? "None so far…" : "None that this page can recognise."}</li>}
          </ul>
        </div>
        <div className="sv-card">
          <h2>{f.cut || f.moves.length > LIST ? "Newest token movements" : "Its token movements"}</h2>
          <p className="mt-1 text-[14px] text-soft">Signed by this wallet, or made by a contract that it had allowed.{f.moves.length > LIST ? ` The newest ${LIST} of ${f.moves.length}${f.cut ? "+" : ""} are listed.` : ""}</p>
          <ul className="sv-list sv-scroll mt-3" tabIndex={0} aria-label="Token movements">
            {f.moves.slice(0, LIST).map((m, i) => <li key={m.tx + i}><span>{m.inward ? "Received" : "Sent"} {amountOf(m)}<small>{m.inward ? "from" : "to"} <span className="sv-hash">{shortAddress(m.other)}</span>{m.signed ? "" : ", by an allowed contract"}</small></span><span className="whitespace-nowrap text-right">{clockUtc(m.time)}<small><TxLink hash={m.tx} /></small></span></li>)}
            {f.moves.length ? null : <li className="text-soft">{x.busy ? "None so far…" : "None in this time."}</li>}
          </ul>
        </div>
        {f.apart.length ? (
          <div className="sv-card" data-testid="apart-list">
            <h2>Not signed by this wallet</h2>
            <p className="mt-1 text-[14px] text-soft">Somebody else sent these. Some are real payments to it. Others only claim a movement, because anybody can create a token that reports one, to slip a false address into a history. This page cannot tell them apart, so it counts none of them and shows no wallet address or link. Never copy an address from such a line in an explorer.</p>
            <ul className="sv-list sv-scroll mt-3" tabIndex={0} aria-label="Movements reported by others">
              {f.apart.slice(0, LIST).map((m, i) => <li key={i}><span>{m.inward ? "In" : "Out"}, as reported: {amountOf(m)}</span><span className="whitespace-nowrap">{clockUtc(m.time)}</span></li>)}
            </ul>
            {f.apartTotal > Math.min(LIST, f.apart.length) ? <p className="mt-2 text-[14px] text-soft">{Math.min(LIST, f.apart.length)} of {f.apartTotal}{f.cut ? "+" : ""} are listed.</p> : null}
          </div>
        ) : null}
        {f.unverifiedTotal ? (
          <div className="sv-card" data-testid="unverified-list">
            <h2>Not verified</h2>
            <p className="mt-1 text-[14px] text-soft">The check stopped at its limit before it could find out whether the wallet made these movements itself. They may be its own or not.</p>
            <ul className="sv-list sv-scroll mt-3" tabIndex={0} aria-label="Movements that were not verified">
              {f.unverified.slice(0, LIST).map((m, i) => <li key={i}><span>{m.inward ? "In" : "Out"}, as reported: {amountOf(m)}</span><span className="whitespace-nowrap">{clockUtc(m.time)}</span></li>)}
            </ul>
            {f.unverifiedTotal > Math.min(LIST, f.unverified.length) ? <p className="mt-2 text-[14px] text-soft">{Math.min(LIST, f.unverified.length)} of {f.unverifiedTotal} are listed.</p> : null}
          </div>
        ) : null}
      </div>
    </div>
    </>
  );
}
export function ExposureTool() {
  const x = useExposure();
  const { check } = x;
  const [given, setGiven] = useState("");
  // An address typed on the home page arrives here in memory, never in the URL, where a server log would keep it.
  useEffect(() => {
    const t = setTimeout(() => {
      const a = takeHanded();
      if (!a) return;
      setGiven(a);
      void check(a);
    }, 0);
    return () => clearTimeout(t);
  }, [check]);
  return <><ExposureForm key={given} x={x} light id="exposure-address" start={given} /><ExposureReport x={x} /></>;
}
