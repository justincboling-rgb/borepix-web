import type { Metadata, Viewport } from "next";
import { Geist, JetBrains_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { CircleFill } from "@/components/ui/circle-fill";
import { site } from "@/lib/site";
import "lenis/dist/lenis.css";
import "./globals.css";

/**
 * Geist (variable, 100–900) is the single display and text family, after the studio-template
 * typography: huge tight display type against small tracked uppercase labels. JetBrains Mono stays for
 * HUD readouts and eyebrows. Both are self-hosted by next/font at build time (CSP font-src 'self').
 */
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap", preload: false });

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: "Borepix | Advanced Modality Training for Rad Techs: MRI, IR & CT",
    template: "%s | Borepix",
  },
  description: site.description,
  applicationName: site.name,
  keywords: [
    "Radiologic Technologist CE",
    "MRI cross-sectional anatomy",
    "interventional radiology vascular access",
    "advanced CT protocols",
    "CE test keys",
    "rad tech continuing education",
  ],
  openGraph: {
    type: "website",
    siteName: site.name,
    title: "Borepix | Advanced Modality Training for Rad Techs: MRI, IR & CT",
    description: site.description,
    url: "/",
    images: [{ url: "/og.jpg", width: 1200, height: 630, alt: "Borepix: an MRI scanner lit in neon pink" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Borepix | Advanced Modality Training for Rad Techs: MRI, IR & CT",
    description: site.description,
    images: ["/og.jpg"],
  },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${geist.variable} ${mono.variable}`}>
      <body className="min-h-dvh bg-ink font-sans text-fg antialiased">
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        {children}
        {/* One delegated listener for every [data-circle-fill] button (hover effect, mouse only). */}
        <CircleFill />
        <Analytics />
      </body>
    </html>
  );
}
