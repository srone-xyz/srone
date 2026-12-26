import { isAddress } from "@/config/brand";
import { allowPublic, tooMany } from "@/lib/guard";
import { publicError } from "@/lib/server/public-error";
import { quote, tokenFacts } from "@/lib/server/market";
import { bad, fail, ok } from "@/lib/server/respond";
import { getStore } from "@/lib/server/store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/* GET /api/quote?token=0x…&side=buy|sell&amount=<smallest unit>: what the pool pays right now, from Uniswap's quoter. */
export async function GET(request: Request) {
  if (!(await allowPublic(getStore(), request, "quote", 120, 2400))) return tooMany();
  const q = new URL(request.url).searchParams;
  const [token, side, amount] = [q.get("token") ?? "", q.get("side"), q.get("amount") ?? ""];
  if (!isAddress(token) || (side !== "buy" && side !== "sell") || !/^[1-9]\d{0,33}$/.test(amount)) return bad("token, side and amount are needed.");
  try {
    const f = await tokenFacts(token);
    if (!f) return fail(new Error("no answer"));
    if (!f.key) return ok({ out: null, why: f.refused }, 0);
    const out = await quote(f.key, side === "buy", BigInt(amount));
    return ok({ out: out?.toString() ?? null, why: out ? null : "The pool gives no price for this amount." }, 0);
  } catch (e) {
    if (e instanceof Error && "revert" in e && e.revert) return ok({ out: null, why: "The pool cannot fill this amount." }, 0);
    publicError("quote", e);
    return fail(e);
  }
}
