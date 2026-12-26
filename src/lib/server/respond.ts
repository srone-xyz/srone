import "server-only";
import { NextResponse } from "next/server";

/* JSON answers for the read routes: bigints as decimal strings, CDN caching for 10 s (the owner pays per request). */

const replacer = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export function ok(value: unknown, sMaxAge = 10) {
  return new NextResponse(JSON.stringify(value, replacer), {
    headers: { "content-type": "application/json", "cache-control": `public, max-age=0, s-maxage=${sMaxAge}, stale-while-revalidate=30` },
  });
}

export function fail(e: unknown, status = 503) {
  const m = e instanceof Error ? e.message : String(e ?? "");
  const busy = /429|busy|too many/i.test(m);
  // `busy` tells the page that the same request will work a little later, so that it asks again by itself.
  return NextResponse.json({ error: busy ? "The chain's RPC is busy." : "The chain could not be reached.", busy }, { status, headers: { "cache-control": "no-store", ...(busy ? { "retry-after": "5" } : {}) } });
}

export const bad = (error: string) => NextResponse.json({ error }, { status: 400, headers: { "cache-control": "no-store" } });
