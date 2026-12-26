import "server-only";
import { DEPLOY_BLOCK, VAULT_ADDRESS, vaultLive } from "@/config/contracts";
import { onLogNode, rpc } from "@/lib/feeds/rpc";
import { publicError } from "@/lib/server/public-error";
import type { RawLog } from "@/lib/sronevault";
import { Gap, VaultLog, packEvents } from "@/lib/vaultlog";

/*
 * This site's copy of the public list of vault events, kept in memory and extended from the chain. Every visitor gets the same pages,
 * so asking for them says nothing about who is who. The browser compares the tree it builds from them with the vault's own root.
 */
export const PAGE = 500;
const TTL = 2_000;
const MAX_BYTES = 80 * 1024 * 1024;

let log = new VaultLog(DEPLOY_BLOCK);
let readAt = 0;
let behind = true;
let failed: string | null = null;
let running: Promise<void> | null = null;

const from = (node: string) => (a: number, b: number) => rpc<RawLog[]>("eth_getLogs", [{ address: VAULT_ADDRESS, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}` }], { maxBytes: 12_000_000, node });

async function extend() {
  try {
    if (log.bytes < MAX_BYTES) behind = !(await onLogNode(async (node) => log.read(from(node), Number(BigInt(await rpc<string>("eth_blockNumber", [], { node }))), 20)));
    failed = null;
    readAt = Date.now();
  } catch (e) {
    if (e instanceof Gap) log = new VaultLog(DEPLOY_BLOCK);
    behind = true;
    failed = publicError("events", e);
  }
}
async function fresh() {
  if (Date.now() - readAt <= TTL && !behind) return;
  running ??= extend().finally(() => (running = null));
  await running;
}

export type EventPage = { deployed: boolean; vault: string; from: number; total: number; block: number; events: unknown[]; behind: boolean; error?: string };
export async function eventPage(from: number): Promise<EventPage> {
  if (!vaultLive()) return { deployed: false, vault: "", from, total: 0, block: 0, events: [], behind: false };
  await fresh();
  return { deployed: true, vault: VAULT_ADDRESS, from, total: log.events.length, block: log.block, events: packEvents(log.events.slice(from, from + PAGE)), behind, ...(failed ? { error: failed } : {}) };
}

export type Totals = { deployed: boolean; error: string | null; deposits: number; depositors: number; trades: number; withdrawals: number; together: number };
/** Public totals, counted from the events. */
export async function vaultTotals(): Promise<Totals> {
  const none = { deposits: 0, depositors: 0, trades: 0, withdrawals: 0, together: 0 };
  if (!vaultLive()) return { deployed: false, error: null, ...none };
  await fresh();
  const wallets = new Set<string>();
  const t = { ...none };
  for (const e of log.events) {
    if (e.type === "deposited") {
      t.deposits++;
      wallets.add(e.from);
    } else if (e.type === "bought" || e.type === "sold") t.trades++;
    else if (e.type === "withdrawn") t[e.together ? "together" : "withdrawals"]++;
  }
  return { deployed: true, error: failed, ...t, depositors: wallets.size };
}
