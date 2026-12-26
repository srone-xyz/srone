"use client";

import { useEffect, useRef } from "react";
import { useCanvas } from "@/components/site/useCanvas";

/** A field of characters taken from real transaction hashes. They spell a word; near the pointer they change. */
export function HashWord({ hashes, word }: { hashes: string; word: string }) {
  const text = useRef(hashes);
  useEffect(() => {
    text.current = hashes;
  }, [hashes]);
  const ref = useCanvas(() => {
    const CW = 8;
    const CH = 11;
    const HEX = "0123456789abcdef";
    const tones = ["rgba(240,233,236,.17)", "#f78db1", "#ffffff"];
    const atlas = document.createElement("canvas");
    let [w, h, d, cols, rows] = [0, 0, 1, 0, 0];
    let mask = new Uint8Array(0);
    let heat = new Float32Array(0);
    let chars = new Uint8Array(0);
    let all = true;
    const put = (ctx: CanvasRenderingContext2D, i: number) => {
      const [x, y] = [(i % cols) * CW, Math.floor(i / cols) * CH];
      ctx.clearRect(x, y, CW, CH);
      const tone = heat[i] > 0.35 ? 2 : mask[i];
      ctx.drawImage(atlas, chars[i] * CW * d, tone * CH * d, CW * d, CH * d, x, y, CW, CH);
    };
    return {
      resize(width, height, dpr) {
        [w, h, d] = [width, height, dpr];
        cols = Math.max(1, Math.floor(w / CW));
        rows = Math.max(1, Math.floor(h / CH));
        const style = getComputedStyle(document.documentElement);
        atlas.width = Math.ceil(16 * CW * d);
        atlas.height = Math.ceil(3 * CH * d);
        const a = atlas.getContext("2d")!;
        a.scale(d, d);
        a.font = `500 10.5px ${style.getPropertyValue("--font-geist-mono") || "monospace"}`;
        a.textBaseline = "middle";
        tones.forEach((c, r) => {
          a.fillStyle = c;
          for (let i = 0; i < 16; i++) a.fillText(HEX[i], i * CW + 0.8, r * CH + CH / 2);
        });
        const m = document.createElement("canvas");
        m.width = cols;
        m.height = rows;
        const g = m.getContext("2d", { willReadFrequently: true })!;
        const family = style.getPropertyValue("--font-funnel") || "sans-serif";
        g.save();
        g.scale(1 / CW, 1 / CH);
        let size = 300;
        g.font = `700 ${size}px ${family}`;
        size = Math.min((size * w * 0.97) / g.measureText(word).width, h * 1.08);
        g.font = `700 ${size}px ${family}`;
        g.textAlign = "right";
        g.fillStyle = "#fff";
        g.fillText(word, w - 4, h * 0.5 + size * 0.33);
        g.restore();
        const px = g.getImageData(0, 0, cols, rows).data;
        mask = new Uint8Array(cols * rows);
        heat = new Float32Array(cols * rows);
        chars = new Uint8Array(cols * rows);
        const src = text.current || HEX;
        for (let i = 0; i < mask.length; i++) {
          mask[i] = px[i * 4 + 3] > 110 ? 1 : 0;
          chars[i] = Math.max(0, HEX.indexOf(src[i % src.length]));
        }
        all = true;
      },
      frame(ctx, _t, p) {
        if (all) {
          ctx.clearRect(0, 0, w, h);
          for (let i = 0; i < mask.length; i++) put(ctx, i);
          all = false;
        }
        const src = text.current || HEX;
        for (let k = 0; k < 90; k++) {
          const i = (Math.random() * mask.length) | 0;
          chars[i] = Math.max(0, HEX.indexOf(src[(Math.random() * src.length) | 0]));
          put(ctx, i);
        }
        if (p.inside) {
          const R = 78;
          for (let r = Math.max(0, Math.floor((p.y - R) / CH)); r <= Math.min(rows - 1, (p.y + R) / CH); r++)
            for (let c = Math.max(0, Math.floor((p.x - R) / CW)); c <= Math.min(cols - 1, (p.x + R) / CW); c++) {
              const q = 1 - Math.hypot(c * CW - p.x, r * CH - p.y) / R;
              if (q > 0) heat[r * cols + c] = Math.max(heat[r * cols + c], q);
            }
        }
        for (let i = 0; i < heat.length; i++)
          if (heat[i] > 0) {
            heat[i] = heat[i] < 0.04 ? 0 : heat[i] * 0.93;
            if (Math.random() < 0.3) chars[i] = (Math.random() * 16) | 0;
            put(ctx, i);
          }
      },
    };
  }, [word, Boolean(hashes)]);
  return <canvas ref={ref} aria-hidden="true" />;
}
