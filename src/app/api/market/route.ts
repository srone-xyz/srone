import { allowPublic, tooMany } from "@/lib/guard";
import { getMarket } from "@/lib/server/market";
import { publicError } from "@/lib/server/public-error";
import { fail, ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* GET /api/market: Pons tokens that traded in the last quarter of an hour, busiest first. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "market", 60, 1200))) return tooMany();
  try {
    return ok(await getMarket(), 8);
  } catch (e) {
    publicError("market", e);
    return fail(e);
  }
}
