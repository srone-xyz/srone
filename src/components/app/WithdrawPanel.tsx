"use client";

import { useState } from "react";
import { ErrorNote, NeedKey, NeedWallet, StageNote, TxLink } from "@/components/app/parts";
import { HeldNotes } from "@/components/app/HeldNotes";
import { useEngine, useJob, useNow, useReady, useRelay } from "@/components/app/hooks";
import { useWallet } from "@/components/wallet/WalletProvider";
import { isAddress, shortAddress } from "@/config/brand";
import { RULES, VAULT_ADDRESS, vaultLive } from "@/config/contracts";
import { exact, parseAmount, showAmount } from "@/lib/amount";
import { ETH, balanceOf, deadlineFrom, forgetWaiting, join, mostOf, perform, type Result } from "@/lib/engine";
import { STATUS } from "@/lib/copy";
import { age } from "@/lib/format";
import type { RelayStatus } from "@/lib/server/relayer";
import type { Hex, Order } from "@/lib/zk/spend";

export function WithdrawPanel() {
  const ready = useReady();
  const snap = useEngine();
  const [tab, setTab] = useState<"alone" | "together">("alone");
  if (!ready) return <div className="sv-card">This page needs JavaScript, because the proof is made in your browser.</div>;
  return (
    <div className="sv-card sv-stack mx-auto w-full max-w-[600px]">
      <div className="sv-seg" role="group" aria-label="How to leave">
        <button type="button" aria-pressed={tab === "alone"} onClick={() => setTab("alone")}>Alone, now</button>
        <button type="button" aria-pressed={tab === "together"} onClick={() => setTab("together")}>With others</button>
      </div>
      {!vaultLive() ? <p className="sv-note warn">{STATUS()}</p> : !snap.open ? <NeedKey why="Open your key to see what you can take out." /> : null}
      {tab === "alone" ? <Alone /> : <Together />}
      <HeldNotes />
    </div>
  );
}

function To({ value, set, id }: { value: string; set: (v: string) => void; id: string }) {
  const bad = value !== "" && (!isAddress(value) || value.toLowerCase() === VAULT_ADDRESS || /^0x0{40}$/.test(value));
  return (
    <div>
      <label className="sv-lab" htmlFor={id}>To this wallet</label>
      <input id={id} className="sv-input sv-hash" autoComplete="off" spellCheck={false} placeholder="0x…" value={value} onChange={(e) => set(e.target.value.trim())} aria-invalid={bad} />
      <p className="mt-1.5 text-[13px] text-soft">{bad ? "This is not an address the vault can pay." : "A wallet that already dealt with your deposit wallet shows the link. Double-check the address: nobody can bring the money back."}</p>
    </div>
  );
}
const goodTo = (v: string) => isAddress(v) && v.toLowerCase() !== VAULT_ADDRESS && !/^0x0{40}$/.test(v);

