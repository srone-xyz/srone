// The whole life of a note with real proofs against the real Pons pools, on a local fork of Robinhood Chain:
//   npx tsx scripts/fork-cycle.mts [token]        needs Foundry's anvil (ANVIL=/path/to/anvil when it is not on the PATH)
// Three people deposit, one buys and sells, all three leave together, others leave alone with an ordinary wallet and no relayer.
// Then the attacks: changed proof, changed receiver, double spend, wrong size, a full vault, tokens that Pons did not launch.
import { decodeErrorResult, encodeFunctionData } from "viem";
import { keysFrom, newSeed, innerFor } from "../src/lib/zk/keys";
import { hex32, randomField } from "../src/lib/zk/field";
import { Ledger, pick } from "../src/lib/zk/ledger";
import { commitmentOf } from "../src/lib/zk/hash";
import { nodeProver } from "../src/lib/zk/node";
import { ETH, amountOf, assetOf, build, spendOf, type Hex, type Order } from "../src/lib/zk/spend";
import { VAULT_ABI, callData, type RawLog } from "../src/lib/sronevault";
import { VaultLog } from "../src/lib/vaultlog";
import { ERC20_ABI, PONS_ABI, QUOTER_ABI, keyFrom, type Launch } from "../src/lib/pons";
import { PONS } from "../src/config/contracts";
import { deployAll, pub, readVault, startFork, walletOf } from "./chain-lib.mjs";

