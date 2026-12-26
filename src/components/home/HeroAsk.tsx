"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { isAddress } from "@/config/brand";
import { handOver } from "@/lib/deals";

/** The check starts in the first screen and opens on its own page. Without an address that page offers examples. */
export function HeroAsk() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="sv-ask !mt-5 !gap-2">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const a = text.trim();
          if (a && !isAddress(a)) return setError("Enter a full address: 0x and 40 characters.");
          handOver(a);
          router.push("/exposure");
        }}
      >
        <label className="sr-only" htmlFor="hero-address">Wallet address on Robinhood Chain</label>
        <input id="hero-address" value={text} onChange={(e) => { setText(e.target.value); setError(""); }} placeholder="Any wallet address, 0x…" autoComplete="off" spellCheck={false} aria-invalid={Boolean(error)} aria-describedby={error ? "hero-address-error" : undefined} />
        <button type="submit" className="sv-go">Check exposure</button>
      </form>
      {error ? <p id="hero-address-error" className="px-3 text-[14px] text-pink" role="alert">{error}</p> : null}
    </div>
  );
}
