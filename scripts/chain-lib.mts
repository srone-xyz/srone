// Shared by the local scripts: an anvil fork of Robinhood Chain, the vault deployed on it, and a small actor that uses the vault without
// the site. Test keys are the public ones that every anvil prints.
import { spawn } from "node:child_process";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { VAULT_ABI } from "../src/lib/sronevault";
import { creationInput, type Creation } from "../src/lib/deploy";
import creation from "../src/lib/contracts/creation.json";
import type { Hex } from "../src/lib/zk/spend";

export const ANVIL_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
] as const;
export const PORT = 7641;
export const URL_ = `http://127.0.0.1:${PORT}`;
export const chain = defineChain({ id: 4663, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [URL_] } } });
export const pub = createPublicClient({ chain, transport: http(URL_, { timeout: 120_000 }), pollingInterval: 200 });
export const walletOf = (i: number) => createWalletClient({ account: privateKeyToAccount(ANVIL_KEYS[i]), chain, transport: http(URL_, { timeout: 120_000 }) });

/** Starts anvil on a fork through a local relay of the public RPC (scripts/rpc-relay.mjs). Returns a function that stops both. */
export async function startFork(anvil = process.env.ANVIL ?? "anvil"): Promise<() => void> {
  const relayPort = PORT + 101;
  const relay = spawn(process.execPath, [new URL("./rpc-relay.mjs", import.meta.url).pathname.replaceAll("%20", " "), String(relayPort)], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 1500));
  const node = spawn(anvil, ["--fork-url", `http://127.0.0.1:${relayPort}`, "--port", String(PORT), "--chain-id", "4663", "--hardfork", "cancun", "--silent", "--retries", "10", "--timeout", "60000"], { stdio: "ignore" });
  const stop = () => {
    node.kill();
    relay.kill();
  };
  for (let i = 0; i < 90; i++) {
    if (await pub.getChainId().catch(() => 0)) {
      // On the real chain strangers have put code on these public accounts that sends everything away. Here they are plain wallets.
      for (const k of ANVIL_KEYS) await pub.request({ method: "anvil_setCode", params: [privateKeyToAccount(k).address, "0x"] } as never);
      return stop;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  stop();
  throw new Error("anvil did not start.");
}

/** Deploys the six contracts in order. `gas` is what each deployment used. */
export async function deployAll(owner: Hex, team: Hex[]) {
  const w = walletOf(0);
  const at: Record<string, string> = {};
  const gas: Record<string, bigint> = {};
  const txs: Record<string, Hex> = {};
  let block = 0n;
  for (const c of creation as unknown as Creation[]) {
    const hash = await w.sendTransaction({ data: creationInput(c, at, { owner, team }) });
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success" || !r.contractAddress) throw new Error(`${c.name} did not deploy.`);
    at[c.name] = r.contractAddress.toLowerCase();
    gas[c.name] = r.gasUsed;
    txs[c.name] = hash;
    block ||= r.blockNumber;
  }
  return { at, gas, txs, block: Number(block), vault: at.SroneVault as Hex, verifier: at.SroneSpendVerifier as Hex };
}
export const readVault = <T,>(vault: Hex, functionName: string, args: unknown[] = []) => pub.readContract({ address: vault, abi: VAULT_ABI, functionName, args } as never) as Promise<T>;
