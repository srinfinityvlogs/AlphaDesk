import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Inter, Instrument_Serif } from "next/font/google";
import "./globals.css";
import { SiteHeader } from "@/components/shell/SiteHeader";
import { SiteFooter } from "@/components/shell/SiteFooter";
import { PhoneBar } from "@/components/shell/PhoneBar";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-instrument-serif",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "AlphaDesk — Indian Equity Market Intelligence",
    template: "%s · AlphaDesk",
  },
  description:
    "Personal Indian equity market intelligence: benchmark dashboard, market breadth (EOD plus optional broker-quote intraday breadth), stock intelligence, screeners with saved presets, reports, a personal watchlist and journal, and data health on official NSE EOD data.",
};

const themeInit = `(function(){try{var t=localStorage.getItem('alphadesk-theme');if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark');}}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${instrumentSerif.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body className="min-h-screen bg-bg text-ink antialiased">
        <div className="flex min-h-screen flex-col">
          <SiteHeader />
          <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 pb-24 pt-7 sm:px-6 md:pb-16 lg:px-8">
            {children}
          </main>
          <SiteFooter />
          <PhoneBar />
        </div>
      </body>
    </html>
  );
}
