import { ASSETS } from "@/config/assets";
import { BRAND, CHAIN, TOKEN } from "@/config/brand";

/* Facts about the token for lists and wallets. Unknown values are empty strings. */
export const dynamic = "force-static";
export const GET = () => Response.json({ name: BRAND.name, symbol: BRAND.ticker, description: BRAND.description, image: ASSETS.icon ? `${BRAND.url}${ASSETS.icon}` : "", website: BRAND.url, x: BRAND.x, github: BRAND.github, chainId: CHAIN.id, address: TOKEN.isLive ? BRAND.ca : "" }, { headers: { "access-control-allow-origin": "*" } });
