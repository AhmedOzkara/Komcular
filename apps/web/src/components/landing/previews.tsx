"use client";

import {
  BellRing,
  CircleCheck,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FileX,
  MessageCircle,
  Paperclip,
  Send,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { Badge, ReceiptStatusBadge } from "@/components/ui";
import { cn, formatTL } from "@/lib/format";
import type { ReceiptStatus } from "@/lib/types";

/*
 * Açılış sayfasındaki ürün görünümleri. Panelin gerçek bileşenleriyle (Badge, durum rozetleri, renk
 * jetonları) çizilir; içerik örnek mükellefin (TeknoYıldız) örnek fişleridir. Ekran okuyucudan gizlidir,
 * anlamı çevresindeki metin taşır.
 */

/** Uygulama penceresi çerçevesi: panelin üst çubuğunu taklit eder. */
function AppFrame({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-cizgi bg-white shadow-kart-ust", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-gri-100 bg-gri-50/70 px-4 py-2.5">
        <p className="text-[13px] font-semibold text-lacivert-950">{title}</p>
        <p className="hidden text-[12px] text-gri-500 sm:block">TeknoYıldız Yazılım Ltd. Şti. · Aralık 2026</p>
      </div>
      {children}
    </div>
  );
}

const ROWS: Array<{ date: string; merchant: string; total: number; status: ReceiptStatus; note: string; active?: boolean }> = [
  { date: "04.12", merchant: "OFISTIM KIRTASIYE", total: 1020, status: "pre_approved", note: "Sorun yok" },
  { date: "03.12", merchant: "OPET PETROLCULUK A.S.", total: 2400, status: "pre_approved", note: "Binek araç: %70 gider, %30 KKEG", active: true },
  { date: "03.12", merchant: "MEDIA MARKT TURKEY", total: 13500, status: "invalid", note: "12.000 TL fatura sınırı aşıldı" },
  { date: "02.12", merchant: "KARAKÖY LOKANTASI", total: 2385, status: "pre_approved", note: "Alkol satırı KKEG'ye ayrıldı" },
  { date: "02.12", merchant: "SHELL & TURCAS PETROL", total: 1800, status: "needs_review", note: "Plaka mükellefte kayıtlı değil" },
];

const FILTERS = [
  ["Tümü", 9],
  ["Ön Onaylı", 3],
  ["İnceleme Bekliyor", 1],
  ["Hatalı", 2],
] as const;

/** Açılıştaki ana görüntü: fiş listesi + seçili fişin vergi ayrımı ve yevmiye kaydı. */
export function HeroPreview() {
  return (
    <div className="relative" aria-hidden>
      <AppFrame title="Fişler ve Faturalar">
        <div className="flex flex-wrap gap-1.5 border-b border-gri-100 px-4 py-3">
          {FILTERS.map(([label, n], i) => (
            <span
              key={label}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold ring-1 ring-inset",
                i === 0 ? "bg-lacivert-950 text-white ring-lacivert-950" : "bg-white text-gri-700 ring-gri-300",
              )}
            >
              {label}
              <span className={cn("rounded-full px-1.5 tabular", i === 0 ? "bg-white/25" : "bg-gri-100")}>{n}</span>
            </span>
          ))}
        </div>
        <ul className="divide-y divide-gri-100 text-[13px]">
          {ROWS.map((r) => (
            <li key={r.merchant} className={cn("grid grid-cols-[44px_1fr_auto] items-center gap-x-3 px-4 py-2.5 sm:grid-cols-[44px_1fr_96px_auto]", r.active && "bg-lacivert-50/70")}>
              <span className="tabular text-gri-500">{r.date}</span>
              <span className="min-w-0">
                <span className="block truncate font-semibold text-lacivert-950">{r.merchant}</span>
                <span className="block truncate text-[12px] text-gri-600">{r.note}</span>
              </span>
              <span className="hidden text-right font-semibold tabular text-lacivert-950 sm:block">{formatTL(r.total)}</span>
              <ReceiptStatusBadge status={r.status} className="text-[11px]" />
            </li>
          ))}
        </ul>
      </AppFrame>

      <div className="relative -mt-8 ml-6 sm:ml-auto sm:w-[380px] lg:absolute lg:-right-6 lg:top-[57%] lg:mt-0 lg:w-[370px]">
        <JournalCard />
      </div>
    </div>
  );
}

