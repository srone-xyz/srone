/* Reads the market once when the server starts, so that the first visitor does not wait for it. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getMarket } = await import("@/lib/server/market");
  void getMarket().catch(() => undefined);
}
