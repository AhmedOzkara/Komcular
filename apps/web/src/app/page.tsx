import { ArrowRight, Building2, Check, Lock, ScanSearch, Server, ShieldCheck, User, UserCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { LogoMark, Wordmark } from "@/components/logo";
import {
  ChecksVignette,
  DocumentKinds,
  ExportVignette,
  HeroPreview,
  ReconPreview,
  ReminderPreview,
  TeamPreview,
  WhatsappVignette,
} from "@/components/landing/previews";
import { cn } from "@/lib/format";

/*
 * Açılış sayfası. Panelle aynı tasarım jetonları (lacivert, gri, durum renkleri, kart gölgesi) ve aynı
 * bileşenler kullanılır; görseller ürünün kendi ekranlarıdır. Rakamlar docs/cost-report.md ölçümünden.
 * Kural: tek ana buton rengi (lacivert-950), altın yalnız logoda.
 */

const NAV: Array<[string, string]> = [
  ["#nasil-calisir", "Nasıl çalışır"],
  ["#kurallar", "Vergi kuralları"],
  ["#ozellikler", "Özellikler"],
  ["#guvenlik", "Güvenlik"],
  ["#paketler", "Paketler"],
];

const METRICS: Array<{ value: string; label: string }> = [
  { value: "%97,1", label: "Okuma doğruluğu: VKN, tarih, fiş no, toplam ve KDV" },
  { value: "13 sn", label: "Fiş başına medyan okuma süresi" },
  { value: "0", label: "Yanlış okunup uyarısız ön onaya düşen fiş" },
  { value: "4", label: "Muhasebe programına hazır dosya: Luca, Logo, Mikro, Zirve" },
];

const STEPS: Array<{ n: string; title: string; text: string; visual: ReactNode }> = [
  {
    n: "01",
    title: "Belge gelir",
    text: "Mükellef fişi, faturayı ya da ekstreyi büronuzun WhatsApp numarasına gönderir. Siz de panelden yükleyebilirsiniz. Belgenin türünü sistem kendisi anlar.",
    visual: <WhatsappVignette />,
  },
  {
    n: "02",
    title: "DefterdarAI okur ve kontrol eder",
    text: "Karekodlu fiş ve e-Fatura XML'i doğrudan okunur. Karekodsuz belgeyi Muse Glimmer satır satır okur. Vergi kuralları ve tutar kontrolleri kodla yapılır.",
    visual: <ChecksVignette />,
  },
  {
    n: "03",
    title: "Siz onaylar, aktarırsınız",
    text: "Sorunsuz belgeler ön onaylı havuzda bekler. Bakar, gerekirse düzeltir, onaylarsınız. Onaylananlar muhasebe programınızın dosyası olarak iner.",
    visual: <ExportVignette />,
  },
];

const RULES: Array<{ rule: string; basis: string; result: ReactNode }> = [
  {
    rule: "Fatura düzenleme sınırı",
    basis: "588 Sıra No.lu VUK Genel Tebliği",
    result: (
      <>
        12.000 TL üzerindeki ÖKC fişi <Status tone="critical">Hatalı</Status>. Mükelleften WhatsApp&apos;tan fatura istenir.
      </>
    ),
  },
  {
    rule: "Binek araç gideri",
    basis: "KDV Kanunu 30/d",
    result: (
      <>
        Gider ve KDV %70 <Code>770</Code> + <Code>191</Code>, %30 <Code>689</Code> KKEG. Ticari araçta %100 gider.
      </>
    ),
  },
  {
    rule: "Alkollü içecek",
    basis: "Satır bazında",
    result: (
      <>
        Restoran fişinde alkol satırının matrahı ve KDV&apos;si <Code>689</Code> KKEG; yemek normal gider.
      </>
    ),
  },
  {
    rule: "Kayıtsız plaka",
    basis: "Mükellef kartı",
    result: (
      <>
        Mükellefte kayıtlı olmayan plakaya yakıt <Status tone="warning">İnceleme Bekliyor</Status>.
      </>
    ),
  },
  {
    rule: "Mükerrer belge",
    basis: "VKN + fiş no + tarih + tutar",
    result: (
      <>
        Daha önce gelmiş belge ikinci kez işlenmez, <Status tone="critical">Hatalı</Status> olarak işaretlenir.
      </>
    ),
  },
  {
    rule: "Ödeme hesabı",
    basis: "Ödeme yöntemi",
    result: (
      <>
        Nakit <Code>100</Code>, banka <Code>102</Code>, ticari kart <Code>309</Code>, şahsi kart <Code>331</Code>.
      </>
    ),
  },
  {
    rule: "Defter türü",
    basis: "Bilanço / İşletme",
    result: (
      <>
        Bilanço esasında TDHP yevmiye kaydı; işletme defterinde Defter-Beyan gider özeti.
      </>
    ),
  },
];

const TRUST: Array<{ icon: typeof Lock; title: string; text: string }> = [
  {
    icon: Lock,
    title: "Kişisel veri maskelenir",
    text: "Ekstre ve belgelerdeki TC kimlik ve IBAN numaraları yapay zekâya gönderilmeden gizlenir.",
  },
  {
    icon: Server,
    title: "Veri Türkiye'de kalabilir",
    text: "Muse Glimmer açık ağırlıklı bir model. Büronuzun verisi dışarı çıkmadan Türkiye'deki bir sunucuda çalıştırılabilir.",
  },
  {
    icon: UserCheck,
    title: "Son onay müşavirde",
    text: "VUK Mükerrer 227 gereği sistem yevmiyeye kendiliğinden kayıt atmaz. Eleman inceler ve düzeltir; kesin onayı mali müşavir verir.",
  },
];

export default function WelcomePage() {
  return (
    <div className="min-h-screen bg-white text-lacivert-950">
      <SiteHeader />

      <main>
        {/* ---------------- Açılış ---------------- */}
        <section className="landing-grid relative overflow-hidden border-b border-cizgi bg-gri-50">
          <div className="mx-auto grid max-w-6xl gap-14 px-6 pb-24 pt-16 sm:pt-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center lg:gap-10 lg:pb-44">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-cizgi bg-white px-3 py-1 text-[13px] font-medium text-gri-700 shadow-kart">
                <ShieldCheck className="size-3.5 text-lacivert-700" aria-hidden />
                Mali müşavirin asistanı · son onay her zaman sizde
              </p>
              <h1 className="mt-6 text-[40px] font-semibold leading-[1.05] tracking-[-0.025em] text-balance sm:text-[56px]">
                Fişi mükellef gönderir. Kontrolü DefterdarAI yapar.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-gri-700 text-pretty">
                WhatsApp&apos;tan gelen fiş, fatura ve ekstreyi okur, 2026 vergi kurallarıyla kontrol eder, yevmiye kaydını hazırlar. Size bakmak,
                onaylamak ve muhasebe programınıza aktarmak kalır.
              </p>
              <div className="mt-9 flex flex-wrap items-center gap-3">
                <Link
                  href="/kayit"
                  className="inline-flex h-12 items-center gap-2 rounded-lg bg-lacivert-950 px-6 text-base font-semibold text-white shadow-kart transition-colors hover:bg-lacivert-800"
                >
                  Ücretsiz deneyin <ArrowRight className="size-4" aria-hidden />
                </Link>
                <Link
                  href="/panel"
                  className="inline-flex h-12 items-center gap-2 rounded-lg bg-white px-5 text-base font-semibold text-lacivert-950 ring-1 ring-inset ring-gri-300 transition-colors hover:bg-gri-50 hover:ring-gri-400"
                >
                  Örnek panele bakın
                </Link>
              </div>
              <p className="mt-4 text-sm text-gri-600">Örnek mükelleflerle hemen deneyin, kurulum gerekmez.</p>
            </div>
            <HeroPreview />
          </div>
        </section>

        {/* ---------------- Ölçüm ---------------- */}
        <section aria-labelledby="olcum-baslik" className="border-b border-cizgi">
          <div className="mx-auto max-w-6xl px-6 py-14">
            <h2 id="olcum-baslik" className="sr-only">
              Ölçülen sonuçlar
            </h2>
            <dl className="grid grid-cols-2 gap-y-10 lg:grid-cols-4 lg:divide-x lg:divide-cizgi">
              {METRICS.map((m, i) => (
                <div key={m.value + m.label} className={cn("pr-6", i > 0 && "lg:pl-8")}>
                  <dt className="sr-only">{m.label}</dt>
                  <dd className="text-4xl font-semibold tracking-tight tabular">{m.value}</dd>
                  <dd className="mt-2 max-w-[15rem] text-[15px] leading-snug text-gri-600">{m.label}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-10 text-[13px] text-gri-500">
              Ölçüm: Aralık 2026, gerçek 57 belge (49 WhatsApp fotoğrafı, 8 PDF fatura), elle hazırlanmış cevap anahtarıyla.
            </p>
          </div>
        </section>

        {/* ---------------- Nasıl çalışır ---------------- */}
        <section id="nasil-calisir" className="scroll-mt-20 border-b border-cizgi">
          <div className="mx-auto max-w-6xl px-6 py-24">
            <SectionIntro eyebrow="Nasıl çalışır" title="Belge gelişinden programa aktarıma kadar üç adım.">
              Mükellef alıştığı gibi WhatsApp&apos;tan gönderir; size yeni bir alışkanlık edinmek düşmez.
            </SectionIntro>
            <ol className="mt-14 grid gap-px overflow-hidden rounded-xl border border-cizgi bg-cizgi md:grid-cols-3">
              {STEPS.map((s) => (
                <li key={s.n} className="flex flex-col bg-white p-6 sm:p-7">
                  <span className="font-mono text-[13px] font-medium text-gri-500">{s.n}</span>
                  <h3 className="mt-3 text-lg font-semibold">{s.title}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-gri-600">{s.text}</p>
                  <div className="mt-auto pt-7">{s.visual}</div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ---------------- Kurallar ---------------- */}
        <section id="kurallar" className="scroll-mt-20 border-b border-cizgi bg-gri-50">
          <div className="mx-auto grid max-w-6xl gap-12 px-6 py-24 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
            <div className="lg:sticky lg:top-24 lg:self-start">
              <SectionIntro eyebrow="Vergi kuralları" title="Yapay zekâ okur. Hesabı kod yapar.">
                KDV ayrımı, matrah, 12.000 TL sınırı, mükerrer kontrolü ve Borç = Alacak dengesi kodla hesaplanır. Aynı belge her seferinde aynı
                sonucu verir ve her kararın gerekçesi belgenin yanında yazar.
              </SectionIntro>
              <p className="mt-6 text-[15px] leading-relaxed text-gri-600">
                Muse Glimmer&apos;ın okuduğu satır tutarları, matrah ve KDV belgenin kendi toplamlarıyla karşılaştırılır. Tutmayan belge uyarıyla incelemeye düşer.
              </p>
            </div>
            <div className="overflow-hidden rounded-xl border border-cizgi bg-white shadow-kart">
              <table className="w-full text-left text-[15px]">
                <caption className="sr-only">Kodla uygulanan 2026 vergi kuralları</caption>
                <thead className="border-b border-cizgi bg-gri-50 text-[13px] font-semibold text-gri-600">
                  <tr>
                    <th scope="col" className="px-5 py-3">
                      Kural
                    </th>
                    <th scope="col" className="px-5 py-3">
                      Sonuç
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gri-100">
                  {RULES.map((r) => (
                    <tr key={r.rule} className="align-top">
                      <th scope="row" className="w-[38%] px-5 py-4 font-normal">
                        <span className="block font-semibold">{r.rule}</span>
                        <span className="mt-0.5 block text-[13px] text-gri-500">{r.basis}</span>
                      </th>
                      <td className="px-5 py-4 leading-relaxed text-gri-700">{r.result}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* ---------------- Özellikler ---------------- */}
        <section id="ozellikler" className="scroll-mt-20 border-b border-cizgi">
          <div className="mx-auto max-w-6xl px-6 py-24">
            <SectionIntro eyebrow="Özellikler" title="Ay sonunu bekleyen işler, ay içinde biter.">
              Belge toplama, ekstre eşleştirme ve hatırlatma gibi tekrar eden işler sistemde; karar sizde.
            </SectionIntro>
            <div className="mt-14 grid gap-4 lg:grid-cols-6">
              <Feature
                className="lg:col-span-4"
                title="Ekstre mutabakatı"
                text="Banka ve kart ekstresini PDF, Excel ya da CSV olarak yükleyin. Her harcama gelen fişlerle tutar ve tarihe göre eşleşir; belgesi gelmeyeni mükelleften tek tıkla istersiniz."
              >
                <ReconPreview />
              </Feature>
              <Feature className="lg:col-span-2" title="Her belge türü" text="Fotoğraf, PDF, e-Fatura ve ekstre aynı numaradan gelir; tür sistemce ayrılır.">
                <DocumentKinds />
              </Feature>
              <Feature
                className="lg:col-span-3"
                title="Hatırlatma önerileri"
                text="Belgesi eksik harcama, gelmeyen kart ekstresi, uzun süredir belge göndermeyen mükellef. Mesajı sistem hazırlar; okuyup siz gönderirsiniz. Hiçbiri kendiliğinden gitmez."
              >
                <ReminderPreview />
              </Feature>
              <Feature
                className="lg:col-span-3"
                title="Büro ve roller"
                text="Mali müşavir ve eleman ekleyin, kimin hangi mükellefe baktığını belirleyin. Eleman inceler; kesin onay müşavirdedir."
              >
                <TeamPreview />
              </Feature>
            </div>
          </div>
        </section>

        {/* ---------------- Güvenlik ---------------- */}
        <section id="guvenlik" className="scroll-mt-20 bg-lacivert-950 text-white">
          <div className="mx-auto max-w-6xl px-6 py-24">
            <p className="font-mono text-[13px] font-medium text-lacivert-300">Güvenlik ve KVKK</p>
            <h2 className="mt-3 max-w-2xl text-3xl font-semibold tracking-[-0.02em] text-balance sm:text-[40px] sm:leading-[1.1]">
              Mükellefin verisi büronuzun sorumluluğunda kalır.
            </h2>
            <ul className="mt-14 grid gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10 md:grid-cols-3">
              {TRUST.map((t) => (
                <li key={t.title} className="bg-lacivert-950 p-7">
                  <t.icon className="size-5 text-lacivert-300" aria-hidden />
                  <h3 className="mt-5 text-lg font-semibold">{t.title}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-lacivert-200">{t.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ---------------- Paketler ---------------- */}
        <section id="paketler" className="scroll-mt-20 border-b border-cizgi">
          <div className="mx-auto max-w-6xl px-6 py-24">
            <SectionIntro eyebrow="Paketler" title="Tek başınıza da, büro olarak da.">
              Aylık abonelik. Deneme süresince bütün özellikler açık.
            </SectionIntro>
            <div className="mt-14 grid gap-4 md:grid-cols-2">
              <Plan
                icon={User}
                title="Tek başına çalışan SMMM"
                text="Tek kullanıcı. Fiyat, ekleyebileceğiniz mükellef sayısına göre kademeli."
                items={["WhatsApp'tan fiş, fatura, e-Fatura ve ekstre", "Vergi kuralı kontrolü ve ön onay", "Luca, Logo, Mikro, Zirve ve Excel çıktısı"]}
              />
              <Plan
                icon={Building2}
                title="Büro"
                text="Birden çok mali müşavir ve eleman. Fiyat, kullanıcı ve mükellef sayısına göre."
                items={["Tek kişilik paketteki her şey", "Roller ve mükellef atama", "Türkiye'deki sunucuda kurulum seçeneği"]}
              />
            </div>
          </div>
        </section>

        {/* ---------------- Son çağrı ---------------- */}
        <section className="bg-gri-50">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-8 px-6 py-20 md:flex-row md:items-center">
            <div>
              <h2 className="text-3xl font-semibold tracking-[-0.02em] text-balance">Örnek mükelleflerle şimdi deneyin.</h2>
              <p className="mt-3 text-lg text-gri-600">Kurulum gerekmez. Deneme turu her ekranı tek tek gösterir.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/kayit"
                className="inline-flex h-12 items-center gap-2 rounded-lg bg-lacivert-950 px-6 text-base font-semibold text-white shadow-kart transition-colors hover:bg-lacivert-800"
              >
                Ücretsiz deneyin <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Link
                href="/giris"
                className="inline-flex h-12 items-center rounded-lg bg-white px-5 text-base font-semibold text-lacivert-950 ring-1 ring-inset ring-gri-300 transition-colors hover:ring-gri-400"
              >
                Giriş yap
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-cizgi bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5" aria-label="DefterdarAI ana sayfa">
          <LogoMark size={32} />
          <Wordmark className="hidden text-lg min-[420px]:inline" />
        </Link>
        <nav aria-label="Sayfa bölümleri" className="hidden items-center gap-6 md:flex">
          {NAV.map(([href, label]) => (
            <a key={href} href={href} className="text-[15px] font-medium text-gri-600 transition-colors hover:text-lacivert-950">
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link href="/giris" className="inline-flex h-9 items-center whitespace-nowrap rounded-lg px-2 text-[15px] font-semibold text-lacivert-950 hover:bg-gri-100 sm:px-3">
            Giriş yap
          </Link>
          <Link
            href="/kayit"
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-lacivert-950 px-4 text-[15px] font-semibold text-white transition-colors hover:bg-lacivert-800"
          >
            Ücretsiz deneyin
          </Link>
        </div>
      </div>
    </header>
  );
}

const FOOTER: Array<{ title: string; links: Array<[string, string]> }> = [
  {
    title: "Ürün",
    links: [
      ["/mukellefler", "Mükellefler"],
      ["/fisler", "Fişler ve faturalar"],
      ["/mutabakat", "Ekstre kontrolü"],
      ["/whatsapp", "WhatsApp"],
      ["/aktarim", "Programa aktar"],
    ],
  },
  {
    title: "Hesap",
    links: [
      ["/kayit", "Ücretsiz deneyin"],
      ["/giris", "Giriş yap"],
      ["/paketler", "Paketler"],
      ["/buro", "Büro ve kullanıcılar"],
    ],
  },
];

function SiteFooter() {
  return (
    <footer className="border-t border-cizgi bg-white">
      <div className="mx-auto grid max-w-6xl gap-10 px-6 py-14 md:grid-cols-[1.5fr_1fr_1fr]">
        <div>
          <Link href="/" className="flex items-center gap-2.5">
            <LogoMark size={28} />
            <Wordmark />
          </Link>
          <p className="mt-4 max-w-xs text-[15px] leading-relaxed text-gri-600">Türkiye&apos;deki mali müşavirler için yapay zekâ asistanı.</p>
          <p className="mt-6 flex items-center gap-2 text-[13px] text-gri-500">
            <ScanSearch className="size-4 shrink-0" aria-hidden />
            Belge okuma: Meta Muse Glimmer
          </p>
        </div>
        {FOOTER.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <p className="text-[13px] font-semibold text-gri-500">{col.title}</p>
            <ul className="mt-4 space-y-2.5">
              {col.links.map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className="text-[15px] text-gri-700 transition-colors hover:text-lacivert-950">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-cizgi">
        <p className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-5 text-[13px] text-gri-500">
          <span>© 2026 DefterdarAI</span>
          <span className="flex items-center gap-1.5">
            <Lock className="size-3.5" aria-hidden />
            TC kimlik ve IBAN numaraları yapay zekâya gönderilmeden gizlenir.
          </span>
        </p>
      </div>
    </footer>
  );
}

function SectionIntro({ eyebrow, title, children }: { eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div className="max-w-2xl">
      <p className="font-mono text-[13px] font-medium text-lacivert-700">{eyebrow}</p>
      <h2 className="mt-3 text-3xl font-semibold tracking-[-0.02em] text-balance sm:text-[40px] sm:leading-[1.1]">{title}</h2>
      <p className="mt-4 text-lg leading-relaxed text-gri-600 text-pretty">{children}</p>
    </div>
  );
}

function Feature({ title, text, children, className }: { title: string; text: string; children: ReactNode; className?: string }) {
  return (
    <article className={cn("flex flex-col rounded-xl border border-cizgi bg-gri-50 p-6 sm:p-7", className)}>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-gri-600">{text}</p>
      <div className="mt-auto pt-7">{children}</div>
    </article>
  );
}

function Plan({ icon: Icon, title, text, items }: { icon: typeof User; title: string; text: string; items: string[] }) {
  return (
    <article className="flex flex-col rounded-xl border border-cizgi bg-white p-7 shadow-kart">
      <span className="grid size-10 place-items-center rounded-lg bg-lacivert-50 text-lacivert-700">
        <Icon className="size-5" aria-hidden />
      </span>
      <h3 className="mt-5 text-xl font-semibold">{title}</h3>
      <p className="mt-2 text-[15px] leading-relaxed text-gri-600">{text}</p>
      <ul className="mt-6 space-y-2.5 border-t border-gri-100 pt-6">
        {items.map((item) => (
          <li key={item} className="flex gap-2.5 text-[15px] text-gri-700">
            <Check className="mt-0.5 size-4 shrink-0 text-lacivert-600" aria-hidden />
            {item}
          </li>
        ))}
      </ul>
      <Link href="/kayit" className="mt-8 inline-flex items-center gap-1 self-start text-[15px] font-semibold text-lacivert-700 hover:underline">
        Ücretsiz deneyin <ArrowRight className="size-4" aria-hidden />
      </Link>
    </article>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-gri-100 px-1.5 py-0.5 font-mono text-[13px] font-semibold text-lacivert-950">{children}</code>;
}

function Status({ tone, children }: { tone: "critical" | "warning"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "whitespace-nowrap rounded px-1.5 py-0.5 text-[13px] font-semibold ring-1 ring-inset",
        tone === "critical" ? "bg-hata-zemin text-hata-yazi ring-hata-cizgi" : "bg-uyari-zemin text-uyari-yazi ring-uyari-cizgi",
      )}
    >
      {children}
    </span>
  );
}
