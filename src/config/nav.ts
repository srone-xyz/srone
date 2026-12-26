export const NAV = [{ href: "/#steps", label: "Steps" }, { href: "/guide", label: "Guide" }] as const;
export const CTA = { href: "/terminal", label: "Open terminal" } as const;
export const FOOT = [
  { href: "/exposure", label: "Exposure check" },
  { href: "/account", label: "Account" },
  { href: "/withdraw", label: "Withdraw" },
  { href: "/guide", label: "Guide" },
  { href: "/evidence", label: "Evidence" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/token", label: "Token" },
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
] as const;
export const APP = [["/terminal", "Terminal"], ["/account", "Account"], ["/withdraw", "Withdraw"], ["/exposure", "Exposure"]] as const;
/** Every public page, for the sitemap. */
export const PAGES = ["/", "/terminal", "/exposure", "/account", "/withdraw", "/guide", "/evidence", "/roadmap", "/token", "/terms", "/privacy"] as const;
