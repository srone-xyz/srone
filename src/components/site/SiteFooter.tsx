import Link from "next/link";
import { GlassWord } from "@/components/site/GlassWord";
import { BRAND, LOCK, hasGithub } from "@/config/brand";
import { CTA, FOOT } from "@/config/nav";

export function SiteFooter() {
  return (
    <footer className="sv-end">
      <div className="sv-end-glass">
        <GlassWord />
        <div className="sv-end-top">
          <h2 className="sv-h2 sv-lines" data-reveal><span><i>Trade more.</i></span><span><i>Reveal less.</i></span></h2>
          <Link className="sv-go" href={CTA.href}>{CTA.label}</Link>
        </div>
      </div>
      <div className="sv-end-links">
        <nav aria-label="All pages">
          {FOOT.map((f) => <Link key={f.href} href={f.href}>{f.label}</Link>)}
          {BRAND.hasX ? <a href={BRAND.x} target="_blank" rel="noreferrer">X</a> : null}
          {hasGithub ? <a href={BRAND.github} target="_blank" rel="noreferrer">GitHub</a> : null}
          {LOCK.live ? <a href={LOCK.proof} target="_blank" rel="noreferrer" data-testid="footer-lock">Token lock proof</a> : null}
        </nav>
        <p>Experimental software on Robinhood Chain. Not made or endorsed by Robinhood.</p>
      </div>
    </footer>
  );
}
