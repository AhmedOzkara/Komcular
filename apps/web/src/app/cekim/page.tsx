"use client";

import { Clapperboard, Film, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { LogoMark, Wordmark } from "@/components/logo";
import { Button } from "@/components/ui";
import { CEKIM_KEY, SCENES } from "@/components/cekim/scenes";
import { USE_MOCK } from "@/lib/api";

/**
 * Demo videosu çekim sayfası (sunumda arka planda oynayacak video için). Bir sahne seçilince panel çekim moduna
 * geçer: kamera kutulara yakınlaşır, imleç düğmelere basar; ekranda açıklama yazısı yoktur. Yalnız örnek (mock)
 * modda çalışır; gerçek API'ye ve Muse Glimmer'a istek gitmez.
 */
export default function CekimPage() {
  const router = useRouter();
  const total = SCENES.reduce((n, s) => n + s.seconds, 0);

  function play(ids: string[]) {
    window.sessionStorage.setItem(CEKIM_KEY, JSON.stringify({ scenes: ids }));
    // Deneme turu çekime karışmasın.
    window.localStorage.setItem("komcular.tour.seen", "1");
    window.localStorage.removeItem("komcular.tour");
    router.push("/mukellefler");
  }

  return (
    <main className="min-h-screen bg-zemin px-6 py-12">
      <div className="mx-auto max-w-4xl">
        <div className="flex items-center gap-3">
          <LogoMark size={40} />
          <Wordmark />
        </div>
        <h1 className="mt-8 flex items-center gap-3 text-3xl font-bold tracking-tight text-lacivert-950">
          <Clapperboard className="size-8 text-altin-700" aria-hidden /> Demo videosu çekimi
        </h1>
        <p className="mt-3 max-w-2xl text-[17px] leading-relaxed text-gri-700">
          Sahneyi seçin; panel kendi kendine oynar. Kamera anlatılan kutuya yakınlaşır, imleç düğmelere basar. Ekranda açıklama yazısı yoktur; anlatımı
          sunumda siz yaparsınız.
        </p>

        <ol className="mt-6 grid gap-3 rounded-xl border border-cizgi bg-white p-5 text-[15px] text-gri-700 shadow-kart sm:grid-cols-3">
          <li>
            <b className="text-lacivert-950">1.</b> Tarayıcıyı tam ekran yapın (F11). En iyi sonuç 1920 × 1080 ekranda.
          </li>
          <li>
            <b className="text-lacivert-950">2.</b> Ekran kaydını başlatın, sonra sahneyi seçin.
          </li>
          <li>
            <b className="text-lacivert-950">3.</b> Sahne bitince görüntü durur. Esc çekimi keser ve buraya döner.
          </li>
        </ol>

        {!USE_MOCK && (
          <p className="mt-6 rounded-xl border border-uyari-cizgi bg-uyari-zemin px-4 py-3 text-[15px] font-medium text-uyari-yazi">
            Çekim modu yalnız örnek (mock) modda çalışır: <code>NEXT_PUBLIC_USE_MOCK=true</code> ile açın. Canlı sitede gerçek veriye dokunmaz.
          </p>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-lacivert-950">Sahneler</h2>
          <Button icon={Film} disabled={!USE_MOCK} onClick={() => play(SCENES.map((s) => s.id))}>
            Hepsini art arda oynat (≈ {Math.round(total / 10) * 10} sn)
          </Button>
        </div>
        <ul className="mt-3 divide-y divide-gri-100 rounded-xl border border-cizgi bg-white shadow-kart">
          {SCENES.map((s, i) => (
            <li key={s.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-lacivert-950 text-sm font-bold text-altin-300">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-lacivert-950">{s.title}</p>
                <p className="text-sm text-gri-600">
                  Slayt: {s.slide} · ≈ {s.seconds} sn
                </p>
              </div>
              <Button variant="secondary" icon={Play} disabled={!USE_MOCK} onClick={() => play([s.id])}>
                Oynat
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
