import { BRAND } from "@/config/brand";
import { depositsOpen, vaultLive } from "@/config/contracts";

/* Sentences that several pages share, so that they always say the same thing. */
export const RISK = "Experimental. Nobody outside has reviewed the vault or its proofs. A mistake in them could cost everything in it, so deposit only what you can lose.";
export const STATUS = () => (depositsOpen() ? "The vault is deployed on Robinhood Chain and open to everybody." : vaultLive() ? "The vault is deployed on Robinhood Chain. For now only team wallets can deposit. Opening it to everybody is a later step." : "The vault is written and tested, but not deployed yet. Nothing can be deposited, and after deployment only team wallets can deposit at first. The exposure check and paper trading work today.");
/** The state in a few words, for the bar and the first screen. */
export const SHORT_STATE = () => (depositsOpen() ? "Vault live" : vaultLive() ? "Vault live, team deposits only" : "Vault not deployed yet");
/** Stands wherever somebody decides about the vault. */
export const HIDES = "It hides you only a little, and at first hardly at all. You are hidden among the people who paid in, and a vault of 5 ETH keeps that group small. In our test with ten simulated users at a time, a simple program named the right depositor for 33 of 40 withdrawals and 65 of 104 trades, from public data alone. Do not use it if being recognised would harm you.";
/** What the hourly limits are worth. The numbers are worked out in contracts/test/SroneVaultDrain.t.sol. */
export const LIMITS_TRUTH = "The hourly limits slow a thief down. They do not stop one, and nobody can halt withdrawals, not even the owner. If proofs could be forged, buys would be a second way out next to withdrawals: from a full vault about 2.5 ETH could leave at once, and all 5 ETH in about an hour and a quarter. Tokens held for users have no hourly limit at all."
export const CROWD = "Every deposit and every withdrawal is public. Only the link between them is not published. Amounts, times and receiving wallets often give it away, all the more while few wallets use the vault.";
export const IP_NOTE = "The relayer sees the IP address of every request and could connect it with the trade inside. In our test with simulated users, that view was enough to link 89 of 104 trades and 36 of 40 withdrawals to the right deposit.";
export const NO_FEE = `${BRAND.name} takes no fee. A trade through the relayer pays for its gas, and the Pons pool keeps the fee it charges every trader.`;
export const PRIVACY_LIMITS: { title: string; body: string }[] = [
  { title: "Deposits are public", body: "The chain shows which wallet paid in, when, and which of the three sizes it was." },
  { title: "Trades are public", body: "Token, amounts and time of every order are visible. What is not published is whose note paid for it." },
  { title: "Withdrawals are public", body: "The receiving wallet, the amount and the time are visible. A wallet that also made a deposit gives itself away." },
  { title: "A small crowd hides nobody", body: CROWD },
  { title: "Amounts and timing speak", body: "Paying in and leaving minutes later, or taking out an unusual amount, points back to the deposit. Shared exits with fixed sizes help only when others really take part, and one person can fill several places in a round." },
  { title: "Your IP address reaches the relayer", body: IP_NOTE },
];
export const TOKEN_FEATURES = ["Advanced alerts", "Extra agent slots", "Automatic strategies"] as const;
