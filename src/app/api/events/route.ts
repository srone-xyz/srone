import { allowPublic, tooMany } from "@/lib/guard";
import { bad, ok } from "@/lib/server/respond";
import { eventPage } from "@/lib/server/events";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* GET /api/events?from=n: the vault's public events from the n-th on. The same answer for everybody. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "events", 120, 3000))) return tooMany();
  const from = new URL(request.url).searchParams.get("from") ?? "0";
  if (!/^\d{1,8}$/.test(from)) return bad("from must be a number.");
  return ok(await eventPage(Number(from)), 0);
}
