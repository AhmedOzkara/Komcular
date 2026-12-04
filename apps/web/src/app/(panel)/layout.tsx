import { Suspense, type ReactNode } from "react";
import { AppProvider } from "@/components/app-provider";
import { AppShell } from "@/components/app-shell";
import { LogoMark } from "@/components/logo";

function LoadingScreen() {
  return (
    <div className="grid min-h-screen place-items-center bg-gri-50">
      <div className="flex items-center gap-3 text-gri-600">
        <LogoMark size={36} className="animate-pulse" />
        <span className="text-lg font-medium">Panel yükleniyor…</span>
      </div>
    </div>
  );
}

/** Panel ekranları: kenar çubuğu + mükellef seçimi. Giriş ekranı (/) bunun dışında kalır. */
export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <AppProvider>
        <AppShell>{children}</AppShell>
      </AppProvider>
    </Suspense>
  );
}
