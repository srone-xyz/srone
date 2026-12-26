import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { BackendType, Barretenberg } from "@aztec/bb.js";
import { Noir } from "@noir-lang/noir_js";
import { proveWith, type CircuitFiles } from "@/lib/zk/prove";
import type { Built } from "@/lib/zk/spend";

type CircuitName = "spend";

/* The same prover for Node: tests, fixtures and the end-to-end script. The site uses browser.ts. */
const file = (f: string) => readFileSync(new URL(`../../../public/zk/${f}`, import.meta.url));

export function circuitFiles(name: CircuitName): CircuitFiles {
  const code = file(`${name}.acir.gz`);
  const json = { ...JSON.parse(file(`${name}.json`).toString()), bytecode: code.toString("base64") };
  return { json, bytecode: new Uint8Array(gunzipSync(code)), vk: new Uint8Array(file(`${name}.vk`)) };
}

export async function nodeProver(o: { threads?: number; wasm?: boolean } = {}) {
  const api = await Barretenberg.new({ threads: o.threads ?? 4, skipSrsInit: true, ...(o.wasm ? { backend: BackendType.Wasm } : {}) });
  if (o.wasm) {
    const points = new Uint8Array(file("crs.bin"));
    await api.srsInitSrs({ pointsBuf: points, numPoints: points.length / 32, g2Point: new Uint8Array(file("g2.bin")) });
  }
  let files: CircuitFiles | undefined;
  return {
    api,
    async prove(b: Built): Promise<`0x${string}`> {
      const c = (files ??= circuitFiles("spend"));
      const { witness } = await new Noir(c.json).execute(b.witness as never);
      const { proof } = await proveWith(api, c, new Uint8Array(gunzipSync(witness)));
      return `0x${Buffer.from(proof).toString("hex")}`;
    },
    close: () => api.destroy(),
  };
}
