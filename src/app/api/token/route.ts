import { isAddress } from "@/config/brand";
import { allowPublic, tooMany } from "@/lib/guard";
import { RANGES, tokenView, type Range } from "@/lib/server/market";
import { publicError } from "@/lib/server/public-error";
import { bad, fail, ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* GET /api/token?address=0x…&range=1h|6h|1d: facts, candles and last trades of one token. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "token", 90, 1800))) return tooMany();
  const q = new URL(request.url).searchParams;
  const address = q.get("address") ?? "";
  const range = q.get("range") ?? "1h";
  if (!isAddress(address)) return bad("address must be 0x and 40 characters.");
  if (!Object.hasOwn(RANGES, range)) return bad("range must be 1h, 6h or 1d.");
  try {
    const v = await tokenView(address, range as Range);
    return v ? ok(v, 5) : fail(new Error("no answer"));
  } catch (e) {
    publicError("token", e);
    return fail(e);
  }
}
