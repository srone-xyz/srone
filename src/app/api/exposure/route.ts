import { NextResponse } from "next/server";
import { isAddress } from "@/config/brand";
import { allowPublic, badBody, readJson, tooMany } from "@/lib/guard";
import { STEPS, exampleWallets, exposure } from "@/lib/server/exposure";
import { classify, publicError } from "@/lib/server/public-error";
import { fail, ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const once = (v: unknown) => NextResponse.json(v, { headers: { "cache-control": "no-store" } });

/* GET: up to three wallets from the newest trades, as examples. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "exposure-list", 30, 600))) return tooMany();
  try {
    const { list, looking } = await exampleWallets();
    return ok({ steps: STEPS, examples: list, looking }, list.length ? 30 : 0);
  } catch (e) {
    publicError("examples", e);
    return fail(e);
  }
}

/* POST { address, step, head }: one part of the last day. In the body, so that the address does not end up in an access log. */
export async function POST(request: Request) {
  if (!(await allowPublic(getStore(), request, "exposure", 24, 240))) return tooMany();
  const b = await readJson<{ address?: unknown; step?: unknown; head?: unknown }>(request, 300);
  if (!b || typeof b.address !== "string" || !isAddress(b.address) || !Number.isInteger(b.step) || Number(b.step) < 0 || Number(b.step) >= STEPS) return badBody();
  const head = Number.isInteger(b.head) && Number(b.head) > 0 ? Number(b.head) : null;
  try {
    return once(await exposure(b.address, Number(b.step), head));
  } catch (e) {
    // Not logged with its cause: the cause could name the address.
    const kind = classify(e);
    publicError("exposure", kind);
    return fail(new Error(kind));
  }
}
