import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import "./globals.css";
import { Providers } from "@/components/providers";
import { SiteHeader } from "@/components/site-header";

const geistSans = Geist({ variable: "--font-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "MilestoneEscrow", template: "%s · MilestoneEscrow" },
  description: "Milestone-based USDC escrow on Base Sepolia. Lock the budget, release it as work is delivered.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Providers>
          <Suspense fallback={<div className="h-14 border-b" />}>
            <SiteHeader />
          </Suspense>
          <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-20 pt-8 sm:px-6">{children}</main>
          <footer className="border-t py-6 text-center text-xs text-muted-foreground">
            Testnet only. Unaudited portfolio project.{" "}
            <a className="underline underline-offset-2 hover:text-foreground" href="https://github.com/JuanMorales12/milestone-escrow" target="_blank" rel="noreferrer">
              Source on GitHub
            </a>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
