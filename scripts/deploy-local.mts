// A local world to try the site on: an anvil fork of Robinhood Chain on port 7641 with the vault deployed. Runs until you stop it.
//   npx tsx scripts/deploy-local.mts [file.json]        needs Foundry's anvil (ANVIL=/path/to/anvil when it is not on the PATH)
// The file, if named, gets the list that verify-deployment reads (use it with VERIFY_RPC_URL=http://127.0.0.1:7641).
// Prints the variables with which `next build` and `next start` use it. They only work with an RPC on 127.0.0.1.
import { writeFileSync } from "node:fs";
import { deployAll, startFork, walletOf, URL_ } from "./chain-lib.mjs";
import type { Hex } from "../src/lib/zk/spend";

const stop = await startFork();
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { stop(); process.exit(0); });
const team = [2, 3, 4].map((i) => walletOf(i).account.address.toLowerCase() as Hex);
const owner = walletOf(0).account.address.toLowerCase() as Hex;
const d = await deployAll(owner, team);
const line = `NEXT_PUBLIC_ROBINHOOD_RPC_URL=${URL_}\nNEXT_PUBLIC_SRONE_LOCAL=${d.vault},${d.verifier},${d.block}`;
console.log(line);
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ ...Object.fromEntries(Object.entries(d.at).map(([n, address]) => [n, { address, tx: d.txs[n] }])), setup: { owner, team } }, null, 1));
setInterval(() => undefined, 1 << 30);
