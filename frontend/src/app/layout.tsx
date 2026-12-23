import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { RegisterSW } from "@/components/ui/RegisterSW";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Vyuham Chess — Structured Chess Mastery",
  applicationName: "Vyuham Chess",
  description:
    "OTB & Lichess Elo tracking, mistake-to-puzzle conversion, gated opening mastery, and interactive Chessground analysis studio.",
  openGraph: {
    type: "website",
    siteName: "Vyuham Chess",
    title: "Vyuham Chess — Structured Chess Mastery",
    description:
      "Turn your games into training: mistake-to-puzzle queue, gated opening mastery, and unified OTB & online ratings.",
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "Vyuham Chess" }],
  },
  twitter: {
    card: "summary",
    title: "Vyuham Chess — Structured Chess Mastery",
    images: ["/icons/icon-512.png"],
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Vyuham",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: "#0B0F1A",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <link rel="agent-manifest" href="/agent-manifest.json" />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
        <RegisterSW />
      </body>
    </html>
  );
}
