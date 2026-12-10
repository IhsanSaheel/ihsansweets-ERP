import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./pos-premium.css";
import "./ihsan-master-theme.css";
import { PWARegister } from "./pwa-register";

export const metadata: Metadata = {
  title: "Ihsan Sweets & Supplies | General Trading & Wholesale",
  description: "Ihsan Sweets & Supplies general trading and wholesale management system.",
  applicationName: "Ihsan Sweets & Supplies",
  icons: {
    icon: [{ url: "/icon.svg?v=20261205-clean-logo", type: "image/svg+xml", sizes: "any" }],
    shortcut: [{ url: "/icon.svg?v=20261205-clean-logo", type: "image/svg+xml", sizes: "any" }],
    apple: [{ url: "/ihsan-sweets-logo.png?v=20261205-brand", type: "image/png", sizes: "any" }]
  },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Ihsan Sweets & Supplies" },
};
export const viewport: Viewport = { themeColor: "#132238", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><PWARegister />{children}</body></html>;
}
