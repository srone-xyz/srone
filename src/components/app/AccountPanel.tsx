"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { FileDrop } from "@/components/app/FileDrop";
import { ErrorNote, NeedWallet, StageNote, TxLink, TxNote } from "@/components/app/parts";
import { HeldNotes } from "@/components/app/HeldNotes";
import { download, useBox, useEngine, useJob, useReady, useRelay } from "@/components/app/hooks";
import { useTx } from "@/components/app/useTx";
import { useWallet } from "@/components/wallet/WalletProvider";
import { shortAddress } from "@/config/brand";
import { RULES, SMALL_CROWD, VAULT_ADDRESS, vaultLive } from "@/config/contracts";
import { showAmount } from "@/lib/amount";
import { HIDES, RISK, STATUS } from "@/lib/copy";
import { ETH, closeKey, deadlineFrom, depositCall, notesOf, openKey, perform, sync, type Result, type Via } from "@/lib/engine";
import { plural } from "@/lib/format";
import { MIN_PASSWORD, createVault, openBox, readBox, weakPassword, type Box } from "@/lib/vault";
import type { Hex, Order } from "@/lib/zk/spend";

export function AccountPanel() {
  const snap = useEngine();
  const ready = useReady();
  const [box] = useBox();
  if (!ready) return <div className="sv-card"><h2>Your key</h2><p className="mt-2">This page needs JavaScript, because the key is made in your browser.</p></div>;
  if (snap.open) return <Open />;
  return <div className="sv-stack mx-auto w-full max-w-[520px]">{box ? <><Unlock box={box} /><Forget box={box} /></> : <Start />}</div>;
}

const fileName = (b: Box) => `srone-key-${b.salt.slice(2, 8)}.json`;

function Start() {
  const [mode, setMode] = useState<"make" | "load">("make");
  return (
    <div className="sv-card sv-stack">
      <div className="sv-seg" role="group" aria-label="New or existing key">
        <button type="button" aria-pressed={mode === "make"} onClick={() => setMode("make")}>New key</button>
        <button type="button" aria-pressed={mode === "load"} onClick={() => setMode("load")}>I have a key file</button>
      </div>
      {mode === "make" ? <Make /> : <Load />}
    </div>
  );
}

/** Password, download, and proof that the download opens. Only then is the key kept, and only then can anything be deposited. */
function Make() {
  const [, setBox] = useBox();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [made, setMade] = useState<Box | null>(null);
  const [saved, setSaved] = useState(false);
  const [check, setCheck] = useState("");
  const [file, setFile] = useState<Box | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLHeadingElement>(null);

  if (!made)
    return (
      <form
        className="sv-stack"
        data-testid="make-key"
        onSubmit={async (e) => {
          e.preventDefault();
          const weak = weakPassword(password);
          if (weak) return setProblem(weak);
          if (password !== again) return setProblem("The two passwords are different.");
          setProblem("");
          setBusy(true);
          const v = await createVault(password);
          v.seed.fill(0);
          setMade(v.box);
          setPassword("");
          setAgain("");
          setBusy(false);
          setTimeout(() => top.current?.focus(), 0);
        }}
      >
        <div><h2>Choose a password</h2><p className="mt-2 text-soft">It locks your key file. Nobody can reset it. Without the file and its password, your balance is lost for good.</p></div>
        <div><label className="sv-lab" htmlFor="new-password">Password, at least {MIN_PASSWORD} characters</label><input id="new-password" className="sv-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        <div><label className="sv-lab" htmlFor="new-password-2">Once more</label><input id="new-password-2" className="sv-input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></div>
        <ErrorNote text={problem} />
        <button type="submit" className="sv-go wide" disabled={busy || !password || !again}>{busy ? "Making the key…" : "Make my key"}</button>
      </form>
    );
  return (
    <div className="sv-stack" data-testid="check-key">
      <div><h2 ref={top} tabIndex={-1} className="outline-none">Save the key file</h2><p className="mt-2 text-soft">Keep it with a second copy somewhere else. With its password it finds your notes on the chain again, on any computer.</p></div>
      <button type="button" className={saved ? "sv-btn-line" : "sv-go wide"} onClick={() => { download(fileName(made), made); setSaved(true); }}>{saved ? "Download again" : "Download key file"}</button>
      {saved ? (
        <>
          <div className="mt-3"><h2>Prove that it opens</h2><p className="mt-2 text-soft">Choose the file you just saved and type its password. Deposits stay closed until this has worked.</p></div>
          <FileDrop label="Choose the saved file" accept=".json,application/json" onText={(t) => { const b = readBox(t); setFile(b); setProblem(b ? "" : "This is not a SRONE key file."); }} chosen={file ? "File read." : ""} />
          <div><label className="sv-lab" htmlFor="check-password">Password</label><input id="check-password" className="sv-input" type="password" autoComplete="current-password" value={check} onChange={(e) => setCheck(e.target.value)} /></div>
          <ErrorNote text={problem} />
          <button
            type="button"
            className="sv-go wide"
            disabled={!file || !check || busy}
            onClick={async () => {
              if (!file) return;
              if (file.data !== made.data || file.salt !== made.salt || file.iv !== made.iv) return setProblem("This is another key file, not the one you just saved.");
              setBusy(true);
              const seed = await openBox(file, check);
              setBusy(false);
              if (!seed) return setProblem("This password does not open the file.");
              setBox(file);
              await openKey(seed);
            }}
          >
            {busy ? "Opening…" : "Open it and finish"}
          </button>
        </>
      ) : null}
    </div>
  );
}

