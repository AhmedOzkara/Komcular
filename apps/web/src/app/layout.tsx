import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { AppProvider } from "@/components/app-provider";
import { AppShell } from "@/components/app-shell";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin", "latin-ext"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin", "latin-ext"],
});

export const metadata: Metadata = {
  title: "Komcular · Mali Müşavir Asistanı",
  description:
    "Muse Glimmer ile satır bazlı fiş okuma, 2026 VUK/KDV mevzuat kontrolü, ekstre mutabakatı ve Luca/Logo/Mikro/Zirve aktarımı.",
};

function LoadingScreen() {
  return (
    <div className="grid min-h-screen place-items-center bg-slate-50">
      <div className="flex items-center gap-3 text-slate-600">
        <span className="size-3 animate-pulse rounded-full bg-brand-700" />
        <span className="text-lg font-medium">Mali Müşavir paneli yükleniyor…</span>
      </div>
    </div>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="tr" className={`${geistSans.variable} ${geistMono.variable} h-full`}>
      <body className="min-h-full">
        <Suspense fallback={<LoadingScreen />}>
          <AppProvider>
            <AppShell>{children}</AppShell>
          </AppProvider>
        </Suspense>
      </body>
    </html>
  );
}
