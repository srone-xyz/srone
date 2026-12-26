#!/usr/bin/env node
// Makes the icons and the share image.
//   node scripts/make-assets.mjs                                          placeholders, drawn from the same shapes as components/site/Mark.tsx
//   node scripts/make-assets.mjs <mark.png, transparent> <avatar, square> <banner, 3:1>     the owner's artwork, not redrawn or recoloured
// The artwork is light, so the small icons keep the avatar's dark ground. Prints OG_V for src/lib/seo.ts; raise ICON_V there by hand.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const [mark, avatar, banner] = process.argv.slice(2);
if (mark && !banner) {
  console.error("usage: node scripts/make-assets.mjs [<mark.png> <avatar> <banner>]");
  process.exit(2);
}
const p = (x) => fileURLToPath(new URL(`../${x}`, import.meta.url));
const NONE = { r: 0, g: 0, b: 0, alpha: 0 };
const at = [12, 39, 66];
const shapes = at.flatMap((y, r) => at.map((x, c) => `<rect x="${x}" y="${y}" width="22" height="22" rx="5" fill="${r === 2 && c === 1 ? "#f78db1" : "#f0e9ec"}"/>`)).join("");
const drawn = (size, round) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><rect width="100" height="100" rx="${round}" fill="#1a0f14"/>${shapes}</svg>`);
mkdirSync(p("public/images"), { recursive: true });

async function tile(size, round) {
  if (!mark) return sharp(drawn(size, round)).png().toBuffer();
  // The middle of the avatar, so that the mark still reads at 16 pixels.
  const { width = 0 } = await sharp(avatar).metadata();
  const cut = Math.round(width * 0.68);
  const off = Math.round((width - cut) / 2);
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${(size * round) / 100}"/></svg>`);
  const art = await sharp(avatar).extract({ left: off, top: off, width: cut, height: cut }).resize(size, size).png().toBuffer();
  return sharp(art).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
}
if (mark) {
  await sharp(await tile(192, 24)).webp({ lossless: true }).toFile(p("public/images/srone-mark.webp"));
  await sharp(mark).resize(512, 512, { fit: "contain", background: NONE }).webp({ lossless: true }).toFile(p("public/images/srone-mark-light.webp"));
}
writeFileSync(p("src/app/icon.png"), await tile(192, 24));
await sharp(avatar ?? drawn(180, 0)).resize(180, 180).png().toFile(p("src/app/apple-icon.png"));
await sharp(avatar ?? drawn(512, 0)).resize(512, 512).png().toFile(p("public/icon-512.png"));

const sizes = [16, 32, 48];
const pngs = await Promise.all(sizes.map((s) => tile(s, 24)));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((s, i) => {
  const o = 6 + 16 * i;
  head.writeUInt8(s, o);
  head.writeUInt8(s, o + 1);
  head.writeUInt16LE(1, o + 4);
  head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(pngs[i].length, o + 8);
  head.writeUInt32LE(offset, o + 12);
  offset += pngs[i].length;
});
writeFileSync(p("src/app/favicon.ico"), Buffer.concat([head, ...pngs]));

const font = readFileSync(p("src/fonts/funnel-display-latin-wght.woff2")).toString("base64");
const card = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><style>@font-face{font-family:F;src:url(data:font/woff2;base64,${font})}text{font-family:F,'Funnel Display','Helvetica Neue',Arial,sans-serif;font-weight:600}</style><rect width="1200" height="630" fill="#1a0f14"/><g transform="translate(-170 -190) scale(6.4)"><rect width="100" height="100" rx="24" fill="#2b1a22"/>${shapes}</g><text x="1130" y="410" text-anchor="end" font-size="98" letter-spacing="-5" fill="#fff">See the trade.</text><text x="1130" y="508" text-anchor="end" font-size="98" letter-spacing="-5" fill="#f78db1">Not the trader.</text><text x="1130" y="112" text-anchor="end" font-size="46" letter-spacing="-1" fill="#f0e9ec">SRONE</text></svg>`);
await (banner ? sharp(banner).resize(1200, 630, { fit: "cover" }) : sharp(card)).jpeg({ quality: 92 }).toFile(p("src/app/opengraph-image.jpg"));
console.log(createHash("sha256").update(readFileSync(p("src/app/opengraph-image.jpg"))).digest("hex").slice(0, 8));
