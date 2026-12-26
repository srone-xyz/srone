"use client";

import Link from "next/link";
import { NavWallet } from "@/components/wallet/WalletButton";
import { useWallet } from "@/components/wallet/WalletProvider";
import { explorerTx, shortAddress } from "@/config/brand";
import { smallPrice } from "@/lib/amount";
import type { Stage } from "@/lib/engine";
import type { TxState } from "@/components/app/useTx";

export function Price({ value, sign = "$" }: { value: number | null; sign?: string }) {
  if (value === null || !(value > 0)) return <span className="sv-price">…</span>;
  const p = smallPrice(value);
  return <span className="sv-price" aria-label={`${sign}${value.toPrecision(3)}`}>{sign}{p.zeros > 0 ? <>0.0<sub>{p.zeros}</sub>{p.digits}</> : p.text}</span>;
}
export const priceText = (value: number, sign = "$") => {
  const p = smallPrice(value);
  return p.zeros > 0 ? `${sign}0.0${String(p.zeros).replace(/\d/g, (d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)])}${p.digits}` : `${sign}${p.text}`;
};
export const Change = ({ value }: { value: number }) => <span className={value < 0 ? "sv-down" : "sv-up"}>{value < 0 ? "−" : "+"}{Math.abs(value * 100).toFixed(1)}%</span>;
export const TxLink = ({ hash, children }: { hash: string; children?: React.ReactNode }) => <a className="sv-link" href={explorerTx(hash)} target="_blank" rel="noreferrer">{children ?? shortAddress(hash)}</a>;

const STAGES: Record<Stage, string> = {
  making: "Putting the transaction together…",
  proving: "Making the proof in this browser. The first one loads about 9 MB and takes longer…",
  sending: "Sending…",
  waiting: "On its way. Waiting for the chain…",
};
export const StageNote = ({ stage }: { stage: Stage | null }) => (stage ? <p className="sv-note" role="status"><span className="sv-dot live mr-2" />{STAGES[stage]}</p> : null);
export const ErrorNote = ({ text }: { text: string }) => (text ? <p className="sv-note bad" role="alert">{text}</p> : null);

export function TxNote({ state, done }: { state: TxState; done: string }) {
  if (state.step === "idle") return null;
  if (state.step === "error") return <ErrorNote text={state.message ?? "It did not work."} />;
  const text = state.step === "wallet" ? "Confirm in your wallet…" : state.step === "mining" ? "Sent. Waiting for the chain…" : done;
  return <p className={`sv-note ${state.step === "done" ? "good" : ""}`} role="status">{text} {state.hash ? <TxLink hash={state.hash} /> : null}</p>;
}

/** Shows its children once a wallet is connected and on Robinhood Chain. */
export function NeedWallet({ why, children }: { why: string; children: React.ReactNode }) {
  const { address, onChain, switchNetwork, switching } = useWallet();
  if (!address)
    return (
      <div className="sv-note flex flex-wrap items-center justify-between gap-3">
        <span className="min-w-0 flex-1 basis-52">{why}</span>
        <NavWallet className="sv-btn mini" />
      </div>
    );
  if (!onChain)
    return (
      <div className="sv-note warn flex flex-wrap items-center justify-between gap-3">
        <span>Your wallet is on another network.</span>
        <button type="button" className="sv-btn mini" disabled={switching} onClick={() => void switchNetwork()}>{switching ? "Confirm in wallet…" : "Switch to Robinhood Chain"}</button>
      </div>
    );
  return <>{children}</>;
}
export const NeedKey = ({ why }: { why: string }) => (
  <div className="sv-note flex flex-wrap items-center justify-between gap-3">
    <span className="min-w-0 flex-1 basis-52">{why}</span>
    <Link className="sv-btn mini" href="/account">Open account</Link>
  </div>
);
