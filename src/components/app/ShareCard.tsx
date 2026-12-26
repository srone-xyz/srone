"use client";

import { useEffect, useRef, useState } from "react";
import { ASSETS } from "@/config/assets";
import { BRAND, shortAddress } from "@/config/brand";
import { hourText, postText, summary, type Day } from "@/lib/deals";

const [W, H] = [1200, 675];
const [INK, PINK, GLASS] = ["#1a0f14", "#f78db1", "#f0e9ec"];

/** Drawn in this browser. Nothing about the wallet leaves it for the picture. */
async function draw(canvas: HTMLCanvasElement, day: Day, address: string | null) {
  const css = getComputedStyle(document.documentElement);
  const font = (name: string, size: number, weight: number) => `${weight} ${size}px ${css.getPropertyValue(name).trim() || "system-ui"}, system-ui, sans-serif`;
  const [display, text] = ["--font-funnel", "--font-geist"];
  const mark = new Image();
  mark.src = ASSETS.light;
  await Promise.allSettled([mark.decode(), document.fonts.load(font(display, 60, 600)), document.fonts.load(font(text, 24, 500))]);
  const c = canvas.getContext("2d");
  if (!c) return;
  c.clearRect(0, 0, W, H);
  c.fillStyle = INK;
  c.fillRect(0, 0, W, H);
  const glow = c.createRadialGradient(980, 640, 0, 980, 640, 620);
  glow.addColorStop(0, "rgba(247,141,177,.42)");
  glow.addColorStop(1, "rgba(247,141,177,0)");
  c.fillStyle = glow;
  c.fillRect(0, 0, W, H);
  const write = (s: string, x: number, y: number, f: string, color: string, room = W - 128) => {
    c.font = f;
    c.fillStyle = color;
    c.fillText(s, x, y, room);
  };
  if (mark.naturalWidth) c.drawImage(mark, 64, 48, 52, 52);
  write(BRAND.name, 130, 87, font(display, 36, 650), "#fff");
  c.textAlign = "right";
  write(address ? shortAddress(address, 8, 6) : "Address hidden", W - 64, 85, font(text, 24, 550), PINK);
  c.textAlign = "left";
  write("What this wallet", 64, 208, font(display, 76, 600), "#fff");
  write("told everybody.", 64, 284, font(display, 76, 600), "#fff");
  const more = day.cut ? "+" : "";
  const facts: [string, string][] = [[`${day.deals.length}${more}`, "trades signed"], [`${day.tokens}${more}`, "tokens traded"], [`${day.partners}${more}`, "addresses dealt with"], [day.busiest === null ? `${day.moves}${more}` : hourText(day.busiest), day.busiest === null ? "token movements" : "busiest hour"]];
  facts.forEach(([n, l], i) => {
    const x = 64 + i * 272;
    c.fillStyle = "rgba(240,233,236,.28)";
    c.fillRect(x, 336, 248, 1.5);
    write(n, x, 396, font(display, 46, 600), "#fff", 248);
    write(l, x, 430, font(text, 22, 500), GLASS, 248);
  });
  if (day.hours) {
    const max = Math.max(1, ...day.hours);
    c.fillStyle = PINK;
    day.hours.forEach((n, h) => {
      const tall = Math.max(4, (n / max) * 96);
      c.fillRect(64 + h * 44.8, 568 - tall, 38, tall);
    });
  }
  const date = new Date(day.to * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  write(`Read from Robinhood Chain, ${day.hoursRead} hours up to ${date}`, 64, 624, font(text, 22, 500), GLASS, 720);
  c.textAlign = "right";
  write(`${BRAND.domain}/exposure`, W - 64, 624, font(text, 24, 650), "#fff", 330);
  c.textAlign = "left";
}

export function ShareCard({ day, address }: { day: Day; address: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (ref.current) void draw(ref.current, day, open ? address : null).catch(() => setError("The picture could not be drawn in this browser."));
  }, [day, address, open]);
  const save = () =>
    ref.current?.toBlob((blob) => {
      if (!blob) return setError("The picture could not be saved in this browser.");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "srone-exposure.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, "image/png");
  const post = `https://x.com/intent/post?${new URLSearchParams({ text: postText(day), url: `${BRAND.url}/exposure` })}`;
  return (
    <div className="sv-card sv-stack sv-share" data-testid="share">
      <h2>Share it</h2>
      <canvas ref={ref} width={W} height={H} role="img" aria-label={`Picture to share. ${summary(day)} ${open ? "With the address." : "Address hidden."}`} />
      <label className="sv-check"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /><span>Show the address on the picture</span></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="sv-btn" onClick={save}>Download picture</button>
        <a className="sv-btn-line" href={post} target="_blank" rel="noreferrer">Write a post on X</a>
      </div>
      <p className="text-[14px] text-soft">Made in your browser and stored nowhere. Add the picture to the post yourself. Even without the address, the numbers can help somebody find the wallet.</p>
      {error ? <p className="sv-note bad" role="alert">{error}</p> : null}
    </div>
  );
}
