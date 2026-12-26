"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ExposureForm, ExposureReport, useExposure } from "@/components/app/ExposureCheck";
import { useMarket, useNow, useReady, useRelay } from "@/components/app/hooks";
import { priceText } from "@/components/app/parts";
import { HashWord } from "@/components/home/HashWord";
import { shortAddress } from "@/config/brand";
import { RULES } from "@/config/contracts";
import { compact, showAmount } from "@/lib/amount";
import { dayOf } from "@/lib/deals";
import type { Hex } from "@/lib/zk/spend";

/* ---- first card: real notes of a throwaway key ---- */
type Note = { size: bigint; commitment: string; n: number };
/** The same functions that make a real note. The key exists for one moment and belongs to nobody. */
async function makeNote(size: bigint) {
  const [{ keysFrom, newSeed, innerFor }, { hex32, randomField }, { commitmentOf }] = await Promise.all([import("@/lib/zk/keys"), import("@/lib/zk/field"), import("@/lib/zk/hash")]);
  return hex32(commitmentOf(innerFor(keysFrom(newSeed()), "deposit", randomField()), 0n, size));
}
export function EnterVisual() {
  const [notes, setNotes] = useState<Note[]>([]);
  const add = (size: bigint) => void makeNote(size).then((commitment) => setNotes((l) => [{ size, commitment, n: (l[0]?.n ?? 0) + 1 }, ...l].slice(0, 3)));
  useEffect(() => {
    let off = false;
    void Promise.all(RULES.sizes.map(makeNote)).then((c) => !off && setNotes((l) => (l.length ? l : c.map((commitment, i) => ({ size: RULES.sizes[i], commitment, n: 3 - i })))));
    return () => void (off = true);
  }, []);
  return (
    <div className="flex h-full min-h-[430px] flex-col justify-between gap-8" data-tilt>
      <div aria-live="polite">
        {[0, 1, 2].map((i) => (
          <div key={notes[i]?.n ?? `empty${i}`} className={`sv-note-row ${i ? "old" : "sv-flash !rounded-[20px]"}`} style={{ opacity: 1 - i * 0.22 }}>
            <span className="sv-hash !text-[15px]">{notes[i] ? shortAddress(notes[i].commitment, 12, 6) : "0x…"}</span>
            <span className={`sv-tag ${i ? "clear" : ""}`}>{i ? "Older sample" : "Note, hides its owner"}</span>
          </div>
        ))}
        <p className="mt-3 text-[13.5px]">Made in your browser with a throwaway key. Press a size for another one.</p>
      </div>
      <div className="sv-sizes">{RULES.sizes.map((s) => <button key={String(s)} type="button" className="sv-size" onClick={() => add(s)} aria-label={`Make a sample note of ${showAmount(s)} ETH`}><b>{showAmount(s)}</b><span>ETH</span></button>)}</div>
    </div>
  );
}

/* ---- second card: one trade from both sides ---- */
export function TwoSides() {
  const market = useMarket();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [size, setSize] = useState("0.02");
  const [pick, setPick] = useState(0);
  const [spent, setSpent] = useState<{ nullifier: string; key: string } | null>(null);
  const rows = market.data?.rows.slice(0, 3) ?? [];
  const row = rows[pick] ?? rows[0];
  const usd = market.data?.ethUsd;
  const tokens = row ? (Number(size) / row.price) * 0.98 : 0;
  const [run, setRun] = useState(0);
  useEffect(() => {
    let off = false;
    void Promise.all([import("@/lib/zk/keys"), import("@/lib/zk/field"), import("@/lib/zk/hash")]).then(([k, f, h]) => {
      const keys = k.keysFrom(k.newSeed());
      const c = h.commitmentOf(k.innerFor(keys, "deposit", f.randomField()), 0n, 20000000000000000n);
      if (!off) setSpent({ nullifier: f.hex32(h.nullifierOf(c, 5n, keys.spendKey)) as Hex, key: f.hex32(keys.spendKey) });
    });
    return () => void (off = true);
  }, [run, side, size, pick]);
  return (
    <div className="sv-sim" data-testid="two-sides">
      <div className="sv-sim-card">
        <span className="whose sv-tag">Your screen</span>
        <div className="sv-seg" role="group" aria-label="Side">
          {(["buy", "sell"] as const).map((s) => <button key={s} type="button" aria-pressed={side === s} onClick={() => setSide(s)}>{s === "buy" ? "Buy" : "Sell"}</button>)}
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Token">{rows.map((r, i) => <button key={r.address} type="button" className="sv-chip max-w-full truncate" aria-pressed={r === row} onClick={() => setPick(i)}>{r.symbol}</button>)}</div>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Amount in ETH">{["0.005", "0.02", "0.05"].map((s) => <button key={s} type="button" className="sv-chip" aria-pressed={size === s} onClick={() => setSize(s)}>{s}</button>)}</div>
        <dl className="mt-4">
          <div className="sv-kv"><dt>Who</dt><dd>You</dd></div>
          <div className="sv-kv"><dt>{side === "buy" ? "Spend" : "Sell"}</dt><dd>{side === "buy" ? `${size} ETH` : row ? `${compact(Number(size) / row.price)} ${row.symbol}` : "…"}</dd></div>
          <div className="sv-kv"><dt>{side === "buy" ? "Receive, about" : "Worth, about"}</dt><dd>{row ? (side === "buy" ? `${compact(tokens)} ${row.symbol}` : `${size} ETH`) : "…"}</dd></div>
          <div className="sv-kv"><dt>Price</dt><dd>{row ? priceText(row.price * (usd ?? 1), usd ? "$" : "Ξ") : "…"}</dd></div>
        </dl>
        <button type="button" className="sv-go wide mt-4" onClick={() => setRun((n) => n + 1)}>Try it again</button>
      </div>
      <div className="sv-ribbed" aria-live="polite">
        <span className="whose sv-tag !bg-glass">Public record</span>
        <dl className="text-[14.5px]">
          <dt>Trader</dt><dd className="font-semibold">SroneVault</dd>
          <dt>Order</dt><dd className="font-semibold">{row ? (side === "buy" ? `bought ${compact(tokens)} ${row.symbol} with ${size} ETH` : `sold ${compact(Number(size) / row.price)} ${row.symbol}`) : "…"}</dd>
          <dt>Sent by</dt><dd className="font-semibold">the relayer&apos;s wallet</dd>
          <dt>Spent marker</dt><dd className="sv-hash !text-[12px]">{spent ? shortAddress(spent.nullifier, 18, 10) : "…"}</dd>
          <dt>Whose note</dt><dd><span className="sv-tag">not published</span></dd>
        </dl>
        <p className="mt-3 text-[13px] opacity-85">An example at this minute&apos;s price. Nothing is sent. With few users, amount and time can still give you away.</p>
      </div>
    </div>
  );
}

