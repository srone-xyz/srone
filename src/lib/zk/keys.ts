import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import { bigToBytes, fieldFrom48 } from "@/lib/zk/field";
import { innerOf, ownerOf } from "@/lib/zk/hash";

/*
 * One 32-byte seed from the browser's random generator is the whole account. HKDF-SHA-256 makes two things from it: the spending key
 * (a number for the circuit) and a key for blindings. Every blinding follows from a value that is public on chain (the salt of a deposit
 * or the first nullifier of a spend), so the seed alone finds every note again. Nothing else has to be kept or sent.
 */
const enc = new TextEncoder();
const SALT = enc.encode("srone/v1");

export type Keys = { spendKey: bigint; owner: bigint; blindKey: Uint8Array };
export type Purpose = "deposit" | "change" | "out" | "pad";

export const newSeed = () => crypto.getRandomValues(new Uint8Array(32));

export function keysFrom(seed: Uint8Array): Keys {
  if (seed.length !== 32) throw new Error("The seed must be 32 bytes.");
  const spendKey = fieldFrom48(hkdf(sha256, seed, SALT, enc.encode("spend"), 48));
  return { spendKey, owner: ownerOf(spendKey), blindKey: hkdf(sha256, seed, SALT, enc.encode("blind"), 32) };
}

/** `from` is public and never repeats for one purpose, so neither does the blinding. */
export function blindingFor(keys: Keys, purpose: Purpose, from: bigint): bigint {
  const label = enc.encode(`${purpose}/`);
  const info = new Uint8Array(label.length + 32);
  info.set(label);
  info.set(bigToBytes(from, 32), label.length);
  return fieldFrom48(hkdf(sha256, keys.blindKey, SALT, info, 48));
}

export const innerFor = (keys: Keys, purpose: Purpose, from: bigint) => innerOf(keys.owner, blindingFor(keys, purpose, from));
