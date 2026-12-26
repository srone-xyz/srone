import { AppBar } from "@/components/app/AppBar";
import { AccountPanel } from "@/components/app/AccountPanel";
import { PageHead } from "@/components/site/PageHead";
import { BRAND } from "@/config/brand";
import { RISK } from "@/lib/copy";
import { pageMeta } from "@/lib/seo";

const LEDE = "A key made in this browser is your whole account. No email, no name. Keep its file, because nobody can bring it back.";
export const metadata = pageMeta({ path: "/account", title: `Account | ${BRAND.name}`, description: LEDE });

export default function Page() {
  return (
    <div className="sv-page">
      <AppBar />
      <div className="h-8" />
      <PageHead lines={["One key,", "kept by you."]} lede={LEDE} />
      <AccountPanel />
      <p className="sv-note warn mx-auto mt-6 max-w-[760px]">{RISK}</p>
    </div>
  );
}
