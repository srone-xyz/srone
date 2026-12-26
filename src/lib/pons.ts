import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi } from "viem";

/* What the site reads of Pons and of Uniswap v4. Shared by the server and tests. */
export const PONS_ABI = parseAbi([
  "struct LaunchedToken { address token; address curve; address deployer; address creatorFeeRecipient; address pairToken; uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; uint16 creatorTaxBps; bool buybackEnabled; uint8 phase; uint256 sweptQuote; uint256 sweptTokens; uint256 sweptAt; bool exists; }",
  "function getLaunchedToken(address token) view returns (LaunchedToken)",
  "function hookOf(address token) view returns (address)",
]);
export const CURVE_ABI = parseAbi(["function realQuoteReserve() view returns (uint256)", "function getReserves() view returns (uint256 quoteReserve, uint256 tokenReserve)", "function readyToGraduate() view returns (bool)"]);
export const ERC20_ABI = parseAbi(["function symbol() view returns (string)", "function name() view returns (string)", "function decimals() view returns (uint8)", "function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
export const QUOTER_ABI = parseAbi([
  "struct Key { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct Params { Key poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(Params params) returns (uint256 amountOut, uint256 gasEstimate)",
]);
export const TOPICS = {
  swap: "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
  transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
  curveLaunch: "0x8d4aad4953d0ca700d468f3753aa14432d1b35b43ec6409f051fb6aa43a89607",
  curveBuy: "0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455",
  curveSell: "0x8113d738abdcb6b38357e9d53a54a7157861a09031b453651f0fe7fe151f59df",
  instantLaunch: "0x842c5bda411a0e2bd89d5c6ff6127908991b5ace838b8ffea29341800846f331",
} as const;

export type Hex = `0x${string}`;
export type Launch = { token: string; deployer: string; pairToken: string; poolFee: number; tickSpacing: number; creatorTaxBps: number; phase: number; exists: boolean; curve?: string; graduationThreshold?: bigint };
export type PoolKey = { currency0: Hex; currency1: Hex; fee: number; tickSpacing: number; hooks: Hex };
const ZERO: Hex = "0x0000000000000000000000000000000000000000";

export const word = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
export const encodeCall = (abi: readonly unknown[], functionName: string, args: readonly unknown[] = []) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
export function decodeCall<T>(abi: readonly unknown[], functionName: string, data: unknown): T | null {
  try {
    return typeof data === "string" && data.length > 2 ? (decodeFunctionResult({ abi, functionName, data: data as Hex } as never) as T) : null;
  } catch {
    return null;
  }
}

/** The same rule as `poolOf` in the vault: null when the vault would refuse the token. */
export function keyFrom(token: string, launch: Launch | null, hook: string | null): PoolKey | null {
  if (!launch?.exists || launch.token.toLowerCase() !== token.toLowerCase() || launch.pairToken !== ZERO || launch.phase !== 2 || !hook || hook === ZERO) return null;
  return { currency0: ZERO, currency1: token.toLowerCase() as Hex, fee: launch.poolFee, tickSpacing: launch.tickSpacing, hooks: hook.toLowerCase() as Hex };
}
/** The bonding curve of a launch that still trades there against ETH, or null. */
export const curveOf = (launch: Launch | null): { address: Hex; goal: bigint } | null =>
  launch?.exists && launch.phase === 0 && launch.pairToken === ZERO && launch.curve && launch.curve !== ZERO && launch.graduationThreshold ? { address: launch.curve.toLowerCase() as Hex, goal: launch.graduationThreshold } : null;
export type Curve = { raised: number; goal: number; /** Sold out: the pool is being opened. */ full: boolean };
/** How far a curve is. Null when it did not answer in full, so that no number is made up. */
export function readCurve(goal: bigint, real: bigint | null, reserves: readonly [bigint, bigint] | null, full: boolean | null): { curve: Curve; price: number } | null {
  if (real === null || full === null || !reserves || reserves[1] === 0n || goal === 0n) return null;
  return { curve: { raised: Number(real) / 1e18, goal: Number(goal) / 1e18, full }, price: Number(reserves[0]) / Number(reserves[1]) };
}
/** Why the vault would refuse it, in words. */
export function whyNot(launch: Launch | null): string {
  if (!launch?.exists) return "Pons did not launch this token.";
  if (launch.pairToken !== ZERO) return "This launch is not priced in ETH.";
  return launch.phase === 2 ? "Its pool could not be found." : "This token is still on its bonding curve.";
}

const a = (type: string) => ({ type });
export const poolId = (k: PoolKey) => keccak256(encodeAbiParameters([a("address"), a("address"), a("uint24"), a("int24"), a("address")], [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks] as never));

export type Swap = { block: number; tx: string; eth: number; tokens: number; buy: boolean; price: number };
const signed = (w: string) => BigInt.asIntN(256, BigInt(`0x${w}`));
/** One Swap event of the PoolManager. Currency 0 is ETH. Negative amounts were paid by the trader. Price is ETH for one token. */
export function readSwap(l: { data: string; blockNumber: string; transactionHash: string }): Swap | null {
  const w = l.data.slice(2).match(/.{64}/g);
  if (!w || w.length < 6) return null;
  const eth = Number(signed(w[0])) / 1e18;
  const root = Number(BigInt(`0x${w[2]}`)) / 2 ** 96;
  if (!(root > 0)) return null;
  return { block: Number(BigInt(l.blockNumber)), tx: l.transactionHash, eth: Math.abs(eth), tokens: Math.abs(Number(signed(w[1])) / 1e18), buy: eth < 0, price: 1 / (root * root) };
}

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
/** Candles from single trades. `timeOf` turns a block into seconds. */
export function candles(swaps: Swap[], timeOf: (block: number) => number, step: number): Candle[] {
  const out: Candle[] = [];
  for (const s of swaps) {
    const t = Math.floor(timeOf(s.block) / step) * step;
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, s.price);
      last.l = Math.min(last.l, s.price);
      last.c = s.price;
      last.v += s.eth;
    } else {
      const o = last?.c ?? s.price;
      out.push({ t, o, h: Math.max(o, s.price), l: Math.min(o, s.price), c: s.price, v: s.eth });
    }
  }
  return out;
}

/**
 * Names come from strangers. Everything that cannot be seen is dropped (control, direction, fillers, variation marks), piled-up accents too,
 * any run of spaces becomes one, and the length is capped by whole characters. The result is what is shown and what is judged.
 */
export const cleanName = (s: string | null, max = 24) =>
  Array.from((s ?? "").slice(0, 400).normalize("NFC").replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800\uffa0]/gu, "").replace(/\p{Z}+/gu, " ").replace(/(\p{M})\p{M}+/gu, "$1").trim())
    .slice(0, max)
    .join("")
    .trim();
