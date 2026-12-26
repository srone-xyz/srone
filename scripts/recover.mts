// The way out without the website: finds the notes of a key file on the chain and prepares a withdrawal that any wallet can send.
//   npx tsx scripts/recover.mts <key-file.json>                                  shows the balance
//   npx tsx scripts/recover.mts <key-file.json> <asset|ETH> <amount|all> <to>    prints the transaction (it is not sent)
// The password is asked for, or read from SRONE_KEY_PASSWORD. Nothing secret is printed. Needs an RPC of Robinhood Chain that serves event
// logs: VERIFY_RPC_URL, or the official one. For another vault than the one in src/config/contracts.ts: SRONE_VAULT=<address>,<block>.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { encodeFunctionData, decodeFunctionResult } from "viem";
import { DEPLOYED, RULES } from "../src/config/contracts";
import { exact, parseAmount } from "../src/lib/amount";
import { VAULT_ABI, callData, type RawLog } from "../src/lib/sronevault";
import { openBox, readBox } from "../src/lib/vault";
import { VaultLog } from "../src/lib/vaultlog";
import { hex32 } from "../src/lib/zk/field";
import { keysFrom } from "../src/lib/zk/keys";
import { Ledger, mostAtOnce, pick } from "../src/lib/zk/ledger";
import { nodeProver } from "../src/lib/zk/node";
import { ETH, build, spendOf, type Hex } from "../src/lib/zk/spend";
import { rpc as official } from "./rhrpc.mjs";

const [file, assetText, amountText, to] = process.argv.slice(2);
const stop = (why: string): never => {
  console.error(why);
  process.exit(1);
};
if (!file) stop("usage: npx tsx scripts/recover.mts <key-file.json> [<asset|ETH> <amount|all> <to>]");
const own = (process.env.SRONE_VAULT ?? "").split(",");
const vault = (own[0] || DEPLOYED.vault).toLowerCase() as Hex;
const block = Number(own[1] ?? DEPLOYED.deployBlock);
if (!/^0x[0-9a-f]{40}$/.test(vault)) stop("No vault is deployed yet.");
const url = process.env.VERIFY_RPC_URL;
const rpc = async <T,>(method: string, params: unknown[]): Promise<T> => {
  if (!url) return official(method, params) as Promise<T>;
  const r = (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((x) => x.json())) as { result: T; error?: { message: string } };
  if (r.error) throw new Error(r.error.message);
  return r.result;
};
const box = readBox(readFileSync(file, "utf8")) ?? stop("This is not a SRONE key file.");
let password = process.env.SRONE_KEY_PASSWORD ?? "";
if (!password) {
  const io = createInterface({ input: process.stdin, output: process.stdout });
  password = await io.question("Password of the key file (it shows on this screen): ");
  io.close();
}
const seed = (await openBox(box, password)) ?? stop("This password does not open the file.");
const me = new Ledger(keysFrom(seed));
const log = new VaultLog(block);
const h = (n: number) => `0x${n.toString(16)}`;
await log.read((a, b) => rpc<RawLog[]>("eth_getLogs", [{ address: vault, fromBlock: h(a), toBlock: h(b) }]), Number(await rpc<string>("eth_blockNumber", [])), 2000);
me.add(log.events);
const view = async <T,>(fn: string) => decodeFunctionResult({ abi: VAULT_ABI, functionName: fn, data: await rpc<Hex>("eth_call", [{ to: vault, data: encodeFunctionData({ abi: VAULT_ABI, functionName: fn } as never) }, "latest"]) } as never) as T;
if (hex32(me.tree.root) !== (await view<Hex>("root"))) stop("The list of events is not complete. Try again, or use another RPC.");
for (const [a, n] of me.balances()) console.log(`${BigInt(a) === 0n ? "ETH" : a}: ${exact(n)}   (${me.of(a).length} notes, at most ${exact(mostAtOnce(me.of(a)))} at once)`);
if (!me.notes.size) stop("No notes of this key.");
if (!assetText) process.exit(0);
const asset = (assetText.toUpperCase() === "ETH" ? ETH : assetText.toLowerCase()) as Hex;
if (!/^0x[0-9a-fA-F]{40}$/.test(to ?? "") || BigInt(to) === 0n) stop("The receiver must be a full address.");
const amount = amountText === "all" ? mostAtOnce(me.of(asset)) : (parseAmount(amountText) ?? 0n);
const spend = pick(me.of(asset), amount);
if (amount <= 0n || !spend) stop("Two notes together do not cover this amount. Take out less, more than once.");
const deadline = BigInt(Math.floor(Date.now() / 1000) + 86_400);
const payment = { asset, amount, to: to.toLowerCase() as Hex, fee: 0n, feeTo: ETH, deadline };
const full = Number(await view<bigint>("pairCount")) >= RULES.maxPairs;
const b = build({ where: { chainId: 4663, vault }, keys: me.keys, tree: me.tree, spend: spend!, order: { kind: "withdraw", payment }, dropEmptyChange: full && spend!.reduce((s, n) => s + n.amount, 0n) === amount });
const p = await nodeProver();
const data = callData.withdraw(spendOf(b, await p.prove(b)), payment);
await p.close();
console.log(`\nSend this from any wallet on Robinhood Chain (chain id 4663) within a day:\nto    ${vault}\nvalue 0\ndata  ${data}`);
process.exit(0);
