// Luca / Logo / Mikro / Zirve muhasebe programlarına aktarım dosyası üretimi.
// Her fiş ayrı bir mahsup fişi olur. Dosya üretilmeden önce her fişte Borç = Alacak denkliği
// kuruş (tam sayı) üzerinden doğrulanır; denk olmayan fiş varsa dosya hiç üretilmez.
import { toKurus } from "./core/journal";
import { HttpError } from "./http";
import { listReceipts } from "./repo";
import type { CompanyProfile, DocumentType, JournalEntry, ReceiptStatus, StoredReceipt } from "./types";

export const EXPORT_FORMATS = ["luca_csv", "logo_xml", "mikro_csv", "zirve_csv"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportFile {
  fileName: string;
  contentType: string;
  body: Buffer;
  voucherCount: number;
}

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
const CSV_LAYOUTS: Record<Exclude<ExportFormat, "logo_xml">, CsvColumn[]> = {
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

  const problems = receipts
    .map((r) => ({ id: r.id, problem: voucherProblem(r, company) }))
    .filter((p): p is { id: string; problem: string } => p.problem !== null);
  if (problems.length > 0) {
    throw new HttpError(
      422,
      `Borç = Alacak denetimi geçilemedi, dosya üretilmedi: ${problems.map((p) => `${p.id} (${p.problem})`).join("; ")}`,
    );
  }

  const vouchers = receipts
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
    };
  }
  return {
    fileName: `${baseName}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: Buffer.from(renderCsv(vouchers, CSV_LAYOUTS[format]), "utf8"),
    voucherCount: vouchers.length,
  };
}

/** GET /api/export: onaylı (isteğe bağlı ön onaylı) fişlerden aktarım dosyası. */
export function buildExport(
  company: CompanyProfile,
  format: ExportFormat,
  options: { includePreApproved: boolean },
): ExportFile {
  const statuses: ReceiptStatus[] = options.includePreApproved ? ["approved", "pre_approved"] : ["approved"];
  return renderExport(company, format, listReceipts({ companyId: company.id, statuses, excludeOriginallyInvalid: true }));
}
