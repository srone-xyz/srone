"use client";

import { BRAND } from "@/config/brand";
import { useCanvas } from "@/components/site/useCanvas";

/** The name behind ribbed glass. Each rib bends the word a little, and more near the pointer. */
export function GlassWord() {
  const ref = useCanvas(() => {
    const art = document.createElement("canvas");
    let [w, h, d] = [0, 0, 1];
    let px = -1;
    let force = 0;
    return {
      resize(width, height, dpr) {
        [w, h, d] = [width, height, dpr];
        art.width = Math.max(1, Math.round(w * d));
        art.height = Math.max(1, Math.round(h * d));
        const a = art.getContext("2d")!;
        a.scale(d, d);
        const family = getComputedStyle(document.documentElement).getPropertyValue("--font-funnel") || "sans-serif";
        let size = 400;
        a.font = `700 ${size}px ${family}`;
        size = Math.min((size * w * 0.84) / a.measureText(BRAND.name).width, h * 0.62);
        a.font = `700 ${size}px ${family}`;
        a.textAlign = "center";
        a.fillStyle = "#f78db1";
        a.fillText(BRAND.name, w / 2, h - size * 0.12);
      },
      frame(ctx, t, p) {
        const near = p.inside ? 1 : 0;
        force += (near - force) * 0.07;
        px = px < 0 || !p.inside ? (px < 0 ? w / 2 : px) : px + (p.x - px) * 0.14;
        ctx.clearRect(0, 0, w, h);
        const rib = 18;
        for (let x = 0; x < w; x += rib) {
          const mid = x + rib / 2;
          const near_ = Math.exp(-(((mid - px) / 190) ** 2)) * force;
          const shift = Math.sin(mid * 0.021 + t * 0.0007) * 7 + Math.sin(mid * 0.33) * 5 + near_ * 46 * Math.sin(mid * 0.09 + t * 0.002);
          const zoom = 1 + near_ * 0.9;
          const sw = rib / zoom;
          const sx = Math.max(0, Math.min(w - sw, mid - sw / 2 + shift));
          ctx.drawImage(art, sx * d, 0, sw * d, h * d, x, 0, rib + 0.4, h);
        }
        for (let x = 0; x < w; x += rib) {
          ctx.fillStyle = "rgba(26,15,20,.34)";
          ctx.fillRect(x + rib * 0.62, 0, rib * 0.38, h);
          ctx.fillStyle = "rgba(255,255,255,.055)";
          ctx.fillRect(x, 0, 1.2, h);
        }
      },
    };
  });
  return <canvas ref={ref} aria-hidden="true" />;
}
