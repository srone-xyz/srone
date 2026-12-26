import { CopyButton } from "@/components/site/CopyButton";
import { PageHead } from "@/components/site/PageHead";
import { BRAND, LAUNCHPAD, LOCK, TOKEN, explorerAddress, explorerToken } from "@/config/brand";
import { TOKEN_FEATURES } from "@/lib/copy";
import { pageMeta } from "@/lib/seo";

const LEDE = `${BRAND.symbol}, the ${BRAND.name} token. The vault works without it.`;
export const metadata = pageMeta({ path: "/token", title: `Token | ${BRAND.name}`, description: LEDE });
export default function Page() {
  return (
    <div className="sv-page">
      <PageHead lines={[BRAND.symbol]} lede={LEDE} />
      <div className="sv-two">
        <section className="sv-card ink sv-stack"><h2>Contract address</h2>
          {TOKEN.isLive ? (
            <><p className="sv-hash !text-[15px]" data-testid="ca">{BRAND.ca}</p><div className="flex flex-wrap gap-2"><CopyButton text={BRAND.ca} label="Copy address" words /><a className="sv-btn-line mini" href={LAUNCHPAD.tokenUrl(BRAND.ca)} target="_blank" rel="noreferrer">View on {LAUNCHPAD.name}</a><a className="sv-btn-line mini" href={explorerToken(BRAND.ca)} target="_blank" rel="noreferrer">Explorer</a></div></>
          ) : <><p className="sv-price" data-testid="ca">TBA</p><p>The token has not launched. Any address offered as {BRAND.symbol} today is false. The real one will stand here.</p></>}
        </section>
        <section className="sv-card sv-stack"><h2>What never depends on it</h2><p>Deposits, trades and withdrawals work the same for everybody, with or without {BRAND.symbol}. There is no discount to sell, because {BRAND.name} takes no fee.</p></section>
        {LOCK.live ? (
          <section className="sv-card sv-stack md:col-span-2" id="lock" data-testid="token-lock"><h2>Token lock</h2>
            <p>{LOCK.amount} {BRAND.symbol}, {LOCK.share} of the supply, went into a HoodLock contract and cannot leave it before {LOCK.until}. The rest of the supply is not part of this lock.</p>
            <div className="flex flex-wrap gap-2"><a className="sv-btn-line mini" href={LOCK.proof} target="_blank" rel="noreferrer">Proof of lock {LOCK.id}</a><a className="sv-btn-line mini" href={explorerAddress(LOCK.locker)} target="_blank" rel="noreferrer">Locker contract</a></div>
            <p className="text-[14px] text-soft">HoodLock is a separate service. Its page says that the date can be moved later, never earlier. A lock says nothing about the price, and it has nothing to do with the vault.</p>
          </section>
        ) : null}
        <section className="sv-card pink sv-stack md:col-span-2"><div className="flex flex-wrap items-center justify-between gap-2"><h2>Token features</h2><span className="sv-tag dark">Concept</span></div>
          <p>Ideas for extras around the vault. None of them exists yet, and holding the token gives no claim to them.</p>
          <ul className="grid gap-2 md:grid-cols-3">{TOKEN_FEATURES.map((f) => <li key={f} className="rounded-[20px] bg-white/60 p-4 font-semibold">{f}</li>)}</ul></section>
      </div>
    </div>
  );
}
