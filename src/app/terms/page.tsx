import { PageHead } from "@/components/site/PageHead";
import { BRAND } from "@/config/brand";
import { NO_FEE, RISK } from "@/lib/copy";
import { pageMeta } from "@/lib/seo";

const LEDE = "Short terms in plain words. Last changed on 26 December 2026.";
export const metadata = pageMeta({ path: "/terms", title: `Terms | ${BRAND.name}`, description: LEDE });
const T: [string, string][] = [
  ["What this is", `${BRAND.name} is a website and a set of smart contracts for Robinhood Chain. We do not hold your money or your key, we cannot reverse a transaction, and we give no advice on what to buy.`],
  ["Risk", RISK],
  ["Tokens", "The tokens in the terminal are made by strangers on Pons. A listing here is a reading of the chain, not an opinion. Names and symbols can imitate others. Many tokens lose all their value."],
  ["Your part", "Keep your key file and password. Check addresses before you confirm. You answer for your taxes; your history on the account page can help with that."],
  ["Not a way around the law", "The vault is not a tool for avoiding sanctions, tax or the law, and deposits, trades and withdrawals are public. Do not use it if you or the money are under sanctions, or to hide money from a crime, a court or a tax office. Use it only where that is allowed for you."],
  ["Our part", `We may change or stop the website and the relayer at any time. The contract cannot be changed by us and withdrawals do not need our approval.${BRAND.github ? "" : " The script for leaving without this site becomes public with the code."} ${NO_FEE}`],
  ["No warranty", "Everything comes as it is. As far as the law allows, we are not liable for losses from using it."],
  ["Names", "Robinhood, Uniswap, Pons and wallet names belong to their owners. None of them made, checked or endorsed this site."],
];
export default function Page() {
  return <div className="sv-page"><PageHead lines={["Terms"]} lede={LEDE} /><div className="sv-read max-w-[760px]">{T.map(([h, p]) => <section key={h}><h2>{h}</h2><p>{p}</p></section>)}</div></div>;
}
