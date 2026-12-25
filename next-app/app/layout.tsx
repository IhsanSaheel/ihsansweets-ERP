import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./pos-premium.css";
import "./stitch-design.css";
import "./erp-accessibility.css";
import "./erp-visual-system.css";
import { PWARegister } from "./pwa-register";

export const metadata: Metadata = {
  title: "My Business Choice | Business Management Platform",
  description: "A secure business management platform for retail, wholesale and growing teams.",
  applicationName: "My Business Choice",
  icons: {
    icon: [{ url: "/icon.svg?v=20261205-clean-logo", type: "image/svg+xml", sizes: "any" }],
    shortcut: [{ url: "/icon.svg?v=20261205-clean-logo", type: "image/svg+xml", sizes: "any" }],
    apple: [{ url: "/ihsan-sweets-logo.png?v=20261205-brand", type: "image/png", sizes: "any" }]
  },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "My Business Choice" },
};
export const viewport: Viewport = { themeColor: "#0F2D4A", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><PWARegister />{children}</body></html>;
}
