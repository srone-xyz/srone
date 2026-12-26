import "server-only";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import type { Purse } from "@/lib/feeds/purse";
import { rpc } from "@/lib/feeds/rpc";

/*
 * Many reads in one eth_call through Multicall3, which stands at the same address on most chains. The public RPC counts every entry
 * of a JSON batch, so a batch is refused where this is not. Only for contracts we know: in one shared call a hostile token could use
 * up the gas of the others.
 */
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
const ABI = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"]);

/** The answer of each call, or null where it reverted. */
export async function multicall(calls: { to: string; data: string }[], purse?: Purse): Promise<(string | null)[]> {
  if (!calls.length) return [];
  const data = encodeFunctionData({ abi: ABI, functionName: "aggregate3", args: [calls.map((c) => ({ target: c.to as `0x${string}`, allowFailure: true, callData: c.data as `0x${string}` }))] });
  const raw = await rpc<`0x${string}`>("eth_call", [{ to: MULTICALL3, data }, "latest"], { purse });
  return decodeFunctionResult({ abi: ABI, functionName: "aggregate3", data: raw }).map((r) => (r.success ? r.returnData : null));
}
