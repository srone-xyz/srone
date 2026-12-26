import { PageHead } from "@/components/site/PageHead";
import { BRAND } from "@/config/brand";
import { CROWD } from "@/lib/copy";
import { pageMeta } from "@/lib/seo";

const LEDE = "What this website learns about you, and what the chain learns. Last changed on 26 December 2026.";
export const metadata = pageMeta({ path: "/privacy", title: `Privacy | ${BRAND.name}`, description: LEDE });
const T: [string, string][] = [
  ["No trackers", "No analytics, no advertising, no cookies of ours, no sign-up."],
  ["IP addresses", "Our server and the network in front of it see the IP address of every request, as with any website. To stop abuse we keep a scrambled form of it for some minutes, and until two hours after the end of the day (UTC) once you send something through the relayer, to count transactions that fail there. While you wait for a shared exit, the server also keeps the address itself in memory until the round is over. Our own code writes no request log; the company that hosts the server may keep one."],
  ["Exposure check", "The wallet address you enter goes to our server, which asks the chain about it and answers you. It is not stored. The operator of the chain's RPC sees the address too, but not who asked. The example wallets are taken from public trades of the last minutes. The picture to share is drawn in your browser and hides the address unless you choose to show it. If you write a post from there, X receives the text you see."],
  ["Relayer", "It receives finished transactions: token, amounts, receiver, proof. They become public on the chain a moment later. It could connect them with your IP address. Withdrawals waiting for a shared exit are kept in memory until the round ends."],
  ["In your browser", "The locked key file, paper trades and the name of the last wallet are stored in this browser. Your unlocked key stays in the memory of the page and is never sent."],
  ["Other servers", "Some questions go from your browser straight to public servers of the chain, so that ours does not see them: balances and receipts of your wallet, for example. They learn the question and the IP address it came from."],
  ["The chain", `${CROWD} Nothing on the chain can be deleted.`],
];
export default function Page() {
  return <div className="sv-page"><PageHead lines={["Privacy"]} lede={LEDE} /><div className="sv-read max-w-[760px]">{T.map(([h, p]) => <section key={h}><h2>{h}</h2><p>{p}</p></section>)}</div></div>;
}
