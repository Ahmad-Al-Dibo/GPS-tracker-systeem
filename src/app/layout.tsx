// Root layout — GPS Manager (Industrial Dark, fase A)
import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "leaflet/dist/leaflet.css";

// Design-spec: 'Plus Jakarta Sans' (UI) + 'JetBrains Mono' (telemetrie/cijfers)
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
});
const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: "GPS Manager",
  description: "Professioneel GPS-vlootbeheer",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="nl" className={`h-full antialiased ${jakarta.variable} ${jetbrains.variable}`}>
      <body className="min-h-full bg-[#09090B] text-zinc-100">{children}</body>
    </html>
  );
}