function Alone() {
  const snap = useEngine();
  const relay = useRelay();
  const { address, sendTransaction } = useWallet();
  const [asset, setAsset] = useState<Hex>(ETH);
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [own, setOwn] = useState(false);
  const job = useJob<Result>();
  const isEth = BigInt(asset) === 0n;
  // Tokens carry no fee in the vault, so a relayer would send them for nothing.
  const relayer = isEth && !own && Boolean(relay.data?.on);
  const fee = relayer ? BigInt(relay.data!.fees!.withdraw) : 0n;
  const have = snap.open ? balanceOf(asset) : 0n;
  const most = snap.open ? mostOf(asset) : 0n;
  const amount = parseAmount(text) ?? 0n;
  const room = snap.vault?.exitRoom ?? 0n;
  const problem = text && !amount ? "Write a number, with a dot for decimals." : amount > have ? "That is more than you have." : amount > most ? `One withdrawal can use two notes, at most ${showAmount(most, 6)}. Take out this much first, or combine notes on the account page.` : isEth && snap.vault && amount > room ? `The vault can pay out ${showAmount(room)} ETH right now. The limit grows back within the hour.` : amount && amount <= fee ? "This is less than the relayer's fee." : "";
  const unit = isEth ? "ETH" : shortAddress(asset);
  const can = snap.open && snap.sync === "ok" && amount > 0n && !problem && goodTo(to) && !job.busy;
  const go = () => {
    const order: Order = { kind: "withdraw", payment: { asset, amount, to: to.toLowerCase() as Hex, fee, feeTo: relayer ? relay.data!.address! : ETH, deadline: deadlineFrom() } };
    void job.run((s) => perform(order, relayer ? { kind: "relayer" } : { kind: "wallet", from: address as Hex, send: sendTransaction }, s)).then((r) => r && setText(""));
  };
  const button = <button type="button" className="sv-go wide" disabled={!can} onClick={go} data-testid="withdraw-go">{relayer ? "Withdraw through the relayer" : "Withdraw with my wallet"}</button>;
  return (
    <div className="sv-stack" data-testid="withdraw-alone">
      <p className="text-soft">{vaultLive() ? "The owner cannot pause this. The hourly limit applies." : "This is how leaving will work. There is no vault yet, so nothing can be sent."} A withdrawal alone is easier to connect with you than a shared one.</p>
      {snap.balances.length ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="What to take out">
          {snap.balances.map(([a]) => <button key={a} type="button" className="sv-chip" aria-pressed={a === asset} onClick={() => { setAsset(a); setText(""); }}>{BigInt(a) === 0n ? "ETH" : shortAddress(a)}</button>)}
        </div>
      ) : null}
      <div>
        <label className="sv-lab" htmlFor="w-amount">Amount in {unit}</label>
        <div className="flex gap-2">
          <input id="w-amount" className="sv-input" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="0" />
          <button type="button" className="sv-btn-line" disabled={!most} onClick={() => setText(exact(isEth && snap.vault && room < most ? room : most))}>Most</button>
        </div>
        <p className="mt-1.5 text-[13px] text-soft" role="status">{problem || `You have ${showAmount(have, 6)} ${unit}.${isEth ? " Round amounts stand out less." : " Tokens leave as they are."}`}</p>
      </div>
      <To value={to} set={setTo} id="w-to" />
      {isEth ? (
        <label className="sv-check"><input type="checkbox" checked={!relayer} disabled={!relay.data?.on} onChange={(e) => setOwn(e.target.checked)} data-testid="own-wallet" /><span>Send it with my own wallet. {!vaultLive() ? "" : relay.data && !relay.data.on ? `${relay.data.why ?? ""} This way does not need the relayer.` : "Works without the relayer; that wallet shows up next to the withdrawal."}</span></label>
      ) : <p className="sv-note">Tokens go out through your own wallet, which pays the gas and shows up next to the withdrawal. To avoid that, sell them first.</p>}
      <div>
        {relayer ? <div className="sv-kv"><span>Relayer&apos;s gas fee</span><span>{showAmount(fee)} ETH</span></div> : null}
        <div className="sv-kv"><span>Arrives</span><span data-testid="withdraw-arrives">{amount > fee ? showAmount(amount - fee, 8) : "0"} {unit}</span></div>
      </div>
      {relayer || !vaultLive() ? button : <NeedWallet why="Connect any wallet with a little ETH for gas.">{button}</NeedWallet>}
      <StageNote stage={job.stage} />
      <ErrorNote text={job.error} />
      {job.result ? <p className="sv-note good" role="status">Paid out. <TxLink hash={job.result.hash} /></p> : null}
    </div>
  );
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

