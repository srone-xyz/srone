// Minimal JSON-RPC client for the official Robinhood Chain RPC that resolves the host through DNS-over-HTTPS
// (this machine's ISP answers the RPC hostname with a hijacked address).
import https from "node:https";

const HOST = "rpc.mainnet.chain.robinhood.com";
let ips = null;
async function resolve() {
  if (ips) return ips;
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${HOST}&type=A`, { headers: { accept: "application/dns-json" } });
  const j = await r.json();
  ips = (j.Answer ?? []).filter((a) => a.type === 1).map((a) => a.data);
  if (!ips.length) throw new Error("DoH returned no A record");
  return ips;
}
let id = 0;
export async function rpc(method, params = []) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params });
  const j = JSON.parse(await rpcRaw(body));
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

/** POSTs a raw JSON-RPC body (single or batch) and returns the raw response text, with retries on network errors. */
export async function rpcRaw(body) {
  const [ip] = await resolve();
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const out = await new Promise((res, rej) => {
        const req = https.request(
          { host: ip, servername: HOST, path: "/", method: "POST", headers: { host: HOST, "content-type": "application/json", "content-length": Buffer.byteLength(body) }, timeout: 30000 },
          (r) => { let s = ""; r.on("data", (c) => (s += c)); r.on("end", () => res(s)); },
        );
        req.on("error", rej);
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.end(body);
      });
      // The public RPC answers with code 429 when it is asked too often. Wait and ask again.
      if (/"code":\s*429/.test(out.slice(0, 400)) && attempt < 7) throw new Error("too many requests");
      return out;
    } catch (e) {
      if (attempt === 7) throw e;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
}
export const call = (to, data, block = "latest") => rpc("eth_call", [{ to, data }, block]);
