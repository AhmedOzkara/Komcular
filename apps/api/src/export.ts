// Luca / Logo / Mikro / Zirve muhasebe programlarına aktarım dosyası ve büroya özel Excel çalışma kitabı üretimi.
// Her fiş ayrı bir mahsup fişi olur. Dosya üretilmeden önce her fişte Borç = Alacak denkliği
// kuruş (tam sayı) üzerinden doğrulanır; denk olmayan fiş varsa dosya hiç üretilmez.
import { toKurus } from "./core/journal";
import { HttpError } from "./http";
import { listReceipts } from "./repo";
import type { CompanyProfile, DocumentType, JournalEntry, ReceiptStatus, StoredReceipt } from "./types";
import { writeXlsx, type CellValue } from "./xlsxWriter";

/** excel_xlsx: büroya özel çalışma kitabı (Özet, Belgeler, Satırlar, Yevmiye); ekip onaylı. */
export const EXPORT_FORMATS = ["luca_csv", "logo_xml", "mikro_csv", "zirve_csv", "excel_xlsx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportFile {
  fileName: string;
  contentType: string;
  body: Buffer;
  voucherCount: number;
  /** skipUnbalanced=true iken Borç = Alacak denetiminden geçemediği için dosyaya alınmayan fişler. */
  skipped: Array<{ id: string; problem: string }>;
}

/** 422 makine kodu: dosya, denetimden geçmeyen fiş(ler) yüzünden üretilmedi; istemci atlayarak indirmeyi önerebilir. */
export const EXPORT_UNBALANCED = "EXPORT_UNBALANCED";

interface Voucher {
  receipt: StoredReceipt;
  /** yyyy-mm-dd (sıralama için) */
  isoDate: string;
  /** gg.aa.yyyy */
  date: string;
  /** Fiş başlık açıklaması: satıcı + belge türü/no + sistem fiş kimliği */
  description: string;
  documentNo: string;
  documentLabel: string;
  entries: JournalEntry[];
  totalK: number;
}

const DOCUMENT_LABELS: Record<DocumentType, string> = {
  okc_fisi: "ÖKC Fişi",
  e_arsiv: "e-Arşiv Fatura",
  fatura: "Fatura",
  unknown: "Diğer",
};

