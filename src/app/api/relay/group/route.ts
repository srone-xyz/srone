import { NextResponse } from "next/server";
import { allowPublic, readBody, tooLarge, tooMany } from "@/lib/guard";
import { visitorOf } from "@/lib/netkey";
import { readJoin } from "@/lib/relayrules";
import { publicError } from "@/lib/server/public-error";
import { Refused, joinRound } from "@/lib/server/relayer";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* POST /api/relay/group: one withdrawal for the running round of a shared exit. */
export async function POST(request: Request) {
  if (!(await allowPublic(getStore(), request, "relay-group", 10, 60))) return tooMany();
  const b = await readBody<unknown>(request, 40_000);
  if (!b.ok) return b.tooLarge ? tooLarge() : NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  const e = readJoin(b.value);
  if (!e) return NextResponse.json({ error: "This is not a finished withdrawal." }, { status: 400 });
  try {
    return NextResponse.json(await joinRound(e, visitorOf(request)), { headers: { "cache-control": "no-store" } });
  } catch (x) {
    if (x instanceof Refused) return NextResponse.json({ error: x.message }, { status: 422 });
    publicError("relay group", x);
    return NextResponse.json({ error: "The relayer could not take this. Your note is untouched." }, { status: 503 });
  }
}