const TOKEN = (process.argv[2] ?? "0x5fd0489393f1219c36d24df9452a1016b03919ed").toLowerCase() as Hex;
const E = 10n ** 18n;
let bad = 0;
const check = (what: string, ok: boolean, more = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "PASS" : "FAIL"} ${what}${more ? `  (${more})` : ""}`);
};
const stop = await startFork();
process.on("exit", stop);
const [deployer, relayer, a, b, c] = [0, 1, 2, 3, 4].map(walletOf);
const low = (x: string) => x.toLowerCase() as Hex;
const { vault, gas, block } = await deployAll(low(deployer.account.address), [a, b, c].map((w) => low(w.account.address)));
console.log("deploy gas", Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, v.toLocaleString("en-US")])), "total", Object.values(gas).reduce((s, x) => s + x, 0n).toLocaleString("en-US"));

const chainId = 4663;
const log = new VaultLog(block);
const people = [0, 1, 2].map(() => new Ledger(keysFrom(newSeed())));
let used = 0;
async function sync() {
  const get = async (from: number, to: number) => (await pub.request({ method: "eth_getLogs", params: [{ address: vault, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }] } as never)) as RawLog[];
  await log.read(get, Number(await pub.getBlockNumber({ cacheTime: 0 })));
  for (const p of people) p.add(log.events.slice(used));
  used = log.events.length;
}
const prover = await nodeProver();
const deadline = (await pub.getBlock()).timestamp + 7000n;
const fee = 10n ** 14n;
const R = low(relayer.account.address);
async function made(p: Ledger, order: Order) {
  const spend = pick(p.of(assetOf(order)), amountOf(order));
  if (!spend) throw new Error("not enough");
  const x = build({ where: { chainId, vault }, keys: p.keys, tree: p.tree, spend, order });
  return spendOf(x, await prover.prove(x));
}
async function send(w: typeof a, data: Hex, value = 0n) {
  const gas = ((await pub.estimateGas({ account: w.account, to: vault, data, value })) * 13n) / 10n;
  const hash = await w.sendTransaction({ to: vault, data, value, gas });
  return pub.waitForTransactionReceipt({ hash });
}
/** Name of the refusal, or "" when the vault takes it. */
async function refusal(from: Hex, data: Hex, value = 0n): Promise<string> {
  try {
    await pub.call({ account: from, to: vault, data, value });
    return "";
  } catch (e) {
    const find = (x: unknown): string | null => {
      const o = x as { data?: unknown; cause?: unknown } | null;
      if (!o) return null;
      const d = typeof o.data === "string" ? o.data : ((o.data as { data?: string } | undefined)?.data ?? null);
      return d && d.startsWith("0x") ? d : find(o.cause);
    };
    const data_ = find(e);
    try {
      return decodeErrorResult({ abi: VAULT_ABI.filter((x) => x.type === "error"), data: data_ as Hex }).errorName;
    } catch {
      return `verifier ${data_?.slice(0, 10) ?? "refused"}`;
    }
  }
}
const deposit = (p: Ledger) => {
  const salt = randomField();
  return callData.deposit(hex32(innerFor(p.keys, "deposit", salt)), hex32(salt));
};

// ---- money in
for (const [i, w] of [a, b, c].entries()) await send(w, deposit(people[i]), E / 50n);
const first = await send(a, deposit(people[0]), E / 20n);
await sync();
check("four deposits, found again from the keys alone", people[0].balances().get(ETH) === (E * 7n) / 100n && people[1].balances().get(ETH) === E / 50n, `deposit gas ${first.gasUsed}`);
check("the tree rebuilt from events has the root of the contract", hex32(people[0].tree.root) === (await readVault<Hex>(vault, "root")));
check("a deposit of another size is refused", (await refusal(low(a.account.address), deposit(people[0]), E / 100n)) === "BadSize");
check("a wallet outside the team is refused before opening", (await refusal(R, deposit(people[0]), E / 50n)) === "NotOpenYet");

// ---- buy and sell through the relayer's wallet
const buyOrder: Order = { kind: "buy", trade: { token: TOKEN, amount: E / 25n, minOut: 1n, fee, feeTo: R, deadline } };
const buyS = await made(people[0], buyOrder);
if (buyOrder.kind !== "buy") throw 0;
const flipped = `${buyS.proof.slice(0, 2000)}${buyS.proof[2000] === "0" ? "1" : "0"}${buyS.proof.slice(2001)}` as Hex;
const fake = await refusal(R, callData.buy({ ...buyS, proof: flipped }, buyOrder.trade));
check("a changed proof is refused", fake !== "", fake);
check("a changed fee receiver is refused", (await refusal(R, callData.buy(buyS, { ...buyOrder.trade, feeTo: low(b.account.address) }))) !== "");
check("another token with the same proof is refused", (await refusal(R, callData.buy(buyS, { ...buyOrder.trade, token: "0xfec6791013c94f4078e508584a18ff13cf5bc8d6" }))) !== "");
const before = await pub.getBalance({ address: relayer.account.address });
const bought = await send(relayer, callData.buy(buyS, buyOrder.trade));
const cost = bought.gasUsed * bought.effectiveGasPrice;
await sync();
const got = people[0].balances().get(TOKEN) ?? 0n;
const inVault = await pub.readContract({ address: TOKEN, abi: ERC20_ABI, functionName: "balanceOf", args: [vault] });
check("buy: the new note is exactly what the vault received", got > 0n && got === inVault, `${Number(got) / 1e18} tokens, gas ${bought.gasUsed}`);
const after = await pub.getBalance({ address: relayer.account.address });
check("buy: the relayer is repaid", after === before - cost + fee, `off by ${after - (before - cost + fee)} wei`);
check("the same proof again is refused", (await refusal(R, callData.buy(buyS, buyOrder.trade))) === "AlreadySpent");

const sellOrder: Order = { kind: "sell", trade: { token: TOKEN, amount: got / 2n, minOut: 1n, fee, feeTo: R, deadline } };
if (sellOrder.kind !== "sell") throw 0;
const sold = await send(relayer, callData.sell(await made(people[0], sellOrder), sellOrder.trade));
await sync();
check("sell: half of the tokens became ETH again", people[0].balances().get(TOKEN) === got - got / 2n, `now ${Number(people[0].balances().get(ETH)) / 1e18} ETH, gas ${sold.gasUsed}`);

// ---- the largest prize: a note of 5 ETH in a tree the attacker made alone, with a proof that is valid for that tree
{
  const thief = new Ledger(keysFrom(newSeed()));
  const salt = randomField();
  const inner = innerFor(thief.keys, "deposit", salt);
  thief.add([
    { type: "notes", tx: "0x01", block: 1, pair: 0, left: commitmentOf(inner, 0n, 5n * E), right: 0n },
    { type: "deposited", tx: "0x01", block: 1, from: R, amount: 5n * E, salt, inner },
  ]);
  const take = { asset: ETH, amount: E / 20n, to: R, fee: 0n, feeTo: ETH, deadline };
  const forged = await made(thief, { kind: "withdraw", payment: take });
  const said = await refusal(R, callData.withdraw(forged, take));
  check("a valid proof over somebody's own tree is refused", said === "UnknownRoot", said);
}

// ---- three leave together
const group = { size: E / 50n, fee, feeTo: R, deadline };
const fresh = ["0x00000000000000000000000000000000000fa001", "0x00000000000000000000000000000000000fa002", "0x00000000000000000000000000000000000fa003"] as Hex[];
const exits = [];
for (const [i, p] of people.entries()) exits.push({ to: fresh[i], spend: await made(p, { kind: "together", to: fresh[i], group }) });
check("two are not enough", (await refusal(R, callData.together(exits.slice(0, 2), group))) === "WrongCount");
check("a changed receiver is refused", (await refusal(R, callData.together([{ ...exits[0], to: R }, exits[1], exits[2]], group))) !== "");
const together = await send(relayer, callData.together(exits, group));
const paid = await Promise.all(fresh.map((x) => pub.getBalance({ address: x })));
check("shared exit: three new wallets got the same amount", together.status === "success" && paid.every((x) => x === E / 50n - fee), `gas ${together.gasUsed}`);
await sync();
check("two of the three have nothing left", !people[1].balances().get(ETH) && !people[2].balances().get(ETH));

// ---- out alone, without any relayer: tokens in kind and ETH, sent by an ordinary wallet, while trades are paused
await deployer.writeContract({ address: vault, abi: VAULT_ABI, functionName: "pauseTrades", args: [true] } as never);
await deployer.writeContract({ address: vault, abi: VAULT_ABI, functionName: "pauseDeposits", args: [true] } as never);
const outTo = "0x00000000000000000000000000000000000fa004" as Hex;
const rest = got - got / 2n;
const inKind = { asset: TOKEN, amount: rest, to: outTo, fee: 0n, feeTo: ETH, deadline };
await send(b, callData.withdraw(await made(people[0], { kind: "withdraw", payment: inKind }), inKind));
await sync();
check("tokens leave in kind while the owner has paused everything", (await pub.readContract({ address: TOKEN, abi: ERC20_ABI, functionName: "balanceOf", args: [outTo] })) === rest);
const all = people[0].balances().get(ETH)!;
const last = { asset: ETH, amount: all, to: outTo, fee: 0n, feeTo: ETH, deadline };
const lastS = await made(people[0], { kind: "withdraw", payment: last });
const alone = await send(b, callData.withdraw(lastS, last));
await sync();
check("the last ETH leaves without a relayer", (await pub.getBalance({ address: outTo })) === all, `gas ${alone.gasUsed}`);
check("the vault owes nothing and holds nothing", (await pub.getBalance({ address: vault })) === 0n && (await readVault<bigint>(vault, "held", [ETH])) === 0n && (await readVault<bigint>(vault, "held", [TOKEN])) === 0n);
await deployer.writeContract({ address: vault, abi: VAULT_ABI, functionName: "pauseDeposits", args: [false] } as never);
await deployer.writeContract({ address: vault, abi: VAULT_ABI, functionName: "openDeposits" } as never);

// ---- limits and strangers
const MANY = 100;
for (let i = 0; i < MANY; i++) await send(a, deposit(people[0]), E / 20n);
const full = await readVault<bigint>(vault, "held", [ETH]);
const more = await refusal(low(a.account.address), deposit(people[0]), E / 200n);
check("the vault stops at 5 ETH", full === 5n * E && more === "VaultFull", `${Number(full) / 1e18} ETH, ${more || "taken"}`);
const usdg = await refusalOf("0x5fc5360d0400a0fd4f2af552add042d716f1d168");
const curve = await refusalOf("0x2bfb3edf3f7282453a4ec1b91dec87abca37f505");
check("a token Pons did not launch is refused", usdg === "NotTradable", usdg);
check("a token on its bonding curve is refused", curve === "NotTradable", curve);
async function refusalOf(token: string) {
  try {
    await readVault(vault, "poolOf", [token]);
    return "";
  } catch (e) {
    return /NotTradable/.test(String(e)) ? "NotTradable" : String(e).slice(0, 80);
  }
}
// The context in TypeScript is the one the contract computes: every accepted proof above shows it. A last look at the quoter used by the site.
// It asks both factories the way the site does.
const launchAt = async (address: Hex) => (await pub.readContract({ address, abi: PONS_ABI, functionName: "getLaunchedToken", args: [TOKEN] })) as Launch;
const onCurve = await launchAt(PONS.curveFactory);
const key = keyFrom(TOKEN, onCurve.exists ? onCurve : await launchAt(PONS.instantFactory), onCurve.exists ? PONS.curveHook : ((await pub.readContract({ address: PONS.instantFactory, abi: PONS_ABI, functionName: "hookOf", args: [TOKEN] })) as string));
const q = await pub.call({ to: PONS.quoter, data: encodeFunctionData({ abi: QUOTER_ABI, functionName: "quoteExactInputSingle", args: [{ poolKey: key!, zeroForOne: true, exactAmount: E / 100n, hookData: "0x" }] }) });
check("the quoter prices the token", (q.data?.length ?? 0) === 130);
await prover.close();
stop();
console.log(bad ? `\n${bad} check(s) failed` : "\nall checks passed");
process.exit(bad ? 1 : 0);
