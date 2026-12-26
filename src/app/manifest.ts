import type { MetadataRoute } from "next";
import { BRAND } from "@/config/brand";
export default function manifest(): MetadataRoute.Manifest {
  return { name: BRAND.name, short_name: BRAND.name, description: BRAND.tagline, start_url: "/", display: "browser", background_color: "#fbfafa", theme_color: "#1a0f14", icons: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }] };
}