/* ---- third card: the running round of shared exits ---- */
export function ExitBoard() {
  const relay = useRelay();
  const now = useNow(1000) / 1000;
  const rounds = relay.data?.on ? relay.data.rounds : [];
  const best = rounds.length ? rounds.reduce((a, b) => (b.waiting > a.waiting ? b : a), rounds[1] ?? rounds[0]) : null;
  const left = best && now ? Math.max(0, best.closes - now) : 0;
  const [demo, setDemo] = useState(0);
  const seats = best ? best.waiting : demo;
  return (
    <div className="flex h-full flex-col justify-between gap-6" data-tilt>
      <div className="sv-board" data-testid="exit-board">
        <div className="flex flex-wrap justify-between gap-2 text-[14.5px] opacity-85">
          <span>{best ? `Round for ${showAmount(best.size)} ETH` : "Sample round"}</span>
          <span>{best ? `closes in ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}` : (relay.data?.why ?? "Asking the relayer…")}</span>
        </div>
        <p className="big">{seats}<span className="ml-[.35em] text-[.42em] tracking-[-.02em]">of {RULES.minTogether}{seats >= RULES.minTogether ? "+" : ""}</span></p>
        <div>
          <div className="sv-seats" aria-hidden="true">{Array.from({ length: RULES.maxTogether }, (_, i) => <i key={i} className={i < seats ? "on" : ""} />)}</div>
          <p className="mt-3 text-[14px] opacity-85">{best ? "Real withdrawals waiting right now." : seats >= RULES.minTogether ? "Enough: they would leave in one transaction." : "Add sample withdrawals. Three are the least that can go."}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {best ? <Link className="sv-go dark" href="/withdraw">Join a round</Link> : <><button type="button" className="sv-go dark" onClick={() => setDemo((n) => (n >= RULES.maxTogether ? 0 : n + 1))}>{demo >= RULES.maxTogether ? "Empty the round" : "Add one"}</button><Link className="sv-btn-line !min-h-[47px] !px-6" href="/withdraw">Withdraw page</Link></>}
      </div>
    </div>
  );
}

/* ---- dark part: exposure check, with characters from real transactions ---- */
export function ExposureHome() {
  const market = useMarket();
  const x = useExposure();
  const ready = useReady();
  const f = x.found;
  const hashes = useMemo(() => (f?.moves.length ? f.moves.map((m) => m.tx.slice(2)) : (market.data?.feed.map((t) => t.tx.slice(2)) ?? [])).join(""), [f, market.data]);
  const day = f ? dayOf(f, f.done === x.steps) : null;
  const facts: [string, string][] = f && day
    ? [["Token movements", f.moves.length], ["Trades signed", day.deals.length], ["Tokens traded", day.tokens]].map(([a, n]) => [String(a), `${n}${f.cut ? "+" : ""}`])
    : [["Every trade", "Public"], ["Every balance", "Public"], ["Every partner", "Public"]];
  return (
    <section className="sv-dark" id="exposure" data-pointer>
      <h2 className="sv-h2 sv-lines" data-reveal><span><i>Your wallet</i></span><span><i>talks already.</i></span></h2>
      <div className="sv-hashes">{ready ? <HashWord hashes={hashes} word="Public." /> : null}</div>
      <p className="mt-3 text-right text-[13.5px] opacity-75">{f?.moves.length ? "Characters from this wallet's own transactions." : "Characters from the newest Pons trades."}</p>
      <ExposureForm x={x} id="exposure-home" />
      <div className="sv-facts" data-stagger>{facts.map(([a, b]) => <div key={a}><span>{a}</span><b data-testid="fact">{b}</b></div>)}</div>
      {f ? <div className="text-ink"><ExposureReport x={x} /></div> : null}
    </section>
  );
}
