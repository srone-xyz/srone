"use client";

import { TxLink } from "@/components/app/parts";
import { useEngine, useNow } from "@/components/app/hooks";
import { shortAddress } from "@/config/brand";
import { showAmount } from "@/lib/amount";
import { releaseHeld } from "@/lib/engine";
import { clockUtc } from "@/lib/format";

const WHAT = { buy: "A buy with", sell: "A sale of", withdraw: "A withdrawal of", combine: "Combining two notes for" } as const;

/** Transactions without an answer. Both outcomes stay on the page until the chain shows which one is true. */
export function HeldNotes() {
  const { held } = useEngine();
  const now = useNow(5000) / 1000;
  if (!held.length) return null;
  return (
    <div className="sv-note warn" role="status" data-testid="held">
      {held.map((h) => (
        <p key={h.nullifiers[0]} className="mb-1">
          {WHAT[h.what]} {showAmount(h.amount, 6)} {BigInt(h.asset) === 0n ? "ETH" : shortAddress(h.asset)} is not confirmed{h.hash ? <> (<TxLink hash={h.hash} />)</> : null}. {now > h.until ? "Its time is over. The page reads the vault once more." : `Until ${clockUtc(h.until)} UTC it may still count.`}
        </p>
      ))}
      <p>Your old note is kept aside until then. If the transaction counted, the new balance appears here by itself. If not, the old note is free again.</p>
      <button type="button" className="sv-btn-line mini mt-2" onClick={releaseHeld}>I am sure it was not sent</button>
    </div>
  );
}
