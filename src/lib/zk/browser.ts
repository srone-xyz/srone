"use client";

import type { Barretenberg } from "@aztec/bb.js";
import type { CompiledCircuit } from "@noir-lang/noir_js";
import manifest from "@/lib/zk/files.json";
import { gunzip, proveWith, type CircuitFiles } from "@/lib/zk/prove";
import type { Built } from "@/lib/zk/spend";

type CircuitName = "spend";

/*
 * The prover in the browser. Everything it needs comes from this site (public/zk). Circuit, key, setup and the WebAssembly program of the
 * prover are compared with the sha256 in files.json before any of them is used.
 * The proving itself runs in a Web Worker of bb.js, so the page stays responsive. The spending key goes to that worker and nowhere else.
 */
type FileName = keyof typeof manifest.files;
const MAX_THREADS = 8;

export type ProverInfo = { threads: number; downloaded: number };
export type Proved = { proof: `0x${string}`; ms: number; witnessMs: number };

async function file(name: FileName): Promise<Uint8Array> {
  const { sha256, bytes } = manifest.files[name];
  const res = await fetch(`/zk/${name}?v=${sha256.slice(0, 12)}`);
  if (!res.ok) throw new Error("A file of the prover could not be loaded. Check the connection and try again.");
  const data = new Uint8Array(await res.arrayBuffer());
  const sum = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), (b) => b.toString(16).padStart(2, "0")).join("");
  if (data.length !== bytes || sum !== sha256) throw new Error("A file of the prover is not the one this page expects. Reload the page.");
  return data;
}

/** Threads need shared memory, which the browser grants only to isolated pages (see the headers in next.config.ts). */
export const threadsHere = () => (typeof crossOriginIsolated !== "undefined" && crossOriginIsolated ? Math.max(1, Math.min(MAX_THREADS, navigator.hardwareConcurrency || 1)) : 1);

let engine: Promise<{ api: Barretenberg; threads: number }> | null = null;
const circuits = new Map<CircuitName, Promise<CircuitFiles>>();

async function start(threads: number) {
  // The same question that bb.js asks: with shared memory it runs the program for threads.
  const shared = typeof SharedArrayBuffer !== "undefined" && window.crossOriginIsolated;
  const [{ Barretenberg, BackendType }, points, g2, program] = await Promise.all([import("@aztec/bb.js"), file("crs.bin"), file("g2.bin"), file(shared ? "bb-threads.wasm.gz" : "bb.wasm.gz")]);
  // bb.js loads its program from an address. It gets one that holds exactly the bytes that were just checked. It also changes the end of the
  // path ("-threads"), which here falls into the part after "#", and that part does not count.
  const url = URL.createObjectURL(new Blob([program as BlobPart]));
  try {
    const api = await Barretenberg.new({ backend: BackendType.WasmWorker, threads, wasmPath: `${url}#/bb.wasm.gz`, skipSrsInit: true });
    await api.srsInitSrs({ pointsBuf: points, numPoints: points.length / 32, g2Point: g2 });
    return { api, threads };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function prover(threads = threadsHere()) {
  engine ??= start(threads).catch((e) => {
    engine = null;
    throw e;
  });
  return engine;
}

function circuit(name: CircuitName) {
  let c = circuits.get(name);
  if (!c) {
    c = Promise.all([file(`${name}.json`), file(`${name}.acir.gz`), file(`${name}.vk`)]).then(async ([text, code, vk]) => {
      const base64 = await new Promise<string>((done, fail) => {
        const r = new FileReader();
        r.onload = () => done(String(r.result).split(",")[1]);
        r.onerror = () => fail(r.error);
        r.readAsDataURL(new Blob([code as BlobPart]));
      });
      const json = { ...JSON.parse(new TextDecoder().decode(text)), bytecode: base64 } as CompiledCircuit;
      return { json, vk, bytecode: await gunzip(code) };
    });
    c.catch(() => circuits.delete(name));
    circuits.set(name, c);
  }
  return c;
}

/** Loads the prover ahead of time. Resolves with the number of threads it uses. */
export async function warmProver(names: CircuitName[] = ["spend"], threads?: number): Promise<number> {
  const [p] = await Promise.all([prover(threads), ...names.map(circuit)]);
  return p.threads;
}

export async function proveInBrowser(b: Built): Promise<Proved> {
  const t0 = performance.now();
  const [{ api }, c, { Noir }] = await Promise.all([prover(), circuit("spend"), import("@noir-lang/noir_js")]);
  const { witness } = await new Noir(c.json).execute(b.witness as never);
  const t1 = performance.now();
  const { proof } = await proveWith(api, c, await gunzip(witness));
  return { proof: `0x${Array.from(proof, (x) => x.toString(16).padStart(2, "0")).join("")}`, ms: Math.round(performance.now() - t0), witnessMs: Math.round(t1 - t0) };
}

/** Checks a proof on this device. Used by the evidence page to show that a changed proof is refused. */
export async function checkInBrowser(name: CircuitName, proof: `0x${string}`, publicInputs: string[]): Promise<boolean> {
  const [{ api }, c] = await Promise.all([prover(), circuit(name)]);
  const words = (hex: string) => Array.from({ length: hex.length / 64 }, (_, i) => Uint8Array.from({ length: 32 }, (_, k) => Number.parseInt(hex.slice(i * 64 + k * 2, i * 64 + k * 2 + 2), 16)));
  const { SETTINGS } = await import("@/lib/zk/prove");
  try {
    return (await api.circuitVerify({ verificationKey: c.vk, publicInputs: words(publicInputs.map((x) => x.slice(2)).join("")), proof: words(proof.slice(2)), settings: SETTINGS })).verified;
  } catch {
    return false; // values that are not even points of the curve
  }
}

/** Frees the memory of the prover. */
export async function stopProver() {
  const e = engine;
  engine = null;
  circuits.clear();
  await (await e?.catch(() => null))?.api.destroy();
}
