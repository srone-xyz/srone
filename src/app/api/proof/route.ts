import { BRAND, CHAIN } from "@/config/brand";
import { DEPLOYED, EVIDENCE_TXS, LIBRARIES, PONS, POWERS, RULES, VAULT_ADDRESS, VERIFIER_ADDRESS, depositsOpen, vaultLive } from "@/config/contracts";
import { CHECKED_ON, LINKING, NOT_RUN, RUN } from "@/config/evidence";
import creation from "@/lib/contracts/creation.json";
import { HIDES, LIMITS_TRUTH, PRIVACY_LIMITS, RISK, STATUS } from "@/lib/copy";
import { allowPublic, tooMany } from "@/lib/guard";
import { vaultTotals } from "@/lib/server/events";
import { ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";
import files from "@/lib/zk/files.json";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* GET /api/proof: what the site claims, with the address, hash or number behind it. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "proof", 30, 600))) return tooMany();
  return ok({
    project: BRAND.name,
    what: BRAND.description,
    status: `${STATUS()} ${RISK}`,
    chain: { name: CHAIN.name, id: CHAIN.id },
    contracts: { deployed: vaultLive(), depositsOpenToAll: depositsOpen(), vault: VAULT_ADDRESS || null, verifier: VERIFIER_ADDRESS || null, libraries: LIBRARIES, deployTx: DEPLOYED.deployTx || null, usedContractsOfOthers: PONS, creationCodeSha256: Object.fromEntries(creation.map((c) => [c.name, c.sha256])), rules: RULES, powers: POWERS },
    proofs: { system: "UltraHonk with zero knowledge over BN254 (Barretenberg, bb.js 5.3.0)", files: files.files },
    totals: await vaultTotals(),
    tests: { on: CHECKED_ON, run: RUN, notRun: NOT_RUN },
    linking: LINKING,
    evidenceTxs: EVIDENCE_TXS,
    limits: PRIVACY_LIMITS,
    hiding: HIDES,
    hourlyLimits: LIMITS_TRUTH,
  });
}
