import { NextResponse, type NextRequest } from "next/server";
import { BRAND } from "@/config/brand";
import { pageCsp } from "@/lib/csp";

/*
 * Before every page: www answers with a redirect to the bare domain (the path is assigned, never parsed as a URL), and each answer gets
 * a fresh number that its scripts must carry (csp.ts). Next.js takes the number for its own scripts from the policy in the request.
 */
export function proxy(request: NextRequest) {
  if ((request.headers.get("host") ?? "").toLowerCase() === `www.${BRAND.domain}`) {
    const url = new URL(BRAND.url);
    url.pathname = request.nextUrl.pathname;
    url.search = request.nextUrl.search;
    return NextResponse.redirect(url, 308);
  }
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const csp = pageCsp(nonce);
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const answer = NextResponse.next({ request: { headers } });
  answer.headers.set("content-security-policy", csp);
  return answer;
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