function Load() {
  const [, setBox] = useBox();
  const [file, setFile] = useState<Box | null>(null);
  return (
    <>
      <FileDrop label="Choose your key file" accept=".json,application/json" onText={(t) => setFile(readBox(t))} chosen={file ? "File read." : ""} note="Choose the .json file you saved." />
      <PasswordForm box={file} onOpen={() => file && setBox(file)} />
    </>
  );
}
function PasswordForm({ box, onOpen }: { box: Box | null; onOpen?: () => void }) {
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="sv-stack"
      data-testid="open-key"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!box) return;
        setBusy(true);
        setProblem("");
        const seed = await openBox(box, password);
        setBusy(false);
        if (!seed) return setProblem("This password does not open the file.");
        onOpen?.();
        await openKey(seed);
      }}
    >
      <div><label className="sv-lab" htmlFor="open-password">Password</label><input id="open-password" className="sv-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
      <ErrorNote text={problem} />
      <button type="submit" className="sv-go wide" disabled={!box || !password || busy}>{busy ? "Opening…" : "Open"}</button>
    </form>
  );
}
export const Unlock = ({ box }: { box: Box }) => (
  <div className="sv-card sv-stack"><div><h2>Welcome back</h2><p className="mt-2 text-soft">Your locked key is in this browser. It opens on this page and is never sent anywhere.</p></div><PasswordForm box={box} /></div>
);

function Forget({ box }: { box: Box }) {
  const [, setBox] = useBox();
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className="sv-btn-line justify-self-start" onClick={() => setSure(true)}>Remove the key from this browser</button>;
  return (
    <div className="sv-note warn">
      <p>After this only the file you saved reaches your balance. Is it at hand, and do you know its password?</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="sv-btn-line mini" onClick={() => download(fileName(box), box)}>Download it once more</button>
        <button type="button" className="sv-btn-line mini" data-testid="forget-go" onClick={() => { closeKey(); setBox(null); }}>Remove</button>
        <button type="button" className="sv-btn-line mini" onClick={() => setSure(false)}>Keep it</button>
      </div>
    </div>
  );
}

const NAMES = { deposit: "Deposit", buy: "Buy", sell: "Sale", withdraw: "Withdrawal", together: "Shared exit", combine: "Notes combined" } as const;
const nameOf = (asset: string) => (BigInt(asset) === 0n ? "ETH" : shortAddress(asset));

function Open() {
  const snap = useEngine();
  const [box] = useBox();
  const eth = snap.balances.find(([a]) => BigInt(a) === 0n)?.[1] ?? 0n;
  const tokens = snap.balances.filter(([a]) => BigInt(a) !== 0n);
  return (
    <div className="sv-two">
      <div className="sv-stack">
        <div className="sv-card ink" data-testid="balance">
          <span className="sv-lab">In the vault, only you can move it</span>
          <p className="sv-price !text-[56px]" data-testid="balance-eth">{showAmount(eth, 6)} <span className="text-[24px]">ETH</span></p>
          <p className="mt-2 text-[14px]" role="status">
            {!vaultLive() ? STATUS() : snap.sync === "ok" ? (snap.behind ? "The vault has new entries. Reading them…" : "Complete: compared with the contract.") : snap.sync === "reading" ? "Reading the vault's public list…" : snap.problem}
          </p>
          <ul className="mt-4">{tokens.map(([a, n]) => <li key={a} className="sv-kv"><span className="sv-hash">{shortAddress(a)}</span><span>{showAmount(n, 3)}</span></li>)}</ul>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link className="sv-go small" href="/terminal">Trade</Link>
            <Link className="sv-btn-line mini" href="/withdraw">Withdraw</Link>
            <button type="button" className="sv-btn-line mini" onClick={() => void sync()} disabled={!vaultLive()}>Refresh</button>
          </div>
        </div>
        <div className="sv-card" data-testid="history">
          <h2>Your history</h2>
          <p className="mt-1 text-[14px] text-soft">Worked out in this browser. The site does not know that these belong together.</p>
          <ul className="sv-list sv-scroll mt-3" tabIndex={0} aria-label="Your history">
            {snap.history.map((h, i) => (
              <li key={`${h.tx}${i}`}><span>{NAMES[h.what]}<small><TxLink hash={h.tx} /></small></span><span className="text-right">{h.what === "combine" ? "" : `${showAmount(h.amount, 4)} ${nameOf(h.asset)}`}{h.other !== undefined ? <small>{h.what === "buy" ? "for" : "gave"} {showAmount(h.other, 6)} ETH</small> : null}</span></li>
            ))}
            {!snap.history.length ? <li className="text-soft">Nothing yet.</li> : null}
          </ul>
        </div>
      </div>
      <div className="sv-stack">
        <Deposit />
        <HeldNotes />
        <Combine />
        <button type="button" className="sv-btn-line justify-self-start" onClick={closeKey}>Lock the key</button>
        {box ? <Forget box={box} /> : null}
      </div>
    </div>
  );
}

