"use client";

import { useEffect, useRef, type RefObject } from "react";

export type Pointer = { x: number; y: number; inside: boolean };
export type Painter = { resize(w: number, h: number, dpr: number): void; frame(ctx: CanvasRenderingContext2D, t: number, p: Pointer): void };

/** Runs a painter at the screen's rate only while the canvas is on screen and the tab is visible. With reduced motion it paints once. */
export function useCanvas(make: () => Painter, deps: unknown[] = []): RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const painter = make();
    const pointer: Pointer = { x: -9999, y: -9999, inside: false };
    let raf = 0;
    let seen = false;
    let gone = false;
    const size = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(devicePixelRatio || 1, 1.75);
      c.width = Math.max(1, Math.round(r.width * dpr));
      c.height = Math.max(1, Math.round(r.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      painter.resize(r.width, r.height, dpr);
      if (still) painter.frame(ctx, 0, pointer);
    };
    const loop = (t: number) => {
      raf = 0;
      if (!seen || document.hidden || gone) return;
      painter.frame(ctx, t, pointer);
      raf = requestAnimationFrame(loop);
    };
    const wake = () => {
      if (!still && !raf && seen && !document.hidden) raf = requestAnimationFrame(loop);
    };
    const io = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      wake();
    });
    const ro = new ResizeObserver(size);
    const move = (e: PointerEvent) => {
      const r = c.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      pointer.inside = pointer.x >= 0 && pointer.y >= 0 && pointer.x <= r.width && pointer.y <= r.height;
    };
    document.fonts.ready.then(() => {
      if (gone) return;
      ro.observe(c);
      io.observe(c);
    });
    addEventListener("pointermove", move, { passive: true });
    document.addEventListener("visibilitychange", wake);
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      removeEventListener("pointermove", move);
      document.removeEventListener("visibilitychange", wake);
    };
    // The caller names what a new painter depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}
