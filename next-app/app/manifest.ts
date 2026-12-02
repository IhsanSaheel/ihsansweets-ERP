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
      { src: "/icon.svg?v=ihsan-icon-20261202", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icon.svg?v=ihsan-icon-20261202", sizes: "any", type: "image/svg+xml", purpose: "maskable" }
    ]
  };
}