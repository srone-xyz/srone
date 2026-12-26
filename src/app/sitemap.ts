import type { MetadataRoute } from "next";
import { BRAND } from "@/config/brand";
import { PAGES } from "@/config/nav";
export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((p) => ({ url: `${BRAND.url}${p === "/" ? "" : p}` }));
}
