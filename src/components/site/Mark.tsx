import { ASSETS } from "@/config/assets";

/** The mark on its dark ground, for small sizes. */
export function Mark({ size = 27 }: { size?: number }) {
  return <img src={ASSETS.mark} alt="" width={size} height={size} />;
}
/** The light mark alone, large, for dark grounds. */
export function MarkLight({ size }: { size: number }) {
  return <img src={ASSETS.light} alt="" width={size} height={size} />;
}
