import Link from "next/link";
import { TerminalBoard } from "@/components/app/TerminalBoard";
import { EnterVisual, ExitBoard, ExposureHome, TwoSides } from "@/components/home/Home";
import { HeroAsk } from "@/components/home/HeroAsk";
import { CopyButton } from "@/components/site/CopyButton";
import { MarkLight } from "@/components/site/Mark";
import { BRAND, LAUNCHPAD, LOCK, TOKEN } from "@/config/brand";
import { CTA } from "@/config/nav";
import { HIDES, NO_FEE, RISK, SHORT_STATE } from "@/lib/copy";
import { HOME_DESCRIPTION, HOME_TITLE, pageMeta } from "@/lib/seo";

export const metadata = pageMeta({ path: "/", title: HOME_TITLE, description: HOME_DESCRIPTION });

const SWITCHES = [
  { on: false, title: "Move your money", state: "Not in the contract" },
  { on: false, title: "Stop a withdrawal", state: "Not in the contract" },
  { on: true, title: "Pause trades", state: "Possible" },
  { on: true, title: "Pause deposits", state: "Possible" },
];
const FAQ = [
  { q: "Does it hide me?", a: HIDES },
  { q: "Can I lose money here?", a: `Yes. ${RISK} The limit of 5 ETH for the whole vault is there because of that. Tokens can also fall to nothing, here as anywhere.` },
  { q: "What does a trade cost?", a: NO_FEE },
  { q: "What if the key file is gone?", a: "Then the balance is gone too. Nobody holds a copy and nobody can reset the password. That is why you prove once that your saved file opens before the first deposit." },
];

export default function Page() {
  return (
    <>
      <div className="sv-veil" aria-hidden="true"><MarkLight size={120} /></div>
      <section className="sv-hero">
        <div className="sv-stage" data-pointer>
          <div className="sv-disc" aria-hidden="true"><MarkLight size={640} /></div>
          <div className="sv-hero-copy">
            <h1 className="sv-lines" data-reveal><span><i>See the trade.</i></span><span><i>Not the trader.</i></span></h1>
            <p className="line">Pons tokens on Robinhood Chain, traded from one shared vault.</p>
            <HeroAsk />
            <div className="sv-hero-row !mt-4">
              <Link className="sv-btn-line text-pink" href={CTA.href}>{CTA.label}</Link>
              <span className="text-[15px] font-semibold">{SHORT_STATE()}</span>
            </div>
            <div className="sv-hero-row !mt-4 !gap-x-3.5 !gap-y-2 text-[14px]">
              <b className="font-display text-[20px]">{BRAND.symbol}</b>
              <span className="sv-pill"><span className="sv-hash !text-[12px]">{TOKEN.isLive ? BRAND.ca : "Contract address: to be announced"}</span>{TOKEN.isLive ? <CopyButton text={BRAND.ca} label="Copy" /> : null}</span>
              {TOKEN.isLive ? <a className="sv-link font-semibold" href={LAUNCHPAD.tokenUrl(BRAND.ca)} target="_blank" rel="noreferrer">View on {LAUNCHPAD.name}</a> : null}
              {LOCK.live ? <Link className="sv-link font-semibold" href="/token#lock">Lock</Link> : null}
            </div>
          </div>
          <div className="sv-win"><TerminalBoard compact /></div>
        </div>
      </section>

      <div className="sv-sheet">
        <section className="sv-moves" id="steps">
          <h2 className="sv-h2 sv-lines" data-reveal><span><i>Three steps, all public.</i></span><span><i>The link between them is not.</i></span></h2>
          <article className="sv-mv" data-pointer>
            <div><EnterVisual /></div>
            <div className="txt"><p className="say">Same three sizes<br />for everybody.</p><p className="more">A deposit becomes a note that only your key can spend. Equal sizes make the amount say less about you.</p><strong className="word">Enter</strong></div>
          </article>
          <article className="sv-mv" data-pointer>
            <div className="pt-4"><TwoSides /></div>
            <div className="txt"><p className="say">The vault trades.<br />Your wallet is not named.</p><p className="more">Your browser proves that a note covers the order, without saying which one. A relayer passes it on.</p><strong className="word">Trade</strong></div>
          </article>
          <article className="sv-mv" data-pointer>
            <div><ExitBoard /></div>
            <div className="txt"><p className="say">Equal amounts,<br />one transaction.</p><p className="more">Three or more leave side by side. Leaving alone works too, within the hourly limit, and without the relayer.</p><strong className="word">Exit</strong></div>
          </article>
        </section>

        <ExposureHome />

        <p className="sv-crowd" data-testid="hides"><b>Few users, weak hiding.</b> {HIDES}</p>

        <section className="sv-powers">
          <h2 className="sv-h2 sv-lines" data-reveal><span><i>What the owner</i></span><span><i>can switch.</i></span><span><i>And what not.</i></span></h2>
          <ul className="sv-switches" data-stagger>{SWITCHES.map((s) => <li key={s.title} className={s.on ? "on" : "off"}><h3>{s.title}</h3><span className="sv-tog" aria-hidden="true" /><small>{s.state}</small></li>)}</ul>
          <p className="mt-6 text-right"><Link className="sv-link font-semibold" href="/guide#powers">Everybody who has any power here</Link></p>
        </section>

        <section className="sv-faq">
          <div>
            {FAQ.map((f) => <details key={f.q} className="sv-q" name="faq"><summary>{f.q}</summary><p>{f.a}</p></details>)}
            <p className="pt-5"><Link className="sv-link font-semibold" href="/guide">Read the full guide</Link></p>
          </div>
          <h2 className="sv-h2 sv-lines" data-reveal><span><i>Short</i></span><span><i>answers,</i></span><span><i>no varnish.</i></span></h2>
        </section>
      </div>
    </>
  );
}
