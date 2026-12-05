import { ArrowRight, Camera, CircleCheck, Lock, ScanSearch, ShieldCheck, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { LogoMark, Wordmark } from "@/components/logo";

const STEPS: Array<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: Camera,
    title: "Fiş gelir",
    text: "Mükellef fişin fotoğrafını WhatsApp'tan gönderir ya da siz panele yüklersiniz.",
  },
  {
    icon: ScanSearch,
    title: "DefterdarAI kontrol eder",
    text: "Tutarı ve KDV'yi okur; 12.000 TL sınırı, binek araç ve alkol gibi vergi kurallarını kontrol eder.",
  },
  {
    icon: CircleCheck,
    title: "Siz onaylarsınız",
    text: "Son söz her zaman sizde. Onayladıklarınızı Luca, Logo, Mikro veya Zirve'ye aktarırsınız.",
  },
];

// Logodaki "D" biçiminden desen: 12 birim, 3'ü gümüş, 1'i altın.
const PATTERN = ["w", "w", "s", "w", "w", "g", "w", "s", "s", "w", "w", "w"] as const;

export default function WelcomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-gri-50">
      <header className="mx-auto flex w-full max-w-6xl items-center gap-3 px-6 py-6">
        <LogoMark size={40} />
        <Wordmark className="text-xl" />
        <Link href="/giris" className="ml-auto text-[15px] font-semibold text-lacivert-700 hover:underline">
          Giriş yap
        </Link>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-6 pb-12 pt-4 lg:grid-cols-[1.1fr_1fr]">
        <section>
          <p className="text-[15px] font-semibold text-gri-600">Mali müşavirler için yapay zekâ asistanı</p>
          <h1 className="mt-3 text-[40px] font-bold leading-[1.1] tracking-tight text-lacivert-950 sm:text-5xl">
            Fiş, fatura ve ekstre işini DefterdarAI&apos;a bırakın.
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-gri-700">
            DefterdarAI gelen fişi okur, vergi kurallarına göre kontrol eder ve kaydını hazırlar. Size yalnızca bakıp onaylamak kalır.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              href="/panel"
              className="inline-flex h-13 items-center gap-2 rounded-lg bg-lacivert-950 px-7 text-lg font-semibold text-white transition-colors hover:bg-lacivert-800"
            >
              Panele gir <ArrowRight className="size-5" aria-hidden />
            </Link>
            <Link href="/kayit" className="inline-flex h-13 items-center rounded-lg px-5 text-lg font-semibold text-lacivert-950 ring-1 ring-inset ring-gri-400 hover:bg-white">
              Ücretsiz deneyin
            </Link>
            <span className="basis-full text-[15px] text-gri-600">Örnek verilerle hemen deneyin, kurulum gerekmez.</span>
          </div>
        </section>

        <section aria-hidden className="relative overflow-hidden rounded-2xl bg-lacivert-950 p-8 sm:p-10">
          <div className="grid w-fit grid-cols-4 gap-6">
            {PATTERN.map((c, i) => (
              <span
                key={i}
                className={
                  "size-12 rounded-r-full " + (c === "g" ? "bg-altin-500" : c === "s" ? "bg-gri-400" : "bg-white")
                }
              />
            ))}
          </div>
          <div className="mt-10 rounded-xl bg-white p-5 shadow-lg">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-semibold text-lacivert-950">OPET Petrolcülük A.Ş.</p>
                <p className="text-sm text-gri-600">Akaryakıt · 34 TKN 01 binek araç</p>
              </div>
              <p className="tabular text-lg font-bold text-lacivert-950">2.600,00 ₺</p>
            </div>
            <div className="mt-4 flex h-3 overflow-hidden rounded-full">
              <span className="w-[70%] bg-lacivert-600" />
              <span className="ml-0.5 flex-1 bg-altin-500" />
            </div>
            <div className="mt-2 flex justify-between text-sm text-gri-700">
              <span>%70 gider yazılır</span>
              <span>%30 gider yazılamaz (KKEG)</span>
            </div>
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-bilgi-zemin px-2.5 py-1 text-sm font-semibold text-bilgi-yazi">
              <ShieldCheck className="size-4" /> Ön onaylı · sizin onayınızı bekliyor
            </p>
          </div>
        </section>
      </main>

      <section className="border-t border-gri-200 bg-white">
        <div className="mx-auto w-full max-w-6xl px-6 py-12">
          <h2 className="text-2xl font-bold text-lacivert-950">Nasıl çalışır?</h2>
          <ol className="mt-6 grid gap-5 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-xl border border-gri-200 p-6">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 place-items-center rounded-full bg-lacivert-50 text-lacivert-700">
                    <s.icon className="size-5" aria-hidden />
                  </span>
                  <span className="text-sm font-semibold text-gri-600">Adım {i + 1}</span>
                </div>
                <h3 className="mt-4 text-lg font-bold text-lacivert-950">{s.title}</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-gri-700">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <footer className="bg-white">
        <p className="mx-auto flex w-full max-w-6xl items-center gap-2 border-t border-gri-200 px-6 py-5 text-sm text-gri-600">
          <Lock className="size-4 shrink-0" aria-hidden />
          TC kimlik ve IBAN numaraları yapay zekâya gönderilmeden gizlenir.
        </p>
      </footer>
    </div>
  );
}
