// Real proofs for the forge tests: contracts/test/fixtures/proofs.json. They name chain 4663 and the vault that the test deploys from a fixed account.
//   npx tsx scripts/make-fixtures.mts
import { mkdirSync, writeFileSync } from "node:fs";
import { encodeAbiParameters, getContractAddress } from "viem";
import { hex32 } from "../src/lib/zk/field";
import { innerFor, keysFrom, newSeed, type Keys } from "../src/lib/zk/keys";
import { Ledger, pick, type VaultEvent } from "../src/lib/zk/ledger";
import { nodeProver } from "../src/lib/zk/node";
import { amountOf, assetOf, build, contextOf, ETH, spendOf, type Hex, type OwnedNote, type Order, type Spend } from "../src/lib/zk/spend";
import { commitmentOf } from "../src/lib/zk/hash";

const DEPLOYER = "0x00000000000000000000000000000000000d0d0d" as const;
const RELAYER = "0x0000000000000000000000000000000000007e1a" as const;
const BOB = "0x0000000000000000000000000000000000000b0b" as const;
// Order of deployment in SroneVaultProofs.t.sol: token first, then the vault.
const token = getContractAddress({ from: DEPLOYER, nonce: 0n }).toLowerCase() as Hex;
const vault = getContractAddress({ from: DEPLOYER, nonce: 1n });
const where = { chainId: 4663, vault };
const E = 10n ** 18n;
const RATE = 1000n; // tokens per ETH in the mock pool, 1% taken each way
const deadline = 4_000_000_000n;
const fee = 2n * 10n ** 14n;

const p = await nodeProver();
const SPEND = [{ type: "tuple", components: [{ type: "bytes32", name: "root" }, { type: "bytes32[2]", name: "nullifiers" }, { type: "bytes32", name: "change" }, { type: "bytes32", name: "inner" }, { type: "bytes", name: "proof" }] }] as const;
const encode = (s: Spend) => encodeAbiParameters(SPEND, [s]);
const out: Record<string, unknown> = { deployer: DEPLOYER, relayer: RELAYER, bob: BOB, token, vault };

const people = { alice: new Ledger(keysFrom(newSeed())), bob: new Ledger(keysFrom(newSeed())), carol: new Ledger(keysFrom(newSeed())), dave: new Ledger(keysFrom(newSeed())) };
let pair = 0;
let block = 1;
const tell = (events: object[]) => {
  const tx = hex32(BigInt(block));
  for (const l of Object.values(people)) l.add(events.map((e) => ({ ...e, tx, block })) as VaultEvent[]);
  block++;
};

function deposit(name: string, keys: Keys, amount: bigint, salt: bigint) {
  const inner = innerFor(keys, "deposit", salt);
  tell([{ type: "notes", pair: pair++, left: commitmentOf(inner, 0n, amount), right: 0n }, { type: "deposited", from: BOB, amount, salt, inner }]);
  out[name] = { inner: hex32(inner), salt: hex32(salt), amount: amount.toString() };
}

async function make(name: string, who: Ledger, order: Order, o: { land?: boolean; spend?: OwnedNote[]; dropEmptyChange?: boolean } = {}) {
  const spend = o.spend ?? pick(who.of(assetOf(order)), amountOf(order))!;
  const b = build({ where, keys: who.keys, tree: who.tree, spend, order, dropEmptyChange: o.dropEmptyChange });
  const proof = await p.prove(b);
  out[name] = { spend: encode(spendOf(b, proof)), context: hex32(contextOf(where, order)), publicInputs: b.publicInputs };
  if (o.land === false) return b;
  const nullifiers = b.nullifiers.map(BigInt);
  const base = { nullifiers, inner: BigInt(b.inner) };
  if (order.kind === "buy") {
    const received = ((order.trade.amount - fee) * 99n * RATE) / 100n;
    tell([{ type: "notes", pair: pair++, left: BigInt(b.change), right: commitmentOf(BigInt(b.inner), BigInt(token), received) }, { type: "bought", token, ethIn: order.trade.amount, received, fee, ...base }]);
  } else if (order.kind === "sell") {
    const credited = (order.trade.amount * 99n) / (100n * RATE) - fee;
    tell([{ type: "notes", pair: pair++, left: BigInt(b.change), right: commitmentOf(BigInt(b.inner), 0n, credited) }, { type: "sold", token, amount: order.trade.amount, credited, fee, ...base }]);
  } else if (order.kind === "withdraw") {
    const e = { type: "withdrawn", asset: order.payment.asset, to: order.payment.to, amount: order.payment.amount, fee: order.payment.fee, together: false, ...base };
    tell(BigInt(b.change) === 0n ? [e] : [{ type: "notes", pair: pair++, left: BigInt(b.change), right: 0n }, e]);
  }
  return b;
}
const trade = (kind: "buy" | "sell", amount: bigint, minOut: bigint): Order => ({ kind, trade: { token, amount, minOut, fee, feeTo: RELAYER, deadline } });
const pay = (asset: Hex, amount: bigint, to: Hex, f: bigint): Order => ({ kind: "withdraw", payment: { asset, amount, to, fee: f, feeTo: f ? RELAYER : ETH, deadline } });

const { alice, bob, carol, dave } = people;
deposit("depositAlice", alice.keys, E / 20n, 101n);
deposit("depositBob", bob.keys, E / 20n, 102n);
deposit("depositCarol", carol.keys, E / 50n, 103n);
deposit("depositDave", dave.keys, E / 20n, 104n);

const start = alice.of(ETH);
await make("buyRival", alice, pay(ETH, E / 50n, BOB, 0n), { land: false, spend: start });
await make("buy", alice, trade("buy", (E * 3n) / 100n, 28n * E));
await make("sell", alice, trade("sell", 10n * E, 9n * 10n ** 15n));
await make("combine", alice, pay(ETH, fee, RELAYER, fee), { spend: alice.of(ETH) });
await make("inKind", alice, pay(token, alice.balances().get(token)! - 1n, BOB, 0n));
const group = { size: E / 50n, fee, feeTo: RELAYER, deadline };
const receivers = ["0x00000000000000000000000000000000000a0001", "0x00000000000000000000000000000000000a0002", "0x00000000000000000000000000000000000a0003", "0x00000000000000000000000000000000000a0004"] as const;
let i = 0;
for (const [name, who] of Object.entries(people)) await make(`together${name[0].toUpperCase()}${name.slice(1)}`, who, { kind: "together", to: receivers[i++], group }, { land: false });
await make("soloCarol", carol, pay(ETH, E / 50n, BOB, 0n), { dropEmptyChange: true });
await make("soloDave", dave, pay(ETH, E / 100n, BOB, fee));
out.receivers = receivers;
await p.close();
mkdirSync(new URL("../contracts/test/fixtures/", import.meta.url), { recursive: true });
writeFileSync(new URL("../contracts/test/fixtures/proofs.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
console.log("fixtures for vault", vault, "alice ETH", alice.balances().get(ETH));
process.exit(0);
