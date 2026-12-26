import { PageHead } from "@/components/site/PageHead";
import { BRAND } from "@/config/brand";
import { depositsOpen, vaultLive } from "@/config/contracts";
import { pageMeta } from "@/lib/seo";

const LEDE = "Built first, planned second. Nothing planned has a date.";
export const metadata = pageMeta({ path: "/roadmap", title: `Roadmap | ${BRAND.name}`, description: LEDE });
const STAGES = [
  { n: "1", tag: "Built", cls: "ink", title: "The first vault", items: ["Exposure check for any wallet", "Terminal with live Pons tokens and paper trading", `Vault with fixed sizes, trades and withdrawals${depositsOpen() ? "" : vaultLive() ? ": deployed, team deposits only" : ": written and tested, not deployed"}`, "Relayer that is repaid from the trade", "Shared exits of three or more, and leaving alone without the relayer", "Key file that has to open once before the first deposit"] },
  { n: "2", tag: "Planned", cls: "pink", title: "Easier to use", items: ["Sign in with a passkey", "Agent pocket: a small note that a program may only buy and sell with, never withdraw", "Tokens that are still on their bonding curve"] },
  { n: "3", tag: "Planned", cls: "", title: "A larger vault", items: ["A new contract with higher limits, only after an outside review", "The first vault stays as it is. Nobody is moved; everybody withdraws when they want."] },
];
export default function Page() {
  return (
    <div className="sv-page">
      <PageHead lines={["Built,", "then planned."]} lede={LEDE} />
      <ol className="sv-stack">{STAGES.map((s) => (
        <li key={s.n} className={`sv-card ${s.cls} grid gap-6 md:grid-cols-[1fr_170px]`} data-reveal>
          <div><h2>{s.title}</h2><ul className="mt-4 grid list-disc gap-2 pl-5 text-[16.5px]">{s.items.map((i) => <li key={i}>{i}</li>)}</ul></div>
          <div className="flex items-start justify-between gap-3 md:flex-col md:items-end"><span className={`sv-tag ${s.cls === "pink" ? "dark" : ""}`}>{s.tag}</span><span className="font-display text-[96px] font-semibold leading-[.8] tracking-[-.06em]" aria-hidden="true">{s.n}</span></div>
        </li>
      ))}</ol>
    </div>
  );
}
