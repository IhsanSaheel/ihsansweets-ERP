import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PWARegister } from "./pwa-register";

export const metadata: Metadata = {
  title: "Ihsan Sweets & Supplies | General Trading & Wholesale",
  description: "Ihsan Sweets & Supplies general trading and wholesale management system.",
  applicationName: "Ihsan Sweets & Supplies",
  icons: { icon: "/icon.svg?v=ihsan-icon-20261202", shortcut: "/icon.svg?v=ihsan-icon-20261202", apple: "/icon.svg?v=ihsan-icon-20261202" },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Ihsan Sweets & Supplies" },
};
export const viewport: Viewport = { themeColor: "#080807", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><PWARegister />{children}</body></html>;
}
