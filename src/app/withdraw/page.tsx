import { AppBar } from "@/components/app/AppBar";
import { WithdrawPanel } from "@/components/app/WithdrawPanel";
import { PageHead } from "@/components/site/PageHead";
import { BRAND } from "@/config/brand";
import { vaultLive } from "@/config/contracts";
import { CROWD, LIMITS_TRUTH, RISK } from "@/lib/copy";
import { pageMeta } from "@/lib/seo";

const LEDE = `${vaultLive() ? "Take" : "Once there is a vault: take"} out ETH or tokens to any wallet. The receiving wallet, the amount and the time are public.`;
export const metadata = pageMeta({ path: "/withdraw", title: `Withdraw | ${BRAND.name}`, description: LEDE });

export default function Page() {
  return (
    <div className="sv-page">
      <AppBar />
      <div className="h-8" />
      <PageHead lines={["Leave when", "you want."]} lede={LEDE} />
      <WithdrawPanel />
      <div className="mx-auto mt-6 grid max-w-[760px] gap-3"><p className="sv-note">{CROWD}</p><p className="sv-note">{LIMITS_TRUTH}</p><p className="sv-note warn">{RISK}</p></div>
    </div>
  );
}
