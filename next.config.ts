import type { NextConfig } from "next";
import { fixedCsp } from "./src/lib/csp";

const nextConfig: NextConfig = {
  // Next writes agent instruction files at the repo root unless this is off.
  // The public repository carries no Markdown but its README.
  agentRules: false,
  poweredByHeader: false,
  // Put metadata in <head> for every client, so titles, canonicals and share
  // cards are in the first HTML any crawler or link previewer reads.
  htmlLimitedBots: /.*/,
  // Every picture is a finished .webp shown with <img>, so the image optimizer route is not needed.
  images: { unoptimized: true },
  // Self-contained server for the Docker image (the Dockerfile sets this). Everywhere else `next start` serves the normal build.
  output: process.env.BUILD_STANDALONE === "1" ? "standalone" : undefined,
  // Lets a second build (local end-to-end tests) live next to the production one.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // The forge tests are not part of the site bundle.
  outputFileTracingExcludes: { "*": ["contracts/**", "circuits/**"] },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Both let the prover use several threads (shared memory). Where a browser does not know "credentialless", it proves on one.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
          // The page makes keys to money, so a browser that came once never asks over plain http again. This host only, for a year.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      // Pages get a stricter policy with a fresh number from src/proxy.ts. Two policies on one answer would both count, so files get theirs here.
      { source: "/_next/static/:path*", headers: [{ key: "Content-Security-Policy", value: fixedCsp }] },
      // The prover files are pinned by sha256 in src/lib/zk/files.json and requested with that hash in the address.
      { source: "/zk/:path*", has: [{ type: "query", key: "v" }], headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;
