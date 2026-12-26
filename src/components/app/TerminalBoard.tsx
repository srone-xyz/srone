"use client";

import { useState } from "react";
import { Chart } from "@/components/app/Chart";
import { Change, Price, TxLink, priceText } from "@/components/app/parts";
import { Ticket, usePaper } from "@/components/app/Ticket";
import { useEngine, useMarket, useNow, useToken } from "@/components/app/hooks";
import { BRAND, LAUNCHPAD, TOKEN, explorerToken, isAddress, shortAddress } from "@/config/brand";
import { compact, showAmount } from "@/lib/amount";
import { age } from "@/lib/format";
import type { Curve } from "@/lib/pons";

const OWN = TOKEN.isLive ? BRAND.ca.toLowerCase() : null;
const RANGES = [["1h", "Hour"], ["6h", "6 hours"], ["1d", "Day"]] as const;

/** A token without a pool yet: how far its curve is, and where it trades until then. */
function CurveView({ curve, address, symbol }: { curve: Curve; address: string; symbol: string }) {
  const part = curve.full ? 1 : Math.min(1, curve.raised / curve.goal);
  return (
    <div className="sv-curve" data-testid="curve">
      <p className="sv-price !text-[54px]">{(part * 100).toFixed(1)}%</p>
      <p className="mt-2 font-semibold">{curve.raised.toPrecision(3)} of {curve.goal} ETH collected</p>
      <div className="sv-bar mt-4 !h-[14px]" role="progressbar" aria-label={`Bonding curve of ${symbol}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><i style={{ width: `${Math.max(1, part * 100)}%` }} /></div>
      <p className="mt-4 text-[14.5px] text-soft">{curve.full ? "The curve is sold out and its pool is being opened. The chart starts with the first trade in the pool." : `${symbol} trades on Pons until its curve is full. Then it gets a pool, and the chart and paper trading start here. Nobody can say if or when that happens.`}</p>
      <div className="mt-4 flex flex-wrap gap-2"><a className="sv-btn mini" href={LAUNCHPAD.tokenUrl(address)} target="_blank" rel="noreferrer">View on {LAUNCHPAD.name}</a><a className="sv-btn-line mini" href={explorerToken(address)} target="_blank" rel="noreferrer">Explorer</a></div>
    </div>
  );
}

/** The whole terminal: ticket, chart, tokens. On the home page it is the picture of the hero, and works there too. */
export function TerminalBoard({ compact: small = false }: { compact?: boolean }) {
  const market = useMarket();
  const [picked, setPicked] = useState<string | null>(null);
  const [range, setRange] = useState<"1h" | "6h" | "1d">("1h");
  const [mode, setMode] = useState<"paper" | "vault">("paper");
  const [search, setSearch] = useState("");
  const [paper, setPaper] = usePaper();
  const snap = useEngine();
  const now = useNow(1000);
  const rows = market.data?.rows ?? [];
  const address = picked ?? (market.data?.own ? OWN : null) ?? rows[0]?.address ?? null;
  const view = useToken(address, range);
  const row = rows.find((r) => r.address === address);
  const usd = view.data?.ethUsd ?? market.data?.ethUsd ?? null;
  const token = view.data?.token ?? (row ? { address: row.address, symbol: row.symbol, name: row.name, refused: null, supply: row.price ? row.cap / row.price : 0 } : null);
  const price = view.data?.price ?? row?.price ?? null;
  const curve = view.data?.curve ?? null;
  const q = search.trim().toLowerCase();
  const shown = isAddress(q) ? [] : rows.filter((r) => !q || r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q));
  const bags = mode === "paper" ? Object.entries(paper.bags).map(([a, b]) => ({ a, symbol: b.symbol, amount: BigInt(b.amount) })) : snap.balances.filter(([a]) => BigInt(a) !== 0n).map(([a, n]) => ({ a: a as string, symbol: rows.find((r) => r.address === a)?.symbol ?? shortAddress(a), amount: n }));

  return (
    <div className="sv-term" data-testid="terminal">
      <div className="tk">{token ? <Ticket key={token.address} token={token} mode={mode} setMode={setMode} /> : <p className="py-10 text-center">Loading tokens…</p>}</div>

      <div className="ch">
        {token ? (
          <>
            <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2">
              <div className="min-w-0">
                <h2 className="truncate !text-[26px]">{token.symbol}</h2>
                <p className="truncate text-[13px] text-soft">{token.name}</p>
                {!picked && token.address !== OWN ? <p className="text-[12.5px] text-soft">Busiest right now, not a pick</p> : null}
              </div>
              <div key={price} className="sv-flash"><Price value={price === null ? null : price * (usd ?? 1)} sign={usd ? "$" : "Ξ"} /></div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              {curve ? <span className="sv-tag">On its bonding curve</span> : <div className="flex gap-1.5" role="group" aria-label="Time shown">
                {RANGES.map(([k, l]) => <button key={k} type="button" className="sv-chip" aria-pressed={range === k} onClick={() => setRange(k)}>{l}</button>)}
              </div>}
              <p className="text-[13px] text-soft">
                {token.supply && price ? <>Value of all tokens <b className="text-ink">{usd ? "$" : "Ξ"}{compact(token.supply * price * (usd ?? 1))}</b></> : null}
              </p>
            </div>
            {curve ? <CurveView curve={curve} address={token.address} symbol={token.symbol} /> : view.data ? <Chart candles={view.data.candles} usd={usd} label={`Price of ${token.symbol}`} /> : <div className="sv-chart grid place-items-center text-soft">{view.error || "Reading trades from the chain…"}</div>}
            {view.data?.cut ? <p className="mt-1 text-[13px] text-soft">This pool trades so much that only the newest part of this time is shown.</p> : null}
            {token.refused && !curve ? <p className="sv-note warn mt-3">The vault cannot trade this token: {token.refused}</p> : null}
            {small ? null : (
              <>
                <p className="sv-hash mt-4 !text-[12.5px] text-soft">{token.address}</p>
                {curve ? null : <><h3 className="mt-5 !text-[18px]">Last trades in the pool</h3>
                <ul className="sv-list sv-scroll mt-2 !max-h-[250px]" tabIndex={0} aria-label="Last trades">
                  {view.data?.trades.map((t, i) => (
                    <li key={`${t.tx}${i}`} className="!py-2 text-[14px]">
                      <span><b className={t.buy ? "sv-up" : "sv-down"}>{t.buy ? "Buy" : "Sell"}</b> {t.eth.toPrecision(3)} ETH <small className="!inline">at {priceText(t.price * (usd ?? 1), usd ? "$" : "Ξ")}</small></span>
                      <span className="whitespace-nowrap text-soft">{now ? `${age(now / 1000 - t.time)} ago · ` : ""}<TxLink hash={t.tx}>tx</TxLink></span>
                    </li>
                  ))}
                  {view.data && !view.data.trades.length ? <li>None in this time.</li> : null}
                </ul></>}
              </>
            )}
          </>
        ) : (
          <div className="grid h-[360px] place-items-center px-6 text-center text-soft"><p role="status">{market.error || "Reading the newest trades from the chain…"}</p></div>
        )}
      </div>

      <div className="ls">
        <label className="sr-only" htmlFor={small ? "search-home" : "search"}>Search or enter a token address</label>
        <input
          id={small ? "search-home" : "search"}
          className="sv-input !min-h-[40px] !text-[14px]"
          placeholder="Name or 0x address"
          autoComplete="off"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            const v = e.target.value.trim();
            if (isAddress(v)) setPicked(v.toLowerCase());
          }}
        />
        <p className="px-2 py-2 text-[12.5px] text-soft" data-testid="market-age">
          {market.data && now ? `Traded within ${market.data.minutes} min · read ${age((now - market.data.at) / 1000)} ago` : "Pons tokens, read from the chain"}
        </p>
        {OWN && !small ? (
          <button type="button" className="sv-coin mb-1" aria-pressed={address === OWN} onClick={() => { setSearch(""); setPicked(OWN); }}>
            <span className="av" aria-hidden="true">S</span>
            <span className="col-span-2 min-w-0"><b>{BRAND.ticker}</b><small>The token of this project</small></span>
          </button>
        ) : null}
        <div className="sv-coins">
          {shown.filter((r) => small || r.address !== OWN).map((r) => (
            <button key={r.address} type="button" className="sv-coin" aria-pressed={r.address === address} onClick={() => setPicked(r.address)}>
              <span className="av" aria-hidden="true">{[...r.symbol][0]?.toUpperCase()}</span>
              <span className="min-w-0"><b className="truncate">{r.symbol}</b><small className="truncate">{r.volume.toPrecision(3)} ETH</small></span>
              <span className="text-right"><b>{priceText(r.price * (usd ?? 1), usd ? "$" : "Ξ")}</b><small><Change value={r.change} /></small></span>
            </button>
          ))}
          {market.data && !shown.length ? <p className="p-2 text-[14px] text-soft">{isAddress(q) ? "Showing the token at this address." : "Not in this list. Enter the address to open any Pons token."}</p> : null}
        </div>
        {small ? null : <p className="px-2 pt-2 text-[12.5px] text-soft">The busiest {rows.length || ""} tokens of the last minutes. Any other Pons token opens by its address.</p>}
        {small ? null : (
          <>
            <h3 className="mt-5 px-2 !text-[18px]">{mode === "paper" ? "Paper holdings" : "In the vault"}</h3>
            <ul className="mt-1 px-2">
              <li className="sv-kv"><span>ETH</span><span>{showAmount(mode === "paper" ? paper.eth : (snap.balances.find(([a]) => BigInt(a) === 0n)?.[1] ?? 0n))}</span></li>
              {bags.map((b) => <li key={b.a} className="sv-kv"><button type="button" className="sv-link truncate" onClick={() => setPicked(b.a)}>{b.symbol}</button><span>{showAmount(b.amount, 2)}</span></li>)}
            </ul>
            {mode === "paper" && paper.log.length ? <button type="button" className="sv-btn-line mini mt-3" onClick={() => setPaper(null)}>Start over with 1 paper ETH</button> : null}
          </>
        )}
      </div>
    </div>
  );
}
