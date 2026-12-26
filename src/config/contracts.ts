import { isAddress } from "@/config/brand";

/*
 * SroneVault on Robinhood Chain, deployed on 26 Dec 2026. One place: every page, /api/proof and llms.txt read it.
 * With an empty vault address pages say "not deployed yet" and every button that would move money is off.
 */
export const DEPLOYED = {
  vault: "0x6a8b86b0ea7cc661877024dfc29c9daf68d2ac55" as string,
  verifier: "0x528a6dcd386a5d7aa1ba9327d1121d2c47e6236d" as string,
  deployBlock: 146904736,
  deployTx: "0xd17625008c7005caf13e5b4437c12df4ffd7016183741ea336c7d0d74f242de3" as string,
  /** Set to true only after the owner has called openDeposits(). Until then every page says that only team wallets can deposit. */
  depositsOpen: false as boolean,
};
/** Libraries of the vault and its verifier, for the list of addresses on /evidence. */
export const LIBRARIES: Record<string, string> = {
  PoseidonT3: "0x212b06760563eae4b507b55c629aff30269e0e6e",
  PoseidonT4: "0x1ac063e970cee70890a085f6bd738c471bce8cb0",
  RelationsLib: "0xf5981e2a6ee731ee480dc0d4f319b1769a100c06",
  ZKTranscriptLib: "0x74b5de3899ef296c636cdf34ea2abc3cfc672160",
};

/** Contracts the vault trades through. Not ours. Read from the chain on 26 Dec 2026; sources are published on Sourcify. */
export const PONS = {
  poolManager: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  curveFactory: "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e",
  instantFactory: "0x134216de473810945cd63d6c874e7a5c42e64ced",
  /** The one hook of the curve factory. The instant factory names a hook per token. */
  curveHook: "0xe5e702641ea86f4ae6cc3cdaed2b886f976be044",
  quoter: "0x8dc178efb8111bb0973dd9d722ebeff267c98f94",
} as const;
/** The two tokens of this chain that count as money here. Only these addresses may carry these names; every other token that claims one goes by its address. */
export const MONEY: Record<string, { symbol: string; decimals: number }> = {
  "0x5fc5360d0400a0fd4f2af552add042d716f1d168": { symbol: "USDG", decimals: 6 },
  "0x0bd7d308f8e1639fab988df18a8011f41eacad73": { symbol: "WETH", decimals: 18 },
};
/** Chainlink ETH / USD, 8 decimals. Only for dollar values on screen, never for a trade. */
export const ETH_USD = "0x78f3556b67e17df817d51ef5a990cdaf09e8d3a9";

/** Local end-to-end runs (anvil, RPC on 127.0.0.1) may point the site at their own deployment: vault,verifier,block. Ignored on any other RPC. */
const LOCAL_RPC = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL ?? "");
const local = (LOCAL_RPC ? (process.env.NEXT_PUBLIC_SRONE_LOCAL ?? "") : "").split(",");
export const IS_LOCAL = isAddress(local[0] ?? "");
const pick = (i: number, live: string) => (isAddress(local[i] ?? "") ? local[i] : live).toLowerCase() as `0x${string}` | "";

export const VAULT_ADDRESS = pick(0, DEPLOYED.vault);
export const VERIFIER_ADDRESS = pick(1, DEPLOYED.verifier);
export const DEPLOY_BLOCK = IS_LOCAL ? Number(local[2]) || 0 : DEPLOYED.deployBlock;
export const vaultLive = () => isAddress(VAULT_ADDRESS);
export const depositsOpen = () => vaultLive() && DEPLOYED.depositsOpen;

const ETH = 10n ** 18n;
/** Written into the contract. Nobody can change them; other limits need another vault. */
export const RULES = {
  sizes: [ETH / 200n, ETH / 50n, ETH / 20n],
  maxEth: 5n * ETH,
  hourlyEth: ETH,
  maxFee: ETH / 1000n,
  minTogether: 3,
  maxTogether: 7,
  maxPairs: 2 ** 23,
} as const;
/** Below this many depositing wallets the site says that links are easy to guess. */
export const SMALL_CROWD = 50;

/** Who can do what, exactly as the contract enforces it. */
export const POWERS: { who: string; can: string }[] = [
  { who: "Holder of a SRONE key", can: "Withdraws the notes of that key within the hourly limit, and trades them while trades are not paused. Nobody else can, and nobody can undo it." },
  { who: "Owner of the vault", can: "Can pause deposits, pause trades, and open deposits to everybody once. A pause can come at a bad moment for a trade. The owner has no way to take money out, to edit balances or limits, or to hold back a withdrawal, not even a thief's, and cannot shut out one person after opening." },
  { who: "Relayer", can: "Sends a finished trade or withdrawal, or does not send it. It cannot change the token, the amounts, the fee or the receiver. It sees the IP address behind a request." },
  { who: "Anyone", can: "May send somebody's finished transaction. It does exactly what its proof says." },
  { who: "Pons", can: "Runs the launchpad and its fees. The factory of its instant launches can be replaced by its owner after eight hours. A bad replacement could pass a false token off as a Pons token; whoever buys that one here loses the money spent on it. If the factory breaks, selling here stops, and tokens can still be withdrawn as they are." },
  { who: "The sequencer of the chain", can: "Orders transactions and could delay one. It cannot change what a proof says." },
];

/** Team transactions on Robinhood Chain, shown on /evidence once they exist. */
export const EVIDENCE_TXS: { hash: string; what: string }[] = [];
