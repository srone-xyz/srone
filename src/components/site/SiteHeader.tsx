"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Mark } from "@/components/site/Mark";
import { NavWallet } from "@/components/wallet/WalletButton";
import { useWallet } from "@/components/wallet/WalletProvider";
import { BRAND } from "@/config/brand";
import { CTA, NAV } from "@/config/nav";

export function SiteHeader() {
  const path = usePathname();
  const { address } = useWallet();
  const inApp = ["/account", "/withdraw", "/terminal"].includes(path);
  return (
    <header className="sv-top">
      <Link className="sv-brand" href="/" aria-label={`${BRAND.name} home`}><Mark size={27} /><b className={address ? "max-[460px]:hidden" : ""}>{BRAND.name}</b></Link>
      <nav className="sv-nav" aria-label="Main">
        {NAV.map((n) => <Link key={n.href} href={n.href} className={address || inApp ? "hide-s" : ""} aria-current={path === n.href ? "page" : undefined}>{n.label}</Link>)}
        {address || inApp ? <NavWallet /> : <Link className="sv-go small" href={CTA.href}>{CTA.label}</Link>}
      </nav>
    </header>
  );
}
