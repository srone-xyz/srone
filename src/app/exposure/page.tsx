import { AppBar } from "@/components/app/AppBar";
import { ExposureTool } from "@/components/app/ExposureCheck";
import { PageHead } from "@/components/site/PageHead";
import { BRAND } from "@/config/brand";
import { STEPS } from "@/lib/server/exposure";
import { pageMeta } from "@/lib/seo";

const LEDE = "Enter any wallet and read what Robinhood Chain tells everybody about its last day. Every trade and every movement of its own links to its transaction.";
export const metadata = pageMeta({ path: "/exposure", title: `Exposure check | ${BRAND.name}`, description: LEDE });

export default function Page() {
  return (
    <div className="sv-page">
      <AppBar />
      <div className="h-8" />
      <PageHead lines={["What everybody", "already knows."]} lede={LEDE} />
      <ExposureTool />
      <p className="sv-note mt-8">The address goes to this server so that it can ask the chain. It is not stored and not written to a log. The operator of the chain&apos;s RPC sees the address too, but not who asked. The check reads about the last day in {STEPS} parts, only token movements and what the wallet holds now. Times are about right: the chain gives them to the second, and where they are missing they are worked out. It names nobody, and older activity is not covered.</p>
    </div>
  );
}
