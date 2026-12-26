/* Amounts of ETH and of tokens. Every token Pons launches has 18 decimals. Always bigint. */
const UNIT = 10n ** 18n;

/** A comma is refused on purpose: it means different things in different places. */
export function parseAmount(text: string): bigint | null {
  const t = text.trim();
  if (!/^\d{1,15}(\.\d{1,18})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  return BigInt(whole) * UNIT + BigInt(frac.padEnd(18, "0"));
}

/** Rounded down to `digits` places, or to four significant digits when it is smaller than that. Never shows a real amount as 0. */
export function showAmount(n: bigint | string, digits = 5): string {
  const v = BigInt(n);
  const all = (v % UNIT).toString().padStart(18, "0");
  const lead = all.search(/[1-9]/);
  const places = v < UNIT && lead >= digits ? Math.min(18, lead + 4) : digits;
  const frac = all.slice(0, places).replace(/0+$/, "");
  const whole = (v / UNIT).toString().replace(/\B(?=(\d{3})+$)/g, ",");
  return frac ? `${whole}.${frac}` : whole;
}
/** Every digit, for forms. */
export const exact = (n: bigint) => {
  const frac = (n % UNIT).toString().padStart(18, "0").replace(/0+$/, "");
  return frac ? `${n / UNIT}.${frac}` : (n / UNIT).toString();
};

/** 1.2M, 34.5K: for lists. */
export function compact(n: number): string {
  if (!Number.isFinite(n)) return "?";
  const units: [number, string][] = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [u, s] of units) if (Math.abs(n) >= u) return `${(n / u).toFixed(n / u >= 100 ? 0 : 1)}${s}`;
  return n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n === 0 ? "0" : n.toPrecision(3);
}

/** A price in dollars with its zeros counted: 0.0000521 -> { zeros: 4, digits: "521" }. */
export function smallPrice(p: number): { text: string; zeros: number; digits: string } {
  if (!(p > 0)) return { text: "?", zeros: 0, digits: "" };
  if (p >= 0.01) return { text: p >= 1000 ? p.toLocaleString("en-US", { maximumFractionDigits: 0 }) : p.toPrecision(4), zeros: 0, digits: "" };
  const [m, e] = p.toExponential(2).split("e-");
  return { text: "", zeros: Number(e) - 1, digits: m.replace(".", "") };
}
