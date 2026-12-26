import { BRAND, CHAIN, LOCK, TOKEN } from "@/config/brand";
import { POWERS, VAULT_ADDRESS } from "@/config/contracts";
import { PAGES } from "@/config/nav";
import { HIDES, LIMITS_TRUTH, NO_FEE, PRIVACY_LIMITS, RISK, STATUS, TOKEN_FEATURES } from "@/lib/copy";

export const dynamic = "force-static";
export function GET() {
  const text = `# ${BRAND.name}

> ${BRAND.description}

${STATUS()}
${RISK}
${HIDES}
${LIMITS_TRUTH}
${NO_FEE}

- Chain: ${CHAIN.name} (id ${CHAIN.id})
- Vault: ${VAULT_ADDRESS || "not deployed"}
- ${BRAND.symbol} token: ${TOKEN.isLive ? BRAND.ca : "not launched, no address yet"}${LOCK.live ? `\n- Token lock: ${LOCK.amount} ${BRAND.symbol} (${LOCK.share} of the supply) until ${LOCK.until}, ${LOCK.proof}` : ""}

## What stays visible
${PRIVACY_LIMITS.map((p) => `- ${p.title}: ${p.body}`).join("\n")}

## Who can do what
${POWERS.map((p) => `- ${p.who}: ${p.can}`).join("\n")}

## Token features (Concept, none exists yet)
${TOKEN_FEATURES.map((f) => `- ${f}`).join("\n")}

## Pages
${PAGES.map((p) => `- ${BRAND.url}${p === "/" ? "" : p}`).join("\n")}
- ${BRAND.url}/api/proof
`;
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
