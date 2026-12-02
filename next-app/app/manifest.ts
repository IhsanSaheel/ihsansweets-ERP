import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Ihsan Sweets & Supplies",
    short_name: "Ihsan Sweets",
    description: "Ihsan Sweets & Supplies retail and wholesale point of sale and business management.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "any",
    background_color: "#080807",
    theme_color: "#080807",
    categories: ["business", "productivity"],
    icons: [
      {
        src: "/ihsan-sweets-logo.webp?v=ihsan-raster-icon-20261203-2",
        sizes: "any",
        type: "image/webp",
        purpose: "any"
      }
    ]
  };
}
