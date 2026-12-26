import { decodeEventLog, encodeFunctionData, type Abi } from "viem";
import vaultJson from "@/lib/contracts/vault-abi.json";
import type { VaultEvent } from "@/lib/zk/ledger";
import type { Group, Hex, Payment, Spend, Trade } from "@/lib/zk/spend";

export const VAULT_ABI = vaultJson as unknown as Abi;

export type RawLog = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
const low = (a: string) => a.toLowerCase() as Hex;
const two = (n: readonly string[]) => n.map(BigInt) as [bigint, bigint];

/** One event of the vault in the form the ledger reads, or null for events that say nothing about notes. */
export function decodeVaultLog(l: RawLog): VaultEvent | null {
  let d: { eventName: string; args: Record<string, never> };
  try {
    d = decodeEventLog({ abi: VAULT_ABI, topics: l.topics as [Hex], data: l.data as Hex }) as never;
  } catch {
    return null;
  }
  const a = d.args as Record<string, never>;
  const at = { tx: low(l.transactionHash), block: Number(BigInt(l.blockNumber)) };
  switch (d.eventName) {
    case "Notes":
      return { ...at, type: "notes", pair: Number(a.pair), left: BigInt(a.left), right: BigInt(a.right) };
    case "Deposited":
      return { ...at, type: "deposited", from: low(a.from), amount: a.amount, salt: BigInt(a.salt), inner: BigInt(a.inner) };
    case "Bought":
      return { ...at, type: "bought", token: low(a.token), ethIn: a.ethIn, received: a.received, fee: a.fee, nullifiers: two(a.nullifiers), inner: BigInt(a.inner) };
    case "Sold":
      return { ...at, type: "sold", token: low(a.token), amount: a.amount, credited: a.ethCredited, fee: a.fee, nullifiers: two(a.nullifiers), inner: BigInt(a.inner) };
    case "Withdrawn":
      return { ...at, type: "withdrawn", asset: low(a.asset), to: low(a.to), amount: a.amount, fee: a.fee, nullifiers: two(a.nullifiers), together: a.together };
    default:
      return null;
  }
}

export type Exit = { spend: Spend; to: Hex };
const call = (functionName: string, args: unknown[]) => encodeFunctionData({ abi: VAULT_ABI, functionName, args } as never) as Hex;
export const callData = {
  deposit: (inner: Hex, salt: Hex) => call("deposit", [inner, salt]),
  buy: (s: Spend, t: Trade) => call("buy", [s, t]),
  sell: (s: Spend, t: Trade) => call("sell", [s, t]),
  withdraw: (s: Spend, p: Payment) => call("withdraw", [s, p]),
  together: (e: Exit[], g: Group) => call("exitTogether", [e, g]),
  claim: (to: Hex) => call("claim", [to]),
};
