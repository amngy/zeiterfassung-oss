import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { BRAND } from "@/config/brand";
import "./globals.css";

// next/font self-hosts the font files at build time — no runtime request to
// Google is made, which keeps the deployment DSGVO-clean (no CDN data leak).
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: BRAND.appName,
    template: `%s · ${BRAND.appName}`,
  },
  description: BRAND.description,
  robots: { index: false, follow: false },
  // Installed on an iPhone home screen: open full-screen, under this name.
  appleWebApp: { capable: true, title: BRAND.appName, statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: BRAND.colors.primary,
};

// The brand colours reach the stylesheet as custom properties on <html>;
// globals.css maps the `teal` and `lime` colour tokens onto them.
const brandColors = {
  "--brand-primary": BRAND.colors.primary,
  "--brand-primary-dark": BRAND.colors.primaryDark,
  "--brand-accent": BRAND.colors.accent,
  "--brand-accent-dark": BRAND.colors.accentDark,
} as React.CSSProperties;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="de" className={inter.variable} style={brandColors}>
      <body className="min-h-full bg-white font-sans text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
