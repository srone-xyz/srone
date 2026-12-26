import { encodeAbiParameters, isAddress } from "viem";
import { PONS } from "@/config/contracts";

/* Creation input of each contract, with library addresses filled in. Used by verify-deployment, the end-to-end run and tests. */
export type Creation = { name: string; bytecode: string; links: Record<string, string>; sha256: string };
export type Addresses = Record<string, string>;
/** What the owner decides. Everything else in the constructor is fixed in src/config/contracts.ts. */
export type Setup = { owner: string; team: string[] };

export const missingFor = (c: Creation, at: Addresses) => [...Object.values(c.links), ...(c.name === "SroneVault" ? ["SroneSpendVerifier"] : [])].filter((n) => !at[n]);

export function setupProblem(s: Setup): string | null {
  if (!isAddress(s.owner, { strict: false }) || /^0x0{40}$/.test(s.owner)) return "The owner must be a full address.";
  if (!s.team.length) return "Name at least one team wallet, or nobody can deposit until deposits are opened to everybody.";
  if (s.team.some((a) => !isAddress(a, { strict: false }))) return "Every team wallet must be a full address.";
  return null;
}

export function vaultArgs(verifier: string, s: Setup): `0x${string}` {
  const a = { type: "address" } as const;
  const low = (v: string) => v.toLowerCase() as `0x${string}`;
  return encodeAbiParameters([a, a, a, a, a, { type: "address[]" }], [low(verifier), PONS.poolManager, PONS.curveFactory, PONS.instantFactory, low(s.owner), s.team.map(low)]);
}

export function creationInput(c: Creation, at: Addresses, setup?: Setup): `0x${string}` {
  const missing = missingFor(c, at);
  if (missing.length) throw new Error(`${c.name} needs ${missing.join(", ")} first.`);
  let code = c.bytecode;
  for (const [placeholder, lib] of Object.entries(c.links)) code = code.replaceAll(placeholder, at[lib].slice(2).toLowerCase());
  if (!/^0x[0-9a-f]+$/i.test(code)) throw new Error(`${c.name} still has an open link.`);
  if (c.name !== "SroneVault") return code as `0x${string}`;
  const problem = setup ? setupProblem(setup) : "The vault needs its owner and team wallets.";
  if (problem) throw new Error(problem);
  return `${code}${vaultArgs(at.SroneSpendVerifier, setup!).slice(2)}` as `0x${string}`;
}

/** Gas of each deployment, measured on a local fork on 26 Dec 2026 (scripts/fork-cycle.mts prints them again). */
export const DEPLOY_GAS: Record<string, number> = { PoseidonT3: 3_603_141, PoseidonT4: 2_740_059, RelationsLib: 1_765_726, ZKTranscriptLib: 1_372_017, SroneSpendVerifier: 3_957_613, SroneVault: 4_841_692 };
