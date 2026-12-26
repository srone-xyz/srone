"use client";

import { useId, useState } from "react";
import type { Candle } from "@/lib/pons";
import { priceText } from "@/components/app/parts";

const W = 800;
const H = 300;
/** Closing prices as a line. The pointer reads any point; arrow keys do the same. */
export function Chart({ candles, usd, label }: { candles: Candle[]; usd: number | null; label: string }) {
  const id = useId();
  const [at, setAt] = useState<number | null>(null);
  if (candles.length < 2) return <div className="sv-chart grid place-items-center text-soft"><p className="px-6 text-center">{candles.length ? "Only one trade in this time." : "No trades in this time."}</p></div>;
  const k = usd ?? 1;
  const lo = Math.min(...candles.map((c) => c.l));
  const hi = Math.max(...candles.map((c) => c.h));
  const pad = (hi - lo) * 0.08 || hi * 0.05;
  const [t0, t1] = [candles[0].t, candles[candles.length - 1].t];
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * W;
  const y = (p: number) => H - ((p - lo + pad) / (hi - lo + 2 * pad)) * H;
  const line = candles.map((c, i) => `${i ? "L" : "M"}${x(c.t).toFixed(1)} ${y(c.c).toFixed(1)}`).join("");
  const pick = at === null ? null : candles[Math.min(at, candles.length - 1)];
  const last = candles[candles.length - 1];
  const place = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const t = t0 + ((clientX - r.left) / r.width) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < candles.length; i++) if (Math.abs(candles[i].t - t) < Math.abs(candles[best].t - t)) best = i;
    setAt(best);
  };
  const left = pick ? (x(pick.t) / W) * 100 : 0;
  return (
    <div
      className="sv-chart"
      role="img"
      tabIndex={0}
      aria-label={`${label}. From ${priceText(candles[0].o * k, usd ? "$" : "Ξ")} to ${priceText(last.c * k, usd ? "$" : "Ξ")}.`}
      onPointerMove={(e) => place(e.clientX, e.currentTarget)}
      onPointerLeave={() => setAt(null)}
      onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") setAt((v) => Math.max(0, (v ?? candles.length) - 1));
        if (e.key === "ArrowRight") setAt((v) => Math.min(candles.length - 1, (v ?? -1) + 1));
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#f78db1" stopOpacity=".55" /><stop offset="1" stopColor="#f78db1" stopOpacity="0" /></linearGradient></defs>
        {[0.2, 0.4, 0.6, 0.8].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="#e3d7dc" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
        <path d={`${line}L${W} ${H}L0 ${H}Z`} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke="#1a0f14" strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        <line x1="0" x2={W} y1={y(last.c)} y2={y(last.c)} stroke="#f27aa3" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        {pick ? <line x1={x(pick.t)} x2={x(pick.t)} y1="0" y2={H} stroke="#1a0f14" strokeWidth="1" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      {pick ? (
        <div className="tip" style={left > 50 ? { right: `${100 - left}%`, marginRight: 8 } : { left: `${left}%`, marginLeft: 8 }}>
          {priceText(pick.c * k, usd ? "$" : "Ξ")} · {new Date(pick.t * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · {pick.v.toPrecision(3)} ETH
        </div>
      ) : null}
    </div>
  );
}
