"use client";

import { ArrowLeft, ArrowRight, Compass, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";

const KEY = "komcular.tour";
const START_EVENT = "komcular:tour-start";

interface Step {
  href: string;
  title: string;
  text: string;
}

/** Deneme turu (yol haritası 3.2): örnek mükelleflerle sekmeler gezilir; her adım ilgili ekranı açar. */
const STEPS: Step[] = [
  {
    href: "/mukellefler",
    title: "Tüm mükellefleriniz tek ekranda",
    text: "En çok iş bekleyen en üstte. Üstteki hatırlatma önerilerini sistem hazırlar; mesajı okuyup tek tıkla WhatsApp'tan gönderen sizsiniz.",
  },
  {
    href: "/panel",
    title: "Mükellefin bir bakışta durumu",
    text: "“Yapay zekâ özeti” Muse Glimmer'a kısa bir özet yazdırır. Rakamları kod hesaplar; yapay zekânın yazdığı her rakam denetlenir.",
  },
  {
    href: "/fisler",
    title: "Fişler ve faturalar",
    text: "Gelen her belge vergi kurallarıyla kontrol edilir: 12.000 TL sınırı, binek araç %70/%30, alkol KKEG. Sorunsuzlar ön onaylı havuzda; son onay sizde.",
  },
  {
    href: "/whatsapp",
    title: "Mükellef WhatsApp'tan gönderir",
    text: "Simülatörde mükellef gibi fiş fotoğrafı, PDF, e-Fatura XML'i ya da ekstre gönderin; belge türünü sistem kendisi anlar.",
  },
  {
    href: "/mutabakat",
    title: "Ekstre kontrolü",
    text: "Örnek ekstreyi yükleyin: kart harcamaları fişlerle eşleşir, belgesi eksik harcamayı mükelleften tek tıkla istersiniz.",
  },
  {
    href: "/aktarim",
    title: "Muhasebe programına aktarın",
    text: "Onayladığınız belgeler Luca, Logo, Mikro, Zirve dosyası ya da büronuza özel Excel olarak iner.",
  },
  {
    href: "/buro",
    title: "Büronuz ve kullanıcılar",
    text: "Mali müşavir ve eleman ekleyin, kimin hangi mükellefe baktığını belirleyin. Eleman inceler; kesin onay mali müşavirdedir.",
  },
  {
    href: "/paketler",
    title: "Paketinizi seçin",
    text: "Tek başınıza çalışıyorsanız Solo, ekip olarak çalışıyorsanız Büro. Deneme süresince tüm özellikler açık.",
  },
];

export const startTour = () => window.dispatchEvent(new Event(START_EVENT));

function readStep(): number | null {
  const raw = window.localStorage.getItem(KEY);
  const n = raw === null ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 && n < STEPS.length ? n : null;
}

export function TourGuide() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [step, setStep] = useState<number | null>(() => (typeof window === "undefined" ? null : readStep()));

  // Kayıttan sonra (?tur=1) ya da menüden başlatılır.
  useEffect(() => {
    const start = () => go(0);
    window.addEventListener(START_EVENT, start);
    if (params.get("tur") === "1") start();
    return () => window.removeEventListener(START_EVENT, start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function go(next: number | null) {
    if (next === null || next >= STEPS.length) {
      window.localStorage.removeItem(KEY);
      setStep(null);
      return;
    }
    window.localStorage.setItem(KEY, String(next));
    setStep(next);
    if (pathname !== STEPS[next].href) router.push(STEPS[next].href);
  }

  if (step === null) return null;
  const s = STEPS[step];
  const last = step === STEPS.length - 1;
  return (
    <div className="fixed bottom-4 right-4 z-40 w-[min(380px,calc(100vw-2rem))] rounded-2xl border border-lacivert-200 bg-white p-5 shadow-kart-ust" role="dialog" aria-label="Deneme turu">
      <div className="flex items-start justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-lacivert-700">
          <Compass className="size-4" aria-hidden /> Deneme turu · {step + 1} / {STEPS.length}
        </p>
        <button type="button" onClick={() => go(null)} className="rounded-lg p-1 text-gri-500 hover:bg-gri-100 hover:text-lacivert-950" aria-label="Turu kapat">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <h2 className="mt-2 text-lg font-bold text-lacivert-950">{s.title}</h2>
      <p className="mt-1 text-[15px] leading-relaxed text-gri-700">{s.text}</p>
      {pathname !== s.href && (
        <button type="button" className="mt-2 text-sm font-semibold text-lacivert-700 hover:underline" onClick={() => router.push(s.href)}>
          Bu ekrana git
        </button>
      )}
      <div className="mt-4 flex items-center justify-between gap-2">
        <Button size="sm" variant="ghost" icon={ArrowLeft} disabled={step === 0} onClick={() => go(step - 1)}>
          Geri
        </Button>
        <div className="flex gap-1" aria-hidden>
          {STEPS.map((_, i) => (
            <span key={i} className={i === step ? "h-1.5 w-4 rounded-full bg-lacivert-700" : "h-1.5 w-1.5 rounded-full bg-gri-300"} />
          ))}
        </div>
        <Button size="sm" onClick={() => go(last ? null : step + 1)}>
          {last ? "Turu bitir" : "İleri"} {!last && <ArrowRight className="size-4" aria-hidden />}
        </Button>
      </div>
    </div>
  );
}