function Deposit() {
  const snap = useEngine();
  const [size, setSize] = useState<bigint>(RULES.sizes[1]);
  const [agreed, setAgreed] = useState(false);
  const { state, run, busy } = useTx();
  const live = vaultLive();
  const paused = snap.vault?.depositsPaused;
  return (
    <div className="sv-card pink sv-stack" data-testid="deposit">
      <div><h2>Deposit</h2><p className="mt-1">Three sizes, the same for everybody. Your wallet, the size and the time are public.</p></div>
      <div className="sv-sizes" role="radiogroup" aria-label="Size">
        {RULES.sizes.map((s) => <button key={String(s)} type="button" role="radio" aria-checked={size === s} className="sv-size !min-h-[112px]" onClick={() => setSize(s)}><b>{showAmount(s)}</b><span>ETH</span></button>)}
      </div>
      <p className="sv-note !bg-white/60" data-testid="hides"><b>Few users, weak hiding.</b> {HIDES}</p>
      <p className="sv-note warn !bg-white/60">{RISK}</p>
      {snap.sync === "ok" && snap.depositors < SMALL_CROWD ? <p className="sv-note !bg-white/60">{plural(snap.depositors, "wallet has", "wallets have")} ever deposited here. With so few, it is easy to guess who trades.</p> : null}
      <label className="sv-check"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>I understand that this money can be lost, and that this key is the only way to it.</span></label>
      {!live ? (
        <p className="sv-note !bg-white/60">There is no vault yet, so nothing can be deposited. After deployment only team wallets can deposit at first. Opening it to everybody is a later step.</p>
      ) : (
        <NeedWallet why="Connect the wallet that pays.">
          {paused ? <p className="sv-note !bg-white/60">The owner has paused deposits.</p> : null}
          {snap.vault && !snap.vault.publicDeposits ? <p className="sv-note !bg-white/60">For now the vault takes deposits from team wallets only.</p> : null}
          <button type="button" className="sv-go dark wide" disabled={!agreed || busy || paused || snap.sync !== "ok"} data-testid="deposit-go" onClick={async () => { if (await run(VAULT_ADDRESS, depositCall().data, size)) await sync(); }}>Deposit {showAmount(size)} ETH</button>
        </NeedWallet>
      )}
      <TxNote state={state} done="It is in the vault as your note." />
    </div>
  );
}

/** Two notes of one asset become one. Only needed when an amount is spread over more than two. */
function Combine() {
  const snap = useEngine();
  const relay = useRelay();
  const { address, onChain, sendTransaction } = useWallet();
  const job = useJob<Result>();
  const many = snap.balances.map(([a]) => ({ a, notes: notesOf(a) })).filter((x) => x.notes.length > 2);
  if (!many.length) return null;
  return (
    <div className="sv-card sv-stack" data-testid="combine">
      <div><h2>Many small notes</h2><p className="mt-1 text-soft">One transaction can use two notes. Here two become one; the chain shows only that somebody did this.</p></div>
      {many.map(({ a, notes }) => {
        const isEth = BigInt(a) === 0n;
        const viaRelay = isEth && relay.data?.on && relay.data.fees && relay.data.address;
        const fee = viaRelay ? BigInt(relay.data!.fees!.withdraw) : 0n;
        const go = () => {
          // The smallest two that can pay the fee, so that large notes stay as they are.
          const small = [...notes].reverse();
          const two = [small[0], small.slice(1).find((n) => small[0].amount + n.amount > fee) ?? small[small.length - 1]];
          const to = (viaRelay ? relay.data!.address! : address) as Hex;
          const order: Order = { kind: "withdraw", payment: { asset: a, amount: fee, to, fee, feeTo: viaRelay ? relay.data!.address! : ETH, deadline: deadlineFrom() } };
          const via: Via = viaRelay ? { kind: "relayer" } : { kind: "wallet", from: address as Hex, send: sendTransaction };
          void job.run((s) => perform(order, via, s, two));
        };
        return (
          <div key={a} className="sv-kv items-center">
            <span>{nameOf(a)}: {notes.length} notes</span>
            <button type="button" className="sv-btn-line mini" disabled={job.busy || (!viaRelay && (!address || !onChain))} onClick={go}>{viaRelay ? `Combine two for ${showAmount(fee)} ETH` : address ? "Combine two with my wallet" : "Connect a wallet first"}</button>
          </div>
        );
      })}
      <StageNote stage={job.stage} /><ErrorNote text={job.error} />
      {job.result ? <p className="sv-note good" role="status">Combined. <TxLink hash={job.result.hash} /></p> : null}
    </div>
  );
}
