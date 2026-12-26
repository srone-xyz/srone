import assert from "node:assert/strict";
import { test } from "node:test";
import { createVault, lockSeed, openBox, readBox, weakPassword } from "./vault";
import { keysFrom, newSeed } from "./zk/keys";

test("the key file opens with its password only, and gives the same key", async () => {
  const seed = newSeed();
  const box = readBox(JSON.stringify(await lockSeed(seed, "a long enough phrase 7")))!;
  assert.deepEqual(await openBox(box, "a long enough phrase 7"), seed);
  assert.equal(await openBox(box, "a long enough phrase 8"), null);
  assert.equal(await openBox({ ...box, data: `0x${"00".repeat(48)}` as `0x${string}` }, "a long enough phrase 7"), null);
  assert.equal(await openBox({ ...box, rounds: box.rounds + 1 }, "a long enough phrase 7"), null);
  assert.equal(readBox("{}"), null);
  assert.equal(readBox(JSON.stringify({ ...box, rounds: 5 })), null);
  assert.ok(!JSON.stringify(box).includes(Buffer.from(seed).toString("hex")));
});

test("a weak password makes no key", async () => {
  assert.ok(weakPassword("short"));
  await assert.rejects(createVault("short"));
  const v = await createVault("another good phrase 42");
  assert.equal(v.keys.owner, keysFrom(v.seed).owner);
});
