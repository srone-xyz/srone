/*
 * Content-Security-Policy. This site handles keys to money, so no script runs that this server did not send in the same answer: every
 * page carries a fresh number (nonce, set in proxy.ts), and an inline script without it is refused. All pages have it, not only those with a
 * key, because the browser keeps the policy of the first page while the visitor moves through the site. The price is that pages are
 * rendered on each request.
 *
 * connect-src lists every host the browser talks to: this site and the chain's public RPCs (reads that name a wallet go there directly).
 * "blob:" is for the prover's program, which is handed over after its checksum was compared. 'wasm-unsafe-eval' lets it run as
 * WebAssembly; plain eval stays forbidden. Installed wallets announce their icon as a data: address (EIP-6963); no picture comes
 * from another host, and nothing is framed.
 */
const origin = (u?: string) => {
  try {
    return u ? new URL(u).origin : "";
  } catch {
    return "";
  }
};
const own = process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL;
const connect = [
  "'self'",
  "blob:",
  "data:",
  "https://rpc.mainnet.chain.robinhood.com",
  "https://robinhood-rpc.publicnode.com",
  "https://robinhood.drpc.org",
  origin(own),
  origin(own?.replace("127.0.0.1", "localhost")), // the second name of a local test chain
]
  .filter((v, i, all) => v && all.indexOf(v) === i)
  .join(" ");

const policy = (scripts: string) =>
  [
    "default-src 'self'",
    `script-src ${scripts} 'wasm-unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect}`,
    "frame-src 'none'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

export const pageCsp = (nonce: string) => policy(`'self' 'nonce-${nonce}' 'strict-dynamic'`);
/** For static files. A worker follows the policy that came with its own file. */
export const fixedCsp = policy("'self'");
