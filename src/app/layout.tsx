import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";
import { JsonLd } from "@/components/site/JsonLd";
import { Motion } from "@/components/site/Motion";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteHeader } from "@/components/site/SiteHeader";
import { WalletModalProvider } from "@/components/wallet/WalletButton";
import { WalletProvider } from "@/components/wallet/WalletProvider";
import { BRAND, DOMAIN_LIVE } from "@/config/brand";
import { MOTION_BOOT } from "@/lib/motionBoot";
import { HOME_DESCRIPTION, HOME_TITLE, ICON_V, siteLd } from "@/lib/seo";

// Self-hosted, SIL Open Font License (src/fonts/OFL-*.txt).
const display = localFont({ src: "../fonts/funnel-display-latin-wght.woff2", weight: "300 800", variable: "--font-funnel", display: "swap" });
const text = localFont({ src: "../fonts/geist-latin-wght.woff2", weight: "100 900", variable: "--font-geist", display: "swap" });
const mono = localFont({ src: "../fonts/geist-mono-latin-wght.woff2", weight: "100 900", variable: "--font-geist-mono", display: "swap", preload: false });

export const metadata: Metadata = {
  metadataBase: new URL(BRAND.url),
  title: { default: HOME_TITLE, template: `%s | ${BRAND.name}` },
  description: HOME_DESCRIPTION,
  applicationName: BRAND.name,
  icons: { icon: [{ url: `/favicon.ico${ICON_V}`, sizes: "48x48" }, { url: `/icon.png${ICON_V}`, type: "image/png", sizes: "192x192" }], apple: `/apple-icon.png${ICON_V}` },
  ...(DOMAIN_LIVE ? {} : { robots: { index: false, follow: true } }),
};
export const viewport: Viewport = { themeColor: "#1a0f14", colorScheme: "light" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading it also makes every page render per request: a stored page would carry an old number.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${display.variable} ${text.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: MOTION_BOOT }} />
      </head>
      <body>
        <a className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-full focus:bg-pink focus:px-4 focus:py-2" href="#main">Skip to the page</a>
        <JsonLd data={siteLd} />
        <WalletProvider>
          <WalletModalProvider>
            <Motion />
            <SiteHeader />
            <main id="main">{children}</main>
            <SiteFooter />
          </WalletModalProvider>
        </WalletProvider>
      </body>
    </html>
  );
}
