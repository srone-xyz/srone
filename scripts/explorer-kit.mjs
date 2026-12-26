#!/usr/bin/env node
// Writes a Blockscout verification kit: one standard JSON input per contract, VERIFY.txt, and after deployment the constructor arguments.
//   node scripts/explorer-kit.mjs --out <dir> [--deployed <file.json, the list verify-deployment reads>]
// Each JSON comes from the forge build info, reduced to the files that contract needs, with the library addresses filled in.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const arg = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : "");
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = `${(arg("--out") || here("../explorer")).replace(/\/$/, "")}/`;
const deployed = arg("--deployed") ? JSON.parse(readFileSync(arg("--deployed"), "utf8")) : null;
mkdirSync(out, { recursive: true });
const FORGE = process.env.FORGE ?? "forge";
const V = "src/verifiers/SroneSpendVerifier.sol";
const P = (n) => `../node_modules/poseidon-solidity/${n}.sol`;
// Constructor values that are not ours, as in src/config/contracts.ts: PoolManager, curve factory, instant factory.
const FIXED = ["0x8366a39cc670b4001a1121b8f6a443a643e40951", "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e", "0x134216de473810945cd63d6c874e7a5c42e64ced"];
const LIST = [["PoseidonT3", P("PoseidonT3")], ["PoseidonT4", P("PoseidonT4")], ["RelationsLib", V], ["ZKTranscriptLib", V], ["SroneSpendVerifier", V], ["SroneVault", "src/SroneVault.sol"]];
const word = (a) => a.slice(2).toLowerCase().padStart(64, "0");
const number = (n) => n.toString(16).padStart(64, "0");
const lines = ["SRONE verification kit (Robinhood Chain 4663) for Blockscout", "Compiler: v0.8.30+commit.73712a01, optimizer enabled, 200 runs, EVM version cancun, metadata bytecodeHash none, no CBOR", "Constructor arguments: only SroneVault has any", ""];
for (const [name, file] of LIST) {
  const text = execFileSync(FORGE, ["verify-contract", "--show-standard-json-input", "0x0000000000000000000000000000000000000001", `${file}:${name}`], { cwd: here("../contracts"), maxBuffer: 64 << 20 }).toString();
  const input = JSON.parse(text.slice(text.indexOf("{")));
  const key = Object.keys(input.sources).find((k) => k.endsWith(file.replace(/^(\.\.\/)+/, "")));
  if (!key) throw new Error(`${name}: ${file} is not in the compiler input`);
  if (deployed) {
    const libs = {};
    for (const k of Object.keys(input.sources)) {
      for (const n of ["PoseidonT3", "PoseidonT4"]) if (k.endsWith(`${n}.sol`)) libs[k] = { [n]: deployed[n].address };
      if (k.endsWith("SroneSpendVerifier.sol")) libs[k] = { RelationsLib: deployed.RelationsLib.address, ZKTranscriptLib: deployed.ZKTranscriptLib.address };
    }
    input.settings.libraries = libs;
  }
  writeFileSync(`${out}${name}.json`, JSON.stringify(input, null, 1));
  if (name === "SroneVault" && deployed) {
    const { owner, team } = deployed.setup;
    writeFileSync(`${out}${name}.args.txt`, [word(deployed.SroneSpendVerifier.address), ...FIXED.map(word), word(owner), number(192), number(team.length), ...team.map(word)].join(""));
  }
  lines.push(name, `  Address:              ${deployed ? deployed[name].address : "(after deployment, run again with --deployed)"}`, `  Contract (file:name): ${key}:${name}`, `  Standard JSON input:  ${name}.json`, `  License:              ${/Vault|Poseidon/.test(name) ? "MIT" : "Apache-2.0"}`, `  Constructor args:     ${name === "SroneVault" ? "SroneVault.args.txt" : "none"}`, "");
}
writeFileSync(`${out}VERIFY.txt`, lines.join("\n"));
console.log(`kit written to ${out}`);
