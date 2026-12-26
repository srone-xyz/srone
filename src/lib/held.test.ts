import assert from "node:assert/strict";
import { test } from "node:test";
import { MaybeSent, relayAnswer, stillOpen, type Held } from "./held";

const h = (p: Partial<Held> = {}): Held => ({ nullifiers: ["1", "2"], what: "withdraw", asset: "0x0", amount: 1n, hash: null, until: 1000, ...p });

test("a note is kept aside until it is spent or the transaction can never count", () => {
  assert.equal(stillOpen([h()], () => true, 900).length, 1);
  assert.equal(stillOpen([h()], () => true, 1060).length, 1, "clocks may differ");
  assert.equal(stillOpen([h()], () => true, 1121).length, 0);
  assert.equal(stillOpen([h()], (n) => n !== "2", 900).length, 0, "one of its notes was spent");
});

test("only a refusal in words means that nothing was sent", () => {
  const words = (x: string) => `(${x})`;
  assert.deepEqual(relayAnswer(true, { hash: "0x1" }, words), { hash: "0x1" });
  assert.throws(() => relayAnswer(false, { error: "Busy" }, words), (e) => !(e instanceof MaybeSent) && (e as Error).message === "(Busy)");
  for (const body of [null, "x", {}, { error: 5 }]) assert.throws(() => relayAnswer(false, body, words), MaybeSent);
  assert.throws(() => relayAnswer(true, null, words), MaybeSent);
  const hash = `0x${"ab".repeat(32)}`;
  assert.throws(() => relayAnswer(false, { error: "Sent", unsure: true, hash }, words), (e) => e instanceof MaybeSent && e.hash === hash && e.message === "Sent");
  assert.throws(() => relayAnswer(false, { error: "Sent", unsure: true, hash: "javascript:1" }, words), (e) => e instanceof MaybeSent && e.hash === null);
});