const istanbulDate = (d: Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(d); // yyyy-mm-dd

/** yyyy-mm-dd → gg.aa.yyyy */
const trDate = (iso: string): string => {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
};

/** Kuruş → "1400,00" (CSV, Türkçe Excel) veya "1400.00" (XML). Tutarlar hiçbir zaman negatif değildir. */
const money = (kurus: number, sep: "," | "."): string =>
  `${Math.floor(kurus / 100)}${sep}${String(kurus % 100).padStart(2, "0")}`;

// ---------------------------------------------------------------- doğrulama

/** Yevmiye satırlarını denetler; sorun varsa açıklamasını, yoksa null döner. */
function voucherProblem(receipt: StoredReceipt, company: CompanyProfile): string | null {
  const entries = receipt.journalEntries;
  if (!Array.isArray(entries) || entries.length < 2) return "yevmiye satırı yok";

  let debitK = 0;
  let creditK = 0;
  for (const e of entries) {
    const validAmount = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
    if (typeof e.accountCode !== "string" || !e.accountCode.trim()) return "hesap kodu boş satır var";
    if (!validAmount(e.debit) || !validAmount(e.credit)) return `${e.accountCode} satırında geçersiz tutar`;
    const d = toKurus(e.debit);
    const c = toKurus(e.credit);
    if ((d > 0) === (c > 0)) return `${e.accountCode} satırı yalnızca Borç ya da yalnızca Alacak taşımalı`;
    debitK += d;
    creditK += c;
  }
  if (debitK !== creditK) {
    return `Borç (${money(debitK, ",")}) ≠ Alacak (${money(creditK, ",")})`;
  }

  // Şirketin defter türü fiş analizinden sonra değiştiyse hesap kodları yanlış plana aittir.
  const defterBeyan = entries.every((e) => e.accountCode.startsWith("DB."));
  const tdhp = entries.every((e) => !e.accountCode.startsWith("DB."));
  if (company.ledgerType === "bilanco" && !tdhp) return "Defter-Beyan kodlarıyla analiz edilmiş; bilanço için yeniden analiz edin";
  if (company.ledgerType === "isletme" && !defterBeyan) return "TDHP kodlarıyla analiz edilmiş; işletme defteri için yeniden analiz edin";
  return null;
}

function toVoucher(receipt: StoredReceipt): Voucher {
  const isoDate = receipt.receiptDate ?? istanbulDate(new Date(receipt.createdAt));
  const documentLabel = DOCUMENT_LABELS[receipt.documentType] ?? DOCUMENT_LABELS.unknown;
  const merchant = receipt.merchantName?.trim() || "Bilinmeyen satıcı";
  const documentNo = receipt.receiptNo?.trim() || receipt.id;
  return {
    receipt,
    isoDate,
    date: trDate(isoDate),
    description: `${merchant} - ${documentLabel} No ${documentNo} (${receipt.id})`,
    documentNo,
    documentLabel,
    entries: receipt.journalEntries,
    totalK: receipt.journalEntries.reduce((sum, e) => sum + toKurus(e.debit), 0),
  };
}

// ---------------------------------------------------------------- CSV (Luca / Mikro / Zirve)

/**
 * Metin hücresi: satır sonları tek satıra iner, ';' veya '"' içeriyorsa tırnaklanır.
 * '=', '+', '-', '@' ile başlayan değerlerin başına ' eklenir: fiş üzerindeki satıcı adı
 * OCR'dan gelir ve Excel'de formül olarak çalıştırılmamalıdır (CSV injection).
 */
function csvCell(value: string): string {
  let s = value.replace(/[\r\n\t]+/g, " ").trim();
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  if (/[;"]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

interface CsvRow {
  v: Voucher;
  no: number;
  line: number;
  e: JournalEntry;
}
type CsvColumn = [header: string, value: (r: CsvRow) => string];

const debit = (r: CsvRow) => money(toKurus(r.e.debit), ",");
const credit = (r: CsvRow) => money(toKurus(r.e.credit), ",");

// Sütunlar programların Excel/CSV muhasebe fişi aktarım şablonlarındaki adlarla eşleşir.
const CSV_LAYOUTS: Record<Exclude<ExportFormat, "logo_xml" | "excel_xlsx">, CsvColumn[]> = {
  luca_csv: [
    ["Fiş No", (r) => String(r.no)],
    ["Fiş Tarihi", (r) => r.v.date],
    ["Fiş Açıklama", (r) => r.v.description],
    ["Hesap Kodu", (r) => r.e.accountCode],
    ["Evrak No", (r) => r.v.documentNo],
    ["Evrak Tarihi", (r) => r.v.date],
    ["Detay Açıklama", (r) => r.e.accountName],
    ["Borç", debit],
    ["Alacak", credit],
    ["Belge Türü", (r) => r.v.documentLabel],
  ],
  mikro_csv: [
    ["Fiş Tarihi", (r) => r.v.date],
    ["Fiş No", (r) => String(r.no)],
    ["Fiş Tipi", () => "Mahsup"],
    ["Satır No", (r) => String(r.line)],
    ["Hesap Kodu", (r) => r.e.accountCode],
    ["Hesap Adı", (r) => r.e.accountName],
    ["Açıklama", (r) => r.v.description],
    ["Borç", debit],
    ["Alacak", credit],
    ["Belge No", (r) => r.v.documentNo],
    ["Belge Tarihi", (r) => r.v.date],
  ],
  zirve_csv: [
    ["Tarih", (r) => r.v.date],
    ["Fiş No", (r) => String(r.no)],
    ["Fiş Türü", () => "Mahsup"],
    ["Hesap Kodu", (r) => r.e.accountCode],
    ["Hesap Adı", (r) => r.e.accountName],
    ["Açıklama", (r) => r.v.description],
    ["Borç", debit],
    ["Alacak", credit],
    ["Evrak No", (r) => r.v.documentNo],
    ["Evrak Tarihi", (r) => r.v.date],
    ["Belge Türü", (r) => r.v.documentLabel],
  ],
};

function renderCsv(vouchers: Voucher[], columns: CsvColumn[]): string {
  const lines = [columns.map(([header]) => header).join(";")];
  vouchers.forEach((v, i) => {
    v.entries.forEach((e, j) => {
      const row: CsvRow = { v, no: i + 1, line: j + 1, e };
      lines.push(columns.map(([, value]) => csvCell(value(row))).join(";"));
    });
  });
  // UTF-8 BOM: Türkçe Excel dosyayı çift tıkla açınca ç/ğ/ı/ö/ş/ü bozulmaz. CRLF: Excel satır sonu.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

// ---------------------------------------------------------------- Logo (GL_VOUCHERS XML)

const xml = (s: string): string =>
  s
    .replace(/[\r\n\t]+/g, " ") // tek satırlık alanlar
    .replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "") // XML 1.0'da geçersiz karakterler
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** Logo Objects mahsup fişi (TYPE 4). NUMBER "~" → fiş numarasını Logo otomatik verir. SIGN: 0 Borç, 1 Alacak. */
function renderLogoXml(vouchers: Voucher[]): string {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', "<GL_VOUCHERS>"];
  for (const v of vouchers) {
    const total = money(v.totalK, ".");
    out.push(
      '  <GL_VOUCHER DBOP="INS">',
      "    <TYPE>4</TYPE>",
      "    <NUMBER>~</NUMBER>",
      `    <DATE>${v.date}</DATE>`,
      `    <NOTES1>${xml(v.description)}</NOTES1>`,
      `    <TOTAL_DEBIT>${total}</TOTAL_DEBIT>`,
      `    <TOTAL_CREDIT>${total}</TOTAL_CREDIT>`,
      "    <TRANSACTIONS>",
    );
    v.entries.forEach((e, j) => {
      const d = toKurus(e.debit);
      out.push(
        "      <TRANSACTION>",
        `        <GLACCODE>${xml(e.accountCode)}</GLACCODE>`,
        d > 0 ? "        <SIGN>0</SIGN>" : "        <SIGN>1</SIGN>",
        d > 0 ? `        <DEBIT>${money(d, ".")}</DEBIT>` : `        <CREDIT>${money(toKurus(e.credit), ".")}</CREDIT>`,
        `        <LINENO>${j + 1}</LINENO>`,
        `        <DESCRIPTION>${xml(e.accountName)}</DESCRIPTION>`,
        `        <DOC_NUMBER>${xml(v.documentNo)}</DOC_NUMBER>`,
        `        <DOC_DATE>${v.date}</DOC_DATE>`,
        "      </TRANSACTION>",
      );
    });
    out.push("    </TRANSACTIONS>", "  </GL_VOUCHER>");
  }
  out.push("</GL_VOUCHERS>");
  return `${out.join("\r\n")}\r\n`;
}

// ---------------------------------------------------------------- dışa açık API

/** Saf fonksiyon: verilen fişlerden aktarım dosyası üretir (DB'ye dokunmaz). */
export function renderExport(
  company: CompanyProfile,
  format: ExportFormat,
  receipts: StoredReceipt[],
  generatedAt: Date = new Date(),
  options: { skipUnbalanced?: boolean } = {},
): ExportFile {
  if (format === "logo_xml" && company.ledgerType === "isletme") {
    throw new HttpError(
      422,
      "Logo GL_VOUCHERS yevmiye fişi yalnızca bilanço esasındaki (TDHP) mükellefler için üretilir. İşletme defteri için luca_csv, mikro_csv veya zirve_csv seçin.",
    );
  }
  if (receipts.length === 0) {
    throw new HttpError(422, "Aktarılacak onaylı fiş yok. Önce fişleri onaylayın veya ön onaylı fişleri dahil edin.");
  }

  if (format === "excel_xlsx") {
    // Döküm amaçlı: yevmiyesi dengesiz belge dosyayı engellemez, yalnız Yevmiye sayfasına alınmaz (Özet'te yazar).
    const safeId = company.id.replace(/[^A-Za-z0-9_-]/g, "");
    return {
      fileName: `belgeler_${safeId}_${istanbulDate(generatedAt)}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      body: renderExcel(company, receipts, generatedAt).body,
      voucherCount: receipts.length,
      skipped: [],
    };
  }

  const problems = receipts
    .map((r) => ({ id: r.id, problem: voucherProblem(r, company) }))
    .filter((p): p is { id: string; problem: string } => p.problem !== null);
  // Varsayılan: tek sorunlu fiş bile dosyayı durdurur (onaylı fiş habersizce defterden düşmesin).
  // skipUnbalanced=true: müşavir bilerek seçerse sorunlu fişler atlanır, kalanlarla dosya üretilir.
  if (problems.length > 0 && (!options.skipUnbalanced || problems.length === receipts.length)) {
    throw new HttpError(
      422,
      `Borç = Alacak denetimi geçilemedi, dosya üretilmedi: ${problems.map((p) => `${p.id} (${p.problem})`).join("; ")}`,
      EXPORT_UNBALANCED,
    );
  }
  const skippedIds = new Set(problems.map((p) => p.id));

  const vouchers = receipts
    .filter((r) => !skippedIds.has(r.id))
    .map(toVoucher)
    .sort((a, b) => a.isoDate.localeCompare(b.isoDate) || a.receipt.id.localeCompare(b.receipt.id, "en", { numeric: true }));

  const program = format.split("_")[0];
  const safeId = company.id.replace(/[^A-Za-z0-9_-]/g, "");
  const baseName = `${program}_${safeId}_${istanbulDate(generatedAt)}`;

  if (format === "logo_xml") {
    return {
      fileName: `${baseName}.xml`,
      contentType: "application/xml; charset=utf-8",
      body: Buffer.from(renderLogoXml(vouchers), "utf8"),
      voucherCount: vouchers.length,
      skipped: problems,
    };
  }
  return {
    fileName: `${baseName}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: Buffer.from(renderCsv(vouchers, CSV_LAYOUTS[format]), "utf8"),
    voucherCount: vouchers.length,
    skipped: problems,
  };
}

/** GET /api/export: onaylı (isteğe bağlı ön onaylı) fişlerden aktarım dosyası. */
export function buildExport(
  company: CompanyProfile,
  format: ExportFormat,
  options: { includePreApproved: boolean; skipUnbalanced?: boolean; period?: string },
): ExportFile {
  const statuses: ReceiptStatus[] = options.includePreApproved ? ["approved", "pre_approved"] : ["approved"];
  // period ("2026-12"): yalnız o ayın belgeleri; aynı fişler her ay yeniden aktarılıp programda çiftlenmesin.
  const inPeriod = (r: { receiptDate: string | null; createdAt: string }) =>
    !options.period || (r.receiptDate ?? istanbulDate(new Date(r.createdAt))).startsWith(`${options.period}-`);
  const receipts = listReceipts({ companyId: company.id, statuses, excludeOriginallyInvalid: true }).filter(inPeriod);
  return renderExport(company, format, receipts, new Date(), { skipUnbalanced: options.skipUnbalanced });
}

// ---------------------------------------------------------------- Excel (büroya özel çalışma kitabı)

const STATUS_LABELS: Record<ReceiptStatus, string> = {
  pre_approved: "Ön onaylı",
  needs_review: "İnceleme bekliyor",
  invalid: "Hatalı",
  approved: "Onaylandı",
  rejected: "Reddedildi",
};
const PAYMENT_LABELS: Record<string, string> = {
  cash: "Nakit (100 Kasa)",
  company_card: "Şirket kartı",
  personal_card: "Şahsi kart (331)",
  bank_transfer: "Havale / EFT (102)",
  unknown: "Belirsiz",
};
const CATEGORY_LABELS: Record<string, string> = {
  fuel: "Akaryakıt",
  food: "Yemek / temsil",
  alcohol: "Alkol",
  office_supply: "Kırtasiye / ofis",
  electronics: "Elektronik / demirbaş",
  transport: "Ulaşım / araç",
  personal: "Şahsi",
  other: "Diğer",
};
const METHOD_LABELS: Record<string, string> = { qr: "Karekod", ai: "Yapay zekâ", "qr+ai": "Karekod + yapay zekâ", xml: "e-Fatura XML" };

const m = (n: number | null | undefined): CellValue => ({ money: Number(n ?? 0) });
const d = (iso: string | null | undefined): CellValue => (iso ? { date: iso } : null);

function renderExcel(company: CompanyProfile, receipts: StoredReceipt[], generatedAt: Date): { body: Buffer; journalSkipped: number } {
  const sorted = receipts
    .map((r) => ({ r, iso: r.receiptDate ?? istanbulDate(new Date(r.createdAt)) }))
    .sort((a, b) => a.iso.localeCompare(b.iso) || a.r.id.localeCompare(b.r.id, "en", { numeric: true }))
    .map((x) => x.r);

  // Belgeler
  const documents: CellValue[][] = sorted.map((r) => [
    d(r.receiptDate),
    DOCUMENT_LABELS[r.documentType] ?? DOCUMENT_LABELS.unknown,
    r.receiptNo || r.id,
    r.merchantName ?? "",
    r.merchantVkn ?? "",
    PAYMENT_LABELS[r.paymentMethod] ?? r.paymentMethod,
    r.cardLast4 ? `****${r.cardLast4}` : "",
    m(r.subtotal),
    m(r.vatTotal),
    m(r.grandTotal),
    m(r.deductibleExpense),
    m(r.deductibleVat),
    m(r.kkegTotal),
    STATUS_LABELS[r.status] ?? r.status,
    METHOD_LABELS[r.extractionMethod ?? ""] ?? "",
    r.accountantNote ?? "",
    r.decidedBy ?? "",
    r.id,
  ]);
  const total = (key: "subtotal" | "vatTotal" | "grandTotal" | "deductibleExpense" | "deductibleVat" | "kkegTotal") =>
    sorted.reduce((t, r) => t + toKurus(Number(r[key] ?? 0)), 0) / 100;
  documents.push([
    "TOPLAM", null, null, null, null, null, null,
    m(total("subtotal")), m(total("vatTotal")), m(total("grandTotal")),
    m(total("deductibleExpense")), m(total("deductibleVat")), m(total("kkegTotal")),
  ]);

  // Satırlar
  const lines: CellValue[][] = sorted.flatMap((r) =>
    r.lineItems.map((l) => [
      d(r.receiptDate),
      r.receiptNo || r.id,
      r.merchantName ?? "",
      l.description,
      l.quantity,
      l.vatRate,
      m(l.netAmount),
      m(l.vatAmount),
      m(l.grossAmount),
      CATEGORY_LABELS[l.category] ?? l.category,
      l.isKkeg ? (l.kkegRatio === 1 ? "Evet (%100)" : `Evet (%${Math.round(l.kkegRatio * 100)})`) : "Hayır",
      l.reason,
    ]),
  );

  // Yevmiye: yalnızca Borç = Alacak denkliği sağlanan fişler
  let journalSkipped = 0;
  const journal: CellValue[][] = [];
  let no = 0;
  for (const r of sorted) {
    if (voucherProblem(r, company) !== null) {
      journalSkipped++;
      continue;
    }
    const v = toVoucher(r);
    no++;
    for (const e of v.entries) {
      journal.push([no, d(v.isoDate), e.accountCode, e.accountName, v.description, m(e.debit), m(e.credit), v.documentLabel, v.documentNo]);
    }
  }

  // Özet: KDV oranına göre indirilecek KDV, kategoriye göre gider, KKEG
  const byRate = new Map<number, { base: number; vat: number }>();
  const byCategory = new Map<string, { gross: number; kkeg: number }>();
  for (const r of sorted) {
    for (const l of r.lineItems) {
      const deductibleShare = l.isKkeg ? 1 - l.kkegRatio : 1;
      const rate = byRate.get(l.vatRate) ?? { base: 0, vat: 0 };
      rate.base += Math.round(toKurus(l.netAmount) * deductibleShare);
      rate.vat += Math.round(toKurus(l.vatAmount) * deductibleShare);
      byRate.set(l.vatRate, rate);
      const cat = byCategory.get(l.category) ?? { gross: 0, kkeg: 0 };
      cat.gross += toKurus(l.grossAmount);
      cat.kkeg += l.isKkeg ? Math.round(toKurus(l.grossAmount) * l.kkegRatio) : 0;
      byCategory.set(l.category, cat);
    }
  }
  const counts = new Map<string, number>();
  for (const r of sorted) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const summary: CellValue[][] = [
    ["Mükellef", company.name],
    ["VKN", company.vkn],
    ["Defter türü", company.ledgerType === "bilanco" ? "Bilanço esası" : "İşletme defteri"],
    ["Rapor tarihi", { date: istanbulDate(generatedAt) }],
    ["Belge sayısı", sorted.length],
    ...[...counts].map(([status, n]): CellValue[] => [`  ${STATUS_LABELS[status as ReceiptStatus] ?? status}`, n]),
    [null],
    ["KDV oranı", "İndirilebilir matrah", "İndirilecek KDV"],
    ...[...byRate]
      .sort(([a], [b]) => a - b)
      .map(([rate, x]): CellValue[] => [`%${rate}`, m(x.base / 100), m(x.vat / 100)]),
    ["TOPLAM", m(total("deductibleExpense")), m(total("deductibleVat"))],
    [null],
    ["Kategori", "Belge tutarı", "KKEG"],
    ...[...byCategory]
      .sort(([, a], [, b]) => b.gross - a.gross)
      .map(([cat, x]): CellValue[] => [CATEGORY_LABELS[cat] ?? cat, m(x.gross / 100), m(x.kkeg / 100)]),
    ["TOPLAM KKEG", null, m(total("kkegTotal"))],
    [null],
    [
      "Not",
      journalSkipped > 0
        ? `${journalSkipped} belgenin yevmiye taslağı eksik veya dengesiz; Yevmiye sayfasına alınmadı. Bu belgeleri incelemede tamamlayın.`
        : "Tüm belgelerin yevmiye taslağı Borç = Alacak denetiminden geçti.",
    ],
    ["Uyarı", "Yapay zekâ kesin kayıt atmaz (VUK Mük. 227). Tutarlar deterministik vergi motorunca hesaplanır; son onay mali müşavirindir."],
  ];

  const body = writeXlsx(
    [
      { name: "Özet", columns: [{ header: "Özet", width: 30 }, { header: "", width: 22 }, { header: "", width: 20 }], rows: summary, table: false },
      {
        name: "Belgeler",
        columns: [
          { header: "Tarih", width: 12 }, { header: "Belge türü", width: 15 }, { header: "Belge no", width: 20 },
          { header: "Satıcı", width: 32 }, { header: "Satıcı VKN", width: 13 }, { header: "Ödeme", width: 18 },
          { header: "Kart", width: 9 }, { header: "Matrah", width: 13 }, { header: "KDV", width: 12 },
          { header: "Toplam", width: 13 }, { header: "İndirilebilir gider", width: 18 }, { header: "İndirilecek KDV", width: 16 },
          { header: "KKEG", width: 12 }, { header: "Durum", width: 17 }, { header: "Okuma yöntemi", width: 16 },
          { header: "Müşavir notu", width: 30 }, { header: "Karar veren", width: 18 }, { header: "Sistem no", width: 11 },
        ],
        rows: documents,
      },
      {
        name: "Satırlar",
        columns: [
          { header: "Tarih", width: 12 }, { header: "Belge no", width: 20 }, { header: "Satıcı", width: 28 },
          { header: "Kalem", width: 34 }, { header: "Miktar", width: 9 }, { header: "KDV %", width: 8 },
          { header: "Matrah", width: 13 }, { header: "KDV", width: 12 }, { header: "Tutar", width: 13 },
          { header: "Kategori", width: 18 }, { header: "KKEG", width: 12 }, { header: "Gerekçe", width: 50 },
        ],
        rows: lines,
      },
      {
        name: "Yevmiye",
        columns: [
          { header: "Fiş no", width: 8 }, { header: "Tarih", width: 12 }, { header: "Hesap kodu", width: 12 },
          { header: "Hesap adı", width: 32 }, { header: "Açıklama", width: 50 }, { header: "Borç", width: 13 },
          { header: "Alacak", width: 13 }, { header: "Belge türü", width: 15 }, { header: "Belge no", width: 20 },
        ],
        rows: journal,
      },
    ],
    { title: `${company.name} belge ve yevmiye dökümü`, modified: generatedAt },
  );
  return { body, journalSkipped };
}