function Together() {
  const snap = useEngine();
  const relay = useRelay();
  const now = useNow(1000) / 1000;
  const [size, setSize] = useState<bigint>(RULES.sizes[1]);
  const [to, setTo] = useState("");
  const job = useJob<{ waiting: number; closes: number }>();
  const round = relay.data?.rounds.find((r) => BigInt(r.size) === size);
  const most = snap.open ? mostOf(ETH) : 0n;
  const can = Boolean(relay.data?.on && round && snap.open && snap.sync === "ok" && goodTo(to) && most >= size && !job.busy);
  return (
    <div className="sv-stack" data-testid="withdraw-together">
      <p className="text-soft">Three to seven withdrawals of one size leave in one transaction when the round closes. Your note stays yours until then. The vault counts withdrawals, not people: one person can fill several places.</p>
      <div className="sv-sizes" role="radiogroup" aria-label="Size of the round">
        {RULES.sizes.map((s) => {
          const r = relay.data?.rounds.find((x) => BigInt(x.size) === s);
          return <button key={String(s)} type="button" role="radio" aria-checked={size === s} className="sv-size !min-h-[112px] !shadow-none outline outline-1 outline-line" onClick={() => setSize(s)}><b>{showAmount(s)}</b><span className="text-[13px]">ETH · {r ? `${r.waiting} in` : "no round"}</span></button>;
        })}
      </div>
      <To value={to} set={setTo} id="t-to" />
      <div>
        <div className="sv-kv"><span>Round closes in</span><span className="tabular-nums">{round && now ? clock(Math.max(0, round.closes - now)) : "–"}</span></div>
        <div className="sv-kv"><span>Waiting now</span><span>{round ? `${round.waiting}, at least ${RULES.minTogether} needed` : "–"}</span></div>
        <div className="sv-kv"><span>Relayer&apos;s gas fee</span><span>{round ? `${showAmount(round.fee)} ETH` : "–"}</span></div>
        <div className="sv-kv"><span>Arrives</span><span>{round ? `${showAmount(size - BigInt(round.fee), 8)} ETH` : "–"}</span></div>
      </div>
      {vaultLive() && relay.data && !relay.data.on ? <p className="sv-note warn">{relay.data.why} Rounds need the relayer. Alone you can leave without it, within the hourly limit.</p> : null}
      {snap.open && snap.sync === "ok" && most < size ? <p className="sv-note">You need {showAmount(size)} ETH in one or two notes for this round.</p> : null}
      <button
        type="button"
        className="sv-go wide"
        disabled={!can}
        data-testid="join-go"
        onClick={() => round && void job.run(async (s) => {
          // The round on the page can be some seconds old. Joining one that is just ending would mean waiting there alone.
          const res = await fetch("/api/relay", { cache: "no-store" });
          if (!res.ok) throw new Error("The relayer did not answer. Try again in a moment.");
          const latest = (await res.json()) as RelayStatus;
          const fresh = latest.rounds.find((x) => BigInt(x.size) === size);
          if (!latest.on || !fresh) throw new Error(latest.why ?? "The relayer did not answer. Try again in a moment.");
          // A lower fee needs no second look, a higher one does.
          if (BigInt(fresh.fee) > BigInt(round.fee)) {
            relay.reload();
            throw new Error("A new round has started with a higher fee. Look at it, then join again.");
          }
          const r = await join(size, to as Hex, { size, fee: BigInt(fresh.fee), feeTo: fresh.feeTo, deadline: BigInt(fresh.deadline) }, fresh.closes, s);
          relay.reload();
          return r;
        })}
      >
        Join this round
      </button>
      <StageNote stage={job.stage} />
      <ErrorNote text={job.error} />
      {snap.waiting.length ? (
        <div className="sv-note good" role="status" data-testid="waiting">
          <p>{snap.waiting.map((w) => `${showAmount(w.size)} ETH to ${shortAddress(w.to)}${now ? (w.closes > now ? `, leaves in ${age(w.closes - now)} if at least three are in` : ", being sent or dropped") : ""}`).join(". ")}.</p>
          {snap.waiting.flatMap((w) => relay.data?.dropped.find((d) => BigInt(d.size) === w.size && d.closes === w.closes) ?? []).map((d) => <p key={d.size + d.closes} className="mt-1 font-semibold" data-testid="dropped">{d.why}</p>)}
          <p className="mt-1">Too few in the round? Then it is dropped and nothing happened to your note.</p>
          <button type="button" className="sv-btn-line mini mt-2" onClick={forgetWaiting}>Use this note otherwise</button>
        </div>
      ) : null}
    </div>
  );
}