const SPLIT = [
  { label: "Gider (770)", value: 1400, color: "bg-split-expense" },
  { label: "KDV (191)", value: 280, color: "bg-split-vat" },
  { label: "KKEG (689)", value: 720, color: "bg-split-kkeg" },
];

const JOURNAL = [
  { code: "770.01", name: "Genel Yönetim Gid. - Akaryakıt", debit: 1400 },
  { code: "191.01", name: "İndirilecek KDV", debit: 280 },
  { code: "689.01", name: "KKEG (Binek Araç %30)", debit: 720 },
  { code: "309.01", name: "Ticari Kredi Kartları", credit: 2400 },
];

/** OPET fişi: 2.000 TL motorin + %20 KDV, binek araç. 770/191 %70, 689 %30; ödeme şirket kartı (309). */
export function JournalCard() {
  return (
    <div className="overflow-hidden rounded-xl border border-cizgi bg-white shadow-[0_24px_48px_-12px_rgb(11_21_48/0.25)]">
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div>
          <p className="text-[13px] font-semibold text-lacivert-950">OPET PETROLCULUK A.S.</p>
          <p className="text-[12px] text-gri-600">Motorin · 34 TKN 01 binek araç · şirket kartı</p>
        </div>
        <p className="text-[15px] font-bold tabular text-lacivert-950">{formatTL(2400)}</p>
      </div>
      <div className="px-4 pt-3">
        <div className="flex h-2 gap-[2px] overflow-hidden rounded-full">
          {SPLIT.map((s) => (
            <span key={s.label} className={cn("h-full first:rounded-l-full last:rounded-r-full", s.color)} style={{ width: `${(s.value / 2400) * 100}%` }} />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gri-600">
          {SPLIT.map((s) => (
            <span key={s.label} className="flex items-center gap-1.5">
              <span className={cn("size-2 rounded-sm", s.color)} />
              {s.label} <span className="font-semibold tabular text-lacivert-950">{formatTL(s.value)}</span>
            </span>
          ))}
        </div>
      </div>
      <table className="mt-3 w-full text-[12px]">
        <thead className="border-y border-gri-200 bg-gri-50 text-left text-[11px] font-semibold text-gri-600">
          <tr>
            <th className="px-4 py-1.5">Hesap</th>
            <th className="px-2 py-1.5 text-right">Borç</th>
            <th className="px-4 py-1.5 text-right">Alacak</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gri-100">
          {JOURNAL.map((j) => (
            <tr key={j.code} className={cn(j.code.startsWith("689") && "bg-uyari-zemin/60")}>
              <td className={cn("px-4 py-1.5", !!j.credit && "pl-7")}>
                <span className="font-mono font-semibold text-lacivert-950">{j.code}</span> <span className="text-gri-600">{j.name}</span>
              </td>
              <td className="px-2 py-1.5 text-right tabular">{j.debit ? formatTL(j.debit) : ""}</td>
              <td className="px-4 py-1.5 text-right tabular">{j.credit ? formatTL(j.credit) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between gap-2 border-t border-gri-200 bg-gri-50 px-4 py-2.5">
        <Badge tone="good" icon={CircleCheck} className="text-[11px]">
          Borç = Alacak
        </Badge>
        <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-bilgi-yazi">
          <ShieldCheck className="size-3.5" /> Onayınızı bekliyor
        </span>
      </div>
    </div>
  );
}

/** Adım 1: mükellefin WhatsApp'tan gönderdiği fiş ve otomatik yanıt. */
export function WhatsappVignette() {
  return (
    <div className="wa-wallpaper space-y-2 rounded-lg p-3" aria-hidden>
      <div className="ml-auto w-fit max-w-[85%] rounded-lg rounded-tr-none bg-wa-out px-2.5 py-2 text-[12px] text-gri-800 shadow-sm">
        <span className="flex items-center gap-1.5 font-medium">
          <Paperclip className="size-3.5 text-gri-500" /> Fiş fotoğrafı
        </span>
        <span className="mt-0.5 block text-right text-[10px] text-gri-500">09:41</span>
      </div>
      <div className="w-fit max-w-[90%] rounded-lg rounded-tl-none bg-white px-2.5 py-2 text-[12px] leading-snug text-gri-800 shadow-sm">
        <span className="flex gap-1.5">
          <CircleCheck className="mt-px size-3.5 shrink-0 text-basari-dolgu" />
          <span>OPET 2.400,00 ₺ okundu. Binek araç: %70 gider, %30 KKEG. Müşavirinizin onayına iletildi.</span>
        </span>
        <span className="mt-0.5 block text-right text-[10px] text-gri-500">09:41</span>
      </div>
    </div>
  );
}

const CHECKS: Array<{ text: string; tone: "good" | "warning" | "critical" }> = [
  { text: "Toplam ve KDV satırlarla tutarlı", tone: "good" },
  { text: "Mükerrer değil (VKN + no + tarih + tutar)", tone: "good" },
  { text: "Plaka kayıtlı: 34 TKN 01, binek", tone: "good" },
  { text: "12.000 TL fatura sınırının altında", tone: "good" },
];

/** Adım 2: kod tarafındaki kontroller. */
export function ChecksVignette() {
  return (
    <ul className="space-y-1.5 rounded-lg border border-gri-200 bg-white p-3 text-[12px]" aria-hidden>
      {CHECKS.map((c) => (
        <li key={c.text} className="flex items-center gap-2 text-gri-700">
          <CircleCheck className="size-3.5 shrink-0 text-basari-dolgu" />
          {c.text}
        </li>
      ))}
    </ul>
  );
}

/** Adım 3: muhasebe programına aktarım dosyaları. */
export function ExportVignette() {
  const files: Array<[string, string]> = [
    ["Luca", "Excel / CSV"],
    ["Logo", "XML"],
    ["Mikro", "CSV"],
    ["Zirve", "CSV"],
  ];
  return (
    <ul className="grid grid-cols-2 gap-1.5" aria-hidden>
      {files.map(([program, format]) => (
        <li key={program} className="flex items-center justify-between gap-2 rounded-lg border border-gri-200 bg-white px-2.5 py-2">
          <span>
            <span className="block text-[12px] font-semibold text-lacivert-950">{program}</span>
            <span className="block text-[11px] text-gri-500">{format}</span>
          </span>
          <Download className="size-3.5 text-lacivert-700" />
        </li>
      ))}
    </ul>
  );
}

const RECON_TILES: Array<{ label: string; n: number; icon: LucideIcon; tone: string }> = [
  { label: "Eşleşti", n: 18, icon: CircleCheck, tone: "text-basari-dolgu" },
  { label: "Kontrol edin", n: 2, icon: Eye, tone: "text-uyari-dolgu" },
  { label: "Fişi yok", n: 3, icon: FileX, tone: "text-hata-dolgu" },
  { label: "Diğer", n: 4, icon: FileSpreadsheet, tone: "text-gri-500" },
];

/** Ekstre mutabakatı: özet kutular ve fişi gelmeyen bir harcama. */
export function ReconPreview() {
  return (
    <div aria-hidden>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {RECON_TILES.map((t) => (
          <div key={t.label} className="rounded-lg border border-gri-200 bg-white p-3">
            <p className="flex items-center gap-1.5 text-[12px] font-semibold text-lacivert-950">
              <t.icon className={cn("size-3.5", t.tone)} /> {t.label}
            </p>
            <p className="mt-1 text-2xl font-bold tabular text-lacivert-950">{t.n}</p>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gri-200 bg-white px-3 py-2.5 text-[12px]">
        <span className="min-w-0">
          <span className="block font-semibold text-lacivert-950">BEYAZ OFIS MOBILYA · 28.11.2026</span>
          <span className="block text-gri-600">Kart ekstresinde var, belgesi gelmedi</span>
        </span>
        <span className="flex items-center gap-2">
          <span className="font-semibold tabular text-lacivert-950">{formatTL(1245.9)}</span>
          <span className="inline-flex items-center gap-1 rounded-md bg-lacivert-950 px-2 py-1 text-[11px] font-semibold text-white">
            <MessageCircle className="size-3" /> WhatsApp&apos;tan sor
          </span>
        </span>
      </div>
    </div>
  );
}

const REMINDERS: Array<{ icon: LucideIcon; title: string; priority: string; tone: "critical" | "warning"; text: string }> = [
  { icon: FileX, title: "3 harcamanın belgesi eksik", priority: "Öncelikli", tone: "critical", text: "Ekstrede var, fişi ya da faturası gelmedi." },
  { icon: BellRing, title: "Kart ekstresi gelmedi", priority: "Orta", tone: "warning", text: "Aralık dönemi ekstresi yüklenmedi; fişler eşleştirilemiyor." },
];

/** Hatırlatma önerileri: sistem önerir, müşavir gönderir. */
export function ReminderPreview() {
  return (
    <ul className="divide-y divide-gri-100 overflow-hidden rounded-lg border border-gri-200 bg-white text-[12px]" aria-hidden>
      {REMINDERS.map((r) => (
        <li key={r.title} className="flex items-start justify-between gap-3 p-3">
          <span className="flex min-w-0 gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-gri-100 text-gri-600">
              <r.icon className="size-3.5" />
            </span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-1.5 font-semibold text-lacivert-950">
                {r.title}
                <Badge tone={r.tone} className="px-1.5 py-0 text-[10px]">
                  {r.priority}
                </Badge>
              </span>
              <span className="mt-0.5 block text-gri-600">{r.text}</span>
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-lacivert-950 px-2 py-1 text-[11px] font-semibold text-white">
            <Send className="size-3" /> Gönder
          </span>
        </li>
      ))}
    </ul>
  );
}

const TEAM: Array<{ initials: string; name: string; role: string; tone: "violet" | "neutral"; companies: number }> = [
  { initials: "AD", name: "Ayşe Demir", role: "Büro sahibi", tone: "violet", companies: 1 },
  { initials: "MK", name: "Mehmet Kaya", role: "Mali müşavir", tone: "violet", companies: 2 },
  { initials: "ZA", name: "Zeynep Arslan", role: "Eleman", tone: "neutral", companies: 2 },
];

/** Büro: kullanıcılar ve rolleri. */
export function TeamPreview() {
  return (
    <ul className="space-y-1.5" aria-hidden>
      {TEAM.map((u) => (
        <li key={u.initials} className="flex items-center justify-between gap-3 rounded-lg border border-gri-200 bg-white px-3 py-2 text-[12px]">
          <span className="flex items-center gap-2">
            <span className="grid size-7 place-items-center rounded-md bg-lacivert-950 text-[10px] font-bold text-white">{u.initials}</span>
            <span className="font-semibold text-lacivert-950">{u.name}</span>
          </span>
          <span className="flex items-center gap-2">
            <span className="hidden text-gri-500 sm:inline">{u.companies} mükellef</span>
            <Badge tone={u.tone} className="px-1.5 py-0 text-[10px]">
              {u.role}
            </Badge>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Belge türleri: WhatsApp'tan ya da panelden gelen her şey. */
export function DocumentKinds() {
  const kinds = ["ÖKC fişi", "e-Arşiv PDF", "e-Fatura XML / ZIP", "Banka ekstresi", "Kart ekstresi (Excel / CSV)"];
  return (
    <ul className="flex flex-wrap gap-1.5" aria-hidden>
      {kinds.map((k) => (
        <li key={k} className="inline-flex items-center gap-1.5 rounded-md border border-gri-200 bg-white px-2 py-1 text-[12px] font-medium text-gri-700">
          <FileText className="size-3.5 text-gri-500" /> {k}
        </li>
      ))}
    </ul>
  );
}
