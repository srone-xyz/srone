import Link from "next/link";
import { PageHead } from "@/components/site/PageHead";
import { BRAND } from "@/config/brand";
import { POWERS, RULES } from "@/config/contracts";
import { showAmount } from "@/lib/amount";
import { HIDES, LIMITS_TRUTH, NO_FEE, PRIVACY_LIMITS, RISK, STATUS } from "@/lib/copy";
import { pageMeta } from "@/lib/seo";

const LEDE = "How the vault works, what it hides, what it does not, and every way to lose money in it.";
export const metadata = pageMeta({ path: "/guide", title: `Guide | ${BRAND.name}`, description: LEDE });
const TOC = [["idea", "The idea"], ["today", "What works today"], ["key", "Your key"], ["enter", "Paying in"], ["trade", "Trading"], ["exit", "Getting out"], ["limits", "Limits"], ["privacy", "What stays visible"], ["powers", "Who can do what"], ["loss", "Ways to lose money"], ["costs", "Costs"], ["proofs", "The proofs"], ["gone", "If this site is gone"]] as const;

export default function Page() {
  return (
    <div className="sv-page">
      <PageHead lines={["Guide"]} lede={LEDE} />
      <div className="sv-guide">
        <div className="sv-read min-w-0">
          <section id="idea" className="!pt-0"><h2>The idea</h2>
            <p>On Robinhood Chain anybody can look up a wallet and see each trade, each balance and each partner. {BRAND.name} puts one shared contract, SroneVault, in between. You pay ETH in and get a private note. The vault buys and sells Pons tokens for whoever proves that a note covers the order.</p>
            <p>Everybody still sees the trade. The proof just does not say whose note paid.</p>
            <p>{HIDES}</p>
          </section>
          <section id="today"><h2>What works today</h2>
            <p>{STATUS()}</p>
            <ul><li>The <Link className="sv-link" href="/exposure">exposure check</Link> reads any wallet and needs none of yours.</li><li>The <Link className="sv-link" href="/terminal">terminal</Link> shows real tokens, prices and trades, read from the chain. &ldquo;Paper&rdquo; trades with play money at real prices.</li><li>The vault mode of the terminal, deposits and withdrawals use the contract, once it is deployed.</li></ul>
          </section>
          <section id="key"><h2>Your key</h2>
            <p>Your browser creates a random key and locks it with your password into a small file. The page then asks for that file and the password again. Deposits stay closed until the file has opened once.</p>
            <p>There is no account on a server and no reset. The file together with its password finds all your notes on the chain again, on any computer. Whoever has both can spend them.</p>
          </section>
          <section id="enter"><h2>Paying in</h2>
            <p>A deposit is exactly {RULES.sizes.map((s) => showAmount(s)).join(", ").replace(/, ([^,]*)$/, " or $1")} ETH, sent from any wallet. The chain records that wallet, the size and the time. The more people use the same size, the less a size says.</p>
            <p>At first only team wallets can deposit. The owner can open deposits to everybody, once and for good.</p>
          </section>
          <section id="trade"><h2>Trading</h2>
            <p>The vault trades tokens that Pons launched against ETH and that trade in their Uniswap v4 pool. Tokens still on their bonding curve, priced in something else, or launched elsewhere are refused by the contract.</p>
            <p>The proof from your browser contains every detail of the order: token, amounts, lowest acceptable result, fee and time limit. The relayer pays the gas and sends it. If it changed anything, the vault would refuse. What the pool really pays out is measured by the contract and becomes your new note.</p>
          </section>
          <section id="exit"><h2>Getting out</h2>
            <p><b>Alone:</b> any amount within the hourly limit, to any wallet. The relayer can send it, or any wallet with a little ETH for gas. The owner cannot pause this.</p>
            <p><b>With others:</b> three to seven withdrawals of one size leave in one transaction when the hourly round closes. With fewer than three the round is dropped and your note is untouched.</p>
            <p>Tokens can leave as they are, sent by your own wallet. That also works when Pons or a pool is broken.</p>
          </section>
          <section id="limits"><h2>Limits</h2>
            <ul>
              <li>Deposits stop when the vault holds {showAmount(RULES.maxEth)} ETH. Trading gains can carry it above that. The value of tokens held for users is not counted.</li>
              <li>At most {showAmount(RULES.hourlyEth)} ETH per hour can be withdrawn, or 25% of the vault if that is more. Deposits give room back. In the worst case you wait some hours; a large withdrawal can be split.</li>
              <li>Buys have an hourly limit of the same height. Tokens taken out as they are have none.</li>
              <li>A relayer can take at most {showAmount(RULES.maxFee)} ETH per action.</li>
            </ul>
            <p>These numbers are fixed in the contract.</p>
            <p className="sv-note warn !mt-5">{LIMITS_TRUTH}</p>
          </section>
          <section id="privacy"><h2>What stays visible</h2>{PRIVACY_LIMITS.map((p) => <div key={p.title}><h3>{p.title}</h3><p>{p.body}</p></div>)}
            <h3>What makes the link easy to see</h3>
            <p>In our test with simulated users, most withdrawals could be linked to the right deposit. The <Link className="sv-link" href="/evidence#linking">numbers</Link> are on the evidence page.</p>
            <p>Withdrawing to the wallet that paid in, leaving minutes later, or selling exactly what you bought all show it. Avoiding that helps a little against curious strangers. It does not hide you from somebody who investigates.</p>
          </section>
          <section id="powers"><h2>Who can do what</h2><ul className="!list-none !pl-0">{POWERS.map((p) => <li key={p.who} className="border-t border-line py-3"><b>{p.who}.</b> {p.can}</li>)}</ul></section>
          <section id="loss"><h2>Ways to lose money</h2>
            <ul>
              <li>A mistake in the contract, the circuit or the proof system lets somebody take what is in the vault. Nobody outside has reviewed any of it.</li>
              <li>You lose the key file or its password.</li>
              <li>Somebody gets both, or your computer is under somebody else&apos;s control.</li>
              <li>This website is replaced by a false one, or somebody breaks into its server. Compare the address in the browser, and the contract address on the <Link className="sv-link" href="/evidence">evidence page</Link>.</li>
              <li>The token you bought falls, cannot be sold, or takes balances away from its holders. That happens to its holders only; the ETH of others is counted apart.</li>
              <li>You send ETH or tokens to the vault&apos;s address without the deposit button. Nobody can give them back.</li>
              <li>You enter a wrong receiver.</li>
            </ul>
            <p><b>What others can do to annoy you:</b> somebody with much ETH in the vault can use up an hour&apos;s withdrawals by leaving. Somebody who pushes the price of a token up from outside, sells it through the vault and withdraws can do that hour after hour, for the cost of those trades. ETH can then wait; tokens still leave without a limit. Others can also keep the vault full so that nobody can deposit. None of this takes money from anybody.</p>
          </section>
          <section id="costs"><h2>Costs</h2><p>{NO_FEE} The page shows both before you confirm. Checking a proof on the chain takes about three million gas, so a very small trade can cost a noticeable share of itself.</p></section>
          <section id="proofs"><h2>The proofs</h2>
            <p>The circuit is written in Noir and proven with UltraHonk (Barretenberg). It says: these notes are in the vault, they are mine, they were not spent under these markers, and no money appears from nothing. It uses the curve BN254 and a public setup file from an earlier ceremony, so it does not resist a large quantum computer.</p>
            <p>Everything the prover needs comes from this site. Your browser compares the circuit, its key, the setup file and the program of the prover with fixed checksums before it uses them. The checksums come from this site too, so they catch a damaged or swapped file, not a false website.</p>
          </section>
          <section id="gone"><h2>If this site is gone</h2>
            <p>The contract keeps working without it. The code contains a script, <span className="sv-hash">scripts/recover.mts</span>, that needs only your key file, its password and an RPC of the chain. It finds your notes and makes a withdrawal that any wallet can send. {BRAND.github ? "" : "The code is not public yet; until it is, this way out depends on us."}</p>
            <p className="sv-note warn !mt-5">{RISK}</p>
          </section>
        </div>
        <aside><nav aria-label="On this page">{TOC.map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}</nav></aside>
      </div>
    </div>
  );
}
