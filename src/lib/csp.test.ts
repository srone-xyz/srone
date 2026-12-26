import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fixedCsp, pageCsp } from "./csp";

const rule = (csp: string, name: string) => csp.split("; ").find((x) => x.startsWith(`${name} `)) ?? "";

test("scripts of a page run only with the number of that one answer", () => {
  const s = rule(pageCsp("abc123"), "script-src");
  assert.match(s, /'nonce-abc123'/);
  assert.match(s, /'strict-dynamic'/);
  for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "blob:", "data:", "http"]) assert.ok(!s.includes(bad), bad);
  assert.match(rule(pageCsp("x"), "object-src"), /'none'/);
  assert.match(rule(pageCsp("x"), "base-uri"), /'none'/);
});

test("files, among them the workers of the prover, carry a rule without inline scripts too", () => {
  const s = rule(fixedCsp, "script-src");
  assert.equal(s, "script-src 'self' 'wasm-unsafe-eval'");
});

test("no page asks for an inline script without the number", () => {
  const files = readdirSync("src", { recursive: true }).map(String).filter((f) => f.endsWith(".tsx"));
  for (const f of files) for (const tag of readFileSync(`src/${f}`, "utf8").match(/<script\b[^]*?>/g) ?? []) assert.match(tag, /nonce=|application\/ld\+json/, `${f}: ${tag}`);
});
