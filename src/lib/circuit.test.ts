import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import manifest from "./zk/files.json";

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
type Param = { name: string; visibility: string; type: { kind: string; length?: number } };

/* `context` ties a proof to one transaction: receiver, fee, token, deadline. No rule of the circuit uses it; it counts only because it is a
 * public input, which the verifier feeds into the check. If it left that list, a proof could be reused with another receiver. */
test("context is a public input of the circuit, at the place where the vault puts it", () => {
  const { abi } = JSON.parse(read("public/zk/spend.json")) as { abi: { parameters: Param[] } };
  const open = abi.parameters.filter((p) => p.visibility === "public").flatMap((p) => (p.type.kind === "array" ? Array.from({ length: p.type.length! }, (_, i) => `${p.name}${i}`) : [p.name]));
  assert.deepEqual(open, ["root", "asset", "amount_out", "context", "nullifiers0", "nullifiers1", "change", "inner"]);
  assert.match(read("circuits/spend/src/main.nr"), /^\s*context: pub Field,$/m);
  assert.match(read("contracts/src/SroneVault.sol"), /inputs\[3\] = bytes32\(uint256\(details\) % P\);/);
  // The verifier counts 8 values of a proof's transaction and 8 of its own.
  assert.match(read("contracts/src/verifiers/SroneSpendVerifier.sol"), /NUMBER_OF_PUBLIC_INPUTS = 16;/);
});

test("the files of the prover are the pinned ones, the program included", () => {
  for (const [name, f] of Object.entries(manifest.files)) {
    const data = readFileSync(new URL(`../../public/zk/${name}`, import.meta.url));
    assert.equal(createHash("sha256").update(data).digest("hex"), f.sha256, name);
    assert.equal(data.length, f.bytes, name);
  }
  assert.ok("bb.wasm.gz" in manifest.files && "bb-threads.wasm.gz" in manifest.files);
});
