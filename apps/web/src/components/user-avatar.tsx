"use client";

import { ChevronDown, Compass, LogOut, Repeat2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { startTour } from "@/components/tour";
import { USE_MOCK, api } from "@/lib/api";
import { cn } from "@/lib/format";
import type { UserRole } from "@/lib/types";

export const ROLE_LABEL: Record<UserRole, string> = { owner: "Büro sahibi", smmm: "Mali müşavir", staff: "Eleman" };

const COLORS = [
  "bg-lacivert-700 text-white",
  "bg-altin-500 text-lacivert-950",
  "bg-basari-dolgu text-white",
  "bg-bilgi-dolgu text-white",
  "bg-uyari-dolgu text-white",
  "bg-gri-600 text-white",
];

/** Ad baş harfleri ve kimliğe göre sabit renk (Netflix tarzı profil kutusu). */
export function UserAvatar({ id, name, size = 36, className }: { id: string; name: string; size?: number; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toLocaleUpperCase("tr-TR"))
    .join("");
  const color = COLORS[[...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % COLORS.length];
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center rounded-lg font-bold", color, className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      aria-hidden
    >
      {initials || "?"}
    </span>
  );
}

/** Üst çubuktaki kullanıcı menüsü: kim çalışıyor, profil değiştir, çıkış. */
export function UserMenu() {
  const { me, signedIn, office, refresh } = useApp();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  if (!me) return null;

  async function signOut() {
    await api.logout();
    setOpen(false);
    refresh();
    router.push("/giris");
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 items-center gap-2 rounded-lg px-1.5 hover:bg-gri-100"
        aria-expanded={open}
        aria-label={`Kullanıcı: ${me.name}`}
      >
        <UserAvatar id={me.id} name={me.name} size={32} />
        <span className="hidden text-left leading-tight xl:block">
          <span className="block text-sm font-semibold text-lacivert-950">{me.name}</span>
          <span className="block text-xs text-gri-600">{ROLE_LABEL[me.role]}</span>
        </span>
        <ChevronDown className="size-4 text-gri-500" aria-hidden />
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-40 w-64 rounded-xl border border-cizgi bg-white p-2 shadow-kart-ust">
          <div className="px-3 py-2">
            <p className="font-semibold text-lacivert-950">{me.name}</p>
            <p className="text-sm text-gri-600">
              {ROLE_LABEL[me.role]}
              {office ? ` · ${office.name}` : ""}
            </p>
            {!signedIn && !USE_MOCK && <p className="mt-1 text-xs text-gri-500">Deneme modu: varsayılan örnek profil</p>}
          </div>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              startTour();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[15px] text-lacivert-950 hover:bg-gri-100"
          >
            <Compass className="size-4" aria-hidden /> Deneme turunu başlat
          </button>
          {!USE_MOCK && (
            <>
              <button
                type="button"
                onClick={() => router.push("/giris")}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[15px] text-lacivert-950 hover:bg-gri-100"
              >
                <Repeat2 className="size-4" aria-hidden /> Profil değiştir
              </button>
              {signedIn && (
                <button
                  type="button"
                  onClick={signOut}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[15px] text-lacivert-950 hover:bg-gri-100"
                >
                  <LogOut className="size-4" aria-hidden /> Çıkış yap
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
