import { NextResponse } from "next/server";
import { allowPublic, readBody, tooLarge, tooMany } from "@/lib/guard";
import { visitorOf } from "@/lib/netkey";
import { publicError } from "@/lib/server/public-error";
import { Refused, Unsure, relay, relayStatus } from "@/lib/server/relayer";
import { ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* GET /api/relay: is the relayer on, what it charges, and the running rounds of shared exits. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "relay-status", 120, 2400))) return tooMany();
  return ok(await relayStatus(), 0);
}

/* POST /api/relay: one finished transaction. What it may contain is decided in src/lib/relayrules.ts. */
export async function POST(request: Request) {
  if (!(await allowPublic(getStore(), request, "relay", 10, 60))) return tooMany();
  const b = await readBody<unknown>(request, 40_000);
  if (!b.ok) return b.tooLarge ? tooLarge() : NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  try {
    return NextResponse.json(await relay(b.value, visitorOf(request)), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof Unsure) return NextResponse.json({ error: e.message, unsure: true, hash: e.hash }, { status: 422, headers: { "cache-control": "no-store" } });
    if (e instanceof Refused) return NextResponse.json({ error: e.message }, { status: 422 });
    // Whatever goes wrong after sending arrives here as Unsure, so this is always from before.
    publicError("relay", e);
    return NextResponse.json({ error: "The relayer cannot reach the chain right now. It sent nothing. Try again in a moment, or withdraw with any wallet." }, { status: 503 });
  }
}
