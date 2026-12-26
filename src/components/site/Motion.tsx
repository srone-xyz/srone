"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

declare global {
  interface Window {
    __svMotion?: boolean;
  }
}

/* Reveal on scroll, and the pointer: elements with data-pointer get --mx/--my (pixels) and --px/--py (-1 to 1) once per frame. Things are
 * hidden only under html.js, which MOTION_BOOT sets before the first paint. */
export function Motion() {
  const path = usePathname();
  useEffect(() => {
    window.__svMotion = true;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting || e.boundingClientRect.bottom < 0) {
            e.target.classList.add("on");
            io.unobserve(e.target);
          }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.06 },
    );
    const watch = () => document.querySelectorAll("[data-reveal]:not(.on), [data-stagger]:not(.on)").forEach((el) => io.observe(el));
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(document.body, { childList: true, subtree: true });

    let frame = 0;
    let last: PointerEvent | null = null;
    const apply = () => {
      frame = 0;
      const el = (last?.target as Element | null)?.closest?.("[data-pointer]") as HTMLElement | null;
      if (!el || !last) return;
      const r = el.getBoundingClientRect();
      const [x, y] = [last.clientX - r.left, last.clientY - r.top];
      el.style.setProperty("--mx", `${x.toFixed(0)}px`);
      el.style.setProperty("--my", `${y.toFixed(0)}px`);
      el.style.setProperty("--px", ((x / r.width) * 2 - 1).toFixed(3));
      el.style.setProperty("--py", ((y / r.height) * 2 - 1).toFixed(3));
    };
    const move = (e: PointerEvent) => {
      last = e;
      frame ||= requestAnimationFrame(apply);
    };
    if (!still) addEventListener("pointermove", move, { passive: true });

    // The header leaves while reading down and comes back on the way up.
    let y0 = scrollY;
    const top = document.querySelector(".sv-top");
    const scroll = () => {
      const y = scrollY;
      if (Math.abs(y - y0) < 8) return;
      top?.classList.toggle("away", y > y0 && y > 500 && !top.contains(document.activeElement));
      y0 = y;
    };
    addEventListener("scroll", scroll, { passive: true });
    top?.classList.remove("away");
    return () => {
      io.disconnect();
      mo.disconnect();
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("scroll", scroll);
    };
  }, [path]);
  return null;
}
