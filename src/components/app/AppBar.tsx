"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEngine, useReady } from "@/components/app/hooks";
import { APP } from "@/config/nav";
import { showAmount } from "@/lib/amount";
import { SHORT_STATE } from "@/lib/copy";

export function AppBar() {
  const path = usePathname();
  const snap = useEngine();
  const ready = useReady();
  const eth = snap.balances.find(([a]) => BigInt(a) === 0n)?.[1] ?? 0n;
  return (
    <nav className="sv-appbar" aria-label="App">
      {APP.map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</Link>)}
      <span className="item !bg-transparent text-[14px] text-soft sm:ml-auto">{ready && snap.open ? `${showAmount(eth)} ETH in the vault` : SHORT_STATE()}</span>
    </nav>
  );
}
