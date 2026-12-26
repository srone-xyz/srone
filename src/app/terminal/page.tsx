import { AppBar } from "@/components/app/AppBar";
import { TerminalBoard } from "@/components/app/TerminalBoard";
import { BRAND } from "@/config/brand";
import { HIDES, RISK, STATUS } from "@/lib/copy";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({ path: "/terminal", title: `Terminal | ${BRAND.name}`, description: "Pons tokens on Robinhood Chain with prices and trades read from the chain. Trade on paper, or from the shared vault once it is deployed." });

export default function Page() {
  return (
    <div className="sv-page !max-w-[1440px] !px-4">
      <AppBar />
      <h1 className="sr-only">Terminal</h1>
      <TerminalBoard />
      <div className="mt-4 grid gap-3 md:grid-cols-2"><p className="sv-note md:col-span-2" data-testid="hides"><b>About the vault: few users, weak hiding.</b> {HIDES}</p><p className="sv-note">{STATUS()}</p><p className="sv-note warn">{RISK}</p></div>
    </div>
  );
}
