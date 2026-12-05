// Banka / kredi kartı ekstresi ayrıştırma: CSV (bankanın özet bölümüyle birlikte) ve dijital PDF.
// Tamamen deterministik koddur; yapay zekâ kullanılmaz. Satırlar KVKK için maskelenir.
import { badRequest } from "./http";
import type { StatementPaymentType, StatementSourceInfo, StatementTransactionKind } from "./types";

const MAX_ROWS = 5000;

export interface ParsedStatementRow {
  date: string;
  description: string;
  amount: number;
  cardLast4: string | null;
  installmentInfo: string | null;
  /** Taksitli işlemin toplam tutarı ("3.750,00 TL'lik işlemin 3/3 taksidi"). */
  installmentTotal: number | null;
  paymentType: StatementPaymentType;
  kind: StatementTransactionKind;
}

export interface SkippedRow {
  line: number;
  reason: string;
}

export interface ParsedStatement {
  rows: ParsedStatementRow[];
  skipped: SkippedRow[];
  source: StatementSourceInfo;
}

/** pdf.js'ten gelen satır (services/core extractPdfTextLines). */
export interface StatementPdfLine {
  page: number;
  cells: Array<{ x: number; text: string }>;
  text: string;
}

// ================================================================ Ortak yardımcılar

/** UTF-8 (BOM'lu/BOM'suz); geçersizse Türkçe Excel'in Windows-1254 kodlaması. */
export function decodeCsv(buf: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder("windows-1254").decode(buf);
  }
  return text.replace(/^﻿/, "");
}

const TR_ASCII: Record<string, string> = { Ç: "C", Ğ: "G", İ: "I", Ö: "O", Ş: "S", Ü: "U", I: "I" };
/** Büyük harf, Türkçe karakterler ASCII; noktalama korunur. */
const upperAscii = (s: string) => s.toLocaleUpperCase("tr-TR").replace(/[ÇĞİÖŞÜ]/g, (ch) => TR_ASCII[ch]);
/** Karşılaştırma için: büyük harf ASCII, harf/rakam dışı boşluk. */
export const fold = (s: string) => upperAscii(s).replace(/[^A-Z0-9]+/g, " ").trim();
const normKey = (s: string) => fold(s).replace(/ /g, "").toLowerCase();

const MONTHS: Record<string, number> = {
  OCAK: 1, SUBAT: 2, MART: 3, NISAN: 4, MAYIS: 5, HAZIRAN: 6, TEMMUZ: 7, AGUSTOS: 8, EYLUL: 9, EKIM: 10, KASIM: 11, ARALIK: 12,
};

function isoDate(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** "2026-12-05", "05.12.2026", "05/12/2026", "5 Aralık 2026" (metnin başında) → "2026-12-05" */
export function parseDate(raw: string): string | null {
  const text = raw.trim();
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  if ((match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/))) return isoDate(Number(match[3]), Number(match[2]), Number(match[1]));
  if ((match = upperAscii(text).match(/^(\d{1,2})\s+([A-Z]+)\s+(\d{4})\b/)) && MONTHS[match[2]]) {
    return isoDate(Number(match[3]), MONTHS[match[2]], Number(match[1]));
  }
  return null;
}

/** "2400.00", "2.400,00", "1,185.40", "-500,00", "(500)" , "2.400 TL" → sayı */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/\s|TL|TRY|₺/gi, "");
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  } else if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1);
  } else if (s.startsWith("+")) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s)) return null;

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Son ayraç ondalıktır.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const decimals = s.length - lastComma - 1;
    s = s.split(",").length === 2 && decimals !== 3 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (lastDot >= 0) {
    const decimals = s.length - lastDot - 1;
    if (s.split(".").length > 2 || decimals === 3) s = s.replace(/\./g, ""); // "2.400" = 2400 TL
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n * 100) / 100;
  return negative ? -rounded : rounded;
}

function parseCard(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

/** "Kart Numarası : 1234 56** **** 4821" veya "**** **** **** 4821" içindeki maskeli kart numarasının son 4 hanesi. */
function maskedCardLast4(text: string): string | null {
  const masked = (text.match(/[\d*][\d*\s-]{8,}\d{4}\b/g) ?? []).find((candidate) => candidate.includes("*"));
  return masked ? parseCard(masked) : null;
}

function normalizeInstallment(n: number, total: number): string | null {
  return total > 1 && total <= 36 && n >= 1 && n <= total ? `${n}/${total}` : null;
}

/** "1/3", "1/3 TAKSIT", "TAKSIT 1/3", "(01/03)" */
function parseInstallment(raw: string, description: string): string | null {
  const fromColumn = raw.match(/(\d{1,2})\s*\/\s*(\d{1,2})/);
  if (fromColumn) return normalizeInstallment(Number(fromColumn[1]), Number(fromColumn[2]));
  const text = upperAscii(description);
  const fromText =
    text.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*TAKS/) ??
    text.match(/TAKS[A-Z]*\s*(\d{1,2})\s*\/\s*(\d{1,2})/) ??
    text.match(/\(\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\)/);
  return fromText ? normalizeInstallment(Number(fromText[1]), Number(fromText[2])) : null;
}

/** "3.750,00 TL'lik işlemin 3 / 3 taksidi" → toplam ve taksit. */
function parseInstallmentNote(text: string): { total: number; info: string } | null {
  const match = upperAscii(text).match(/(\d{1,3}(?:\.\d{3})*,\d{2})\s*TL\s*['’‘`´]?\s*LIK\s+ISLEMIN\s+(\d{1,2})\s*\/\s*(\d{1,2})\s*TAKSIDI/);
  if (!match) return null;
  const total = parseAmount(match[1]);
  const info = normalizeInstallment(Number(match[2]), Number(match[3]));
  return total !== null && info ? { total, info } : null;
}

/** KVKK: açıklamalardaki IBAN, kart numarası ve TCKN maskelenir (son 4 hane kalır). */
export function maskPii(text: string): string {
  return text
    .replace(/\bTR\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/gi, (m) => `TR** **** ${m.replace(/\D/g, "").slice(-4)}`)
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, (m) => `**** ${m.replace(/\D/g, "").slice(-4)}`)
    .replace(/\b[1-9]\d{10}\b/g, (m) => `*******${m.slice(-4)}`);
}

const cleanDescription = (raw: string) => maskPii(raw.replace(/\s+/g, " ").trim()).slice(0, 200);

const BANK_FEE_PATTERNS = [
  /\bFAIZ(I|LERI)?\b/, /\bBSMV\b/, /\bKKDF\b/, /\bUYELIK UCRETI\b/, /\bKART (YENILEME )?UCRETI\b/, /\bHESAP ISLETIM\b/,
  /\bEKSTRE UCRETI\b/, /\bNAKIT CEKIM UCRETI\b/, /\bKREDILI HAYAT SIGORTA/, /\bGECIKME (FAIZI|UCRETI)\b/,
  /\b(EFT|HAVALE|FAST) (UCRETI|KOMISYONU|MASRAFI)\b/,
];
const CASH_ADVANCE_PATTERNS = [
  /\bNAKIT (AVANS|CEKIM)\b/, /\bKK ?D?AN HAVALE\b/, /\bKREDI KARTINDAN (HAVALE|EFT)\b/, /\bKARTTAN (HAVALE|EFT)\b/,
];

/**
 * Satır türü: banka faizi/masrafı ve nakit avans için fiş aranmaz. Masraf önce denetlenir ("NAKIT CEKIM UCRETI"
 * masraftır, "NAKIT CEKIM" avanstır).
 */
export function classifyTransaction(description: string): StatementTransactionKind {
  const text = fold(description);
  if (BANK_FEE_PATTERNS.some((pattern) => pattern.test(text))) return "bank_fee";
  if (CASH_ADVANCE_PATTERNS.some((pattern) => pattern.test(text))) return "cash_advance";
  return "purchase";
}

/** Karta yapılan ödeme / iade (harcama değil); işaret ayrımı olmayan dosyalar için. */
const isCardPayment = (description: string) =>
  /^ODEME\b|\bODEMENIZ ICIN TESEKKUR|\bKART ODEMESI\b|\bBORC ODEME\b/.test(fold(description));

const BANKS: Array<[RegExp, string]> = [
  [/\bAKBANK\b/, "Akbank"],
  [/\bYAPI (VE )?KREDI\b|\bYAPIKREDI\b/, "Yapı Kredi"],
  [/\bGARANTI\b/, "Garanti BBVA"],
  [/\bIS BANKASI\b|\bISBANK\b/, "İş Bankası"],
  [/\bZIRAAT\b/, "Ziraat Bankası"],
  [/\bHALKBANK\b|\bHALK BANKASI\b/, "Halkbank"],
  [/\bVAKIFBANK\b|\bVAKIFLAR BANKASI\b/, "VakıfBank"],
  [/\bQNB\b|\bFINANSBANK\b/, "QNB"],
  [/\bDENIZBANK\b/, "DenizBank"],
  [/\bTURK EKONOMI BANKASI\b|\bTEB\b/, "TEB"],
  [/\bING BANK\b/, "ING"],
  [/\bENPARA\b/, "Enpara"],
  [/\bKUVEYT TURK\b/, "Kuveyt Türk"],
  [/\bSEKERBANK\b/, "Şekerbank"],
  [/\bFIBABANKA\b/, "Fibabanka"],
  [/\bODEABANK\b/, "Odeabank"],
  [/\bHSBC\b/, "HSBC"],
  [/\bALBARAKA\b/, "Albaraka Türk"],
];

/** Banka adı yalnız işlem dışı satırlarda (başlık, adres, altbilgi) aranır; harcama açıklamaları karışmaz. */
function detectBank(texts: string[]): string | null {
  const joined = texts.map(fold).join(" ");
  return BANKS.find(([pattern]) => pattern.test(joined))?.[1] ?? null;
}

function detectPeriodEnd(text: string): string | null {
  const match = upperAscii(text).match(/HESAP KESIM TARIHI\s*[:;]?\s*(.+)$/);
  return match ? parseDate(match[1].replace(/^[:;\s]+/, "")) : null;
}

function paymentTypeFor(cardLast4: string | null, companyCardLast4: string[]): StatementPaymentType {
  if (!cardLast4) return "bank_transfer";
  return companyCardLast4.includes(cardLast4) ? "company_card" : "personal_card";
}

// ================================================================ CSV

type Column = "date" | "description" | "amount" | "cardLast4" | "installmentInfo" | "paymentType";

const HEADER_ALIASES: Record<Column, string[]> = {
  date: ["date", "tarih", "islemtarihi"],
  description: ["description", "aciklama", "islemaciklamasi", "merchant", "isyeri", "islemler", "islem"],
  amount: ["amount", "tutar", "islemtutari", "tutartl"],
  cardLast4: ["cardlast4", "kart", "kartno", "kartnumarasi", "kartson4"],
  installmentInfo: ["installmentinfo", "installment", "taksit", "taksitbilgisi"],
  paymentType: ["paymenttype", "odemetipi", "odemesekli", "odemeturu"],
};

const PAYMENT_ALIASES: Record<StatementPaymentType, string[]> = {
  company_card: ["companycard", "sirketkarti", "ticarikart", "ticarikredikarti", "kurumsalkart"],
  personal_card: ["personalcard", "sahsikart", "bireyselkart", "kisiselkart"],
  bank_transfer: ["banktransfer", "havale", "eft", "fast", "banka", "debit", "bankakarti"],
  cash: ["cash", "nakit"],
};

/** Dosyanın ilk satırlarında en sık geçen ayraç (bankaların özet satırları da sayılır). */
function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/, 30).join("\n");
  const counts = [",", ";", "\t"].map((d) => [d, sample.split(d).length - 1] as const);
  const [best, count] = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return count > 0 ? best : ",";
}

/** RFC 4180: tırnaklı alanlar, "" kaçışı, alan içinde satır sonu. */
function parseCsvRecords(text: string, delimiter: string): Array<{ line: number; fields: string[] }> {
  const records: Array<{ line: number; fields: string[] }> = [];
  let fields: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const endRecord = () => {
    fields.push(field);
    if (fields.some((f) => f.trim() !== "")) records.push({ line: recordLine, fields });
    fields = [];
    field = "";
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        field += ch;
      }
    } else if (ch === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      field += ch;
    }
  }
  if (field !== "" || fields.length > 0) endRecord();
  return records;
}

function parsePaymentType(raw: string): StatementPaymentType | null {
  const key = normKey(raw);
  if (!key) return null;
  for (const [type, aliases] of Object.entries(PAYMENT_ALIASES) as Array<[StatementPaymentType, string[]]>) {
    if (aliases.includes(key)) return type;
  }
  return null;
}

function headerColumns(fields: string[]): Record<Column, number> {
  const header = fields.map(normKey);
  const col = {} as Record<Column, number>;
  for (const key of Object.keys(HEADER_ALIASES) as Column[]) {
    col[key] = header.findIndex((h) => HEADER_ALIASES[key].includes(h));
  }
  return col;
}

/**
 * Banka CSV'si. Başlık ilk satırda olmak zorunda değil: Akbank gibi bankalar üstte kart numarası, hesap kesim
 * tarihi ve borç özetini yazar, altta adres bilgisi verir. Başlık "tarih + açıklama + tutar" sütunlarını içeren
 * ilk satırdır; özet satırlarından kart numarası ve hesap kesim tarihi alınır.
 * (Türkçe başlıklar, ";" ayraç, ondalık virgül ve gg.aa.yyyy tarih de kabul edilir.)
 */
export function parseStatementCsv(text: string, companyCardLast4: string[]): ParsedStatement {
  const records = parseCsvRecords(text, detectDelimiter(text));
  if (records.length === 0) throw badRequest("CSV dosyası boş.");

  let headerIndex = records.findIndex((rec) => {
    const col = headerColumns(rec.fields);
    return col.date >= 0 && col.description >= 0 && col.amount >= 0;
  });
  if (headerIndex < 0) {
    const col = headerColumns(records[0].fields);
    const missing = (["date", "description", "amount"] as const).filter((k) => col[k] < 0);
    throw badRequest(
      `CSV başlığında zorunlu sütunlar eksik (${missing.join(", ")}). ` +
        "Beklenen başlık: date,description,amount,cardLast4,installmentInfo,paymentType",
    );
  }
  const col = headerColumns(records[headerIndex].fields);
  const preamble = records.slice(0, headerIndex).map((rec) => rec.fields.join(" ").trim());
  const statementCard = preamble.map((line) => (/KART/.test(upperAscii(line)) ? maskedCardLast4(line) : null)).find(Boolean) ?? null;
  const body = records.slice(headerIndex + 1);
  if (body.length > MAX_ROWS) throw badRequest(`Tek ekstrede en fazla ${MAX_ROWS} satır yüklenebilir.`);

  const skipped: SkippedRow[] = [];
  const outside: string[] = [...preamble];
  const drafts: Array<ParsedStatementRow & { line: number; explicitType: StatementPaymentType | null }> = [];
  for (const rec of body) {
    const get = (k: Column) => (col[k] >= 0 ? (rec.fields[col[k]] ?? "").trim() : "");
    const date = parseDate(get("date"));
    const rawAmount = get("amount");
    if (!date) {
      // Tablo dışı satır (banka adresi, açıklama notu): tutar da yoksa sessizce atlanır.
      if (parseAmount(rawAmount) === null) outside.push(rec.fields.join(" "));
      else skipped.push({ line: rec.line, reason: `Geçersiz tarih: "${get("date").slice(0, 20)}"` });
      continue;
    }
    const description = cleanDescription(get("description"));
    if (!description) {
      skipped.push({ line: rec.line, reason: "Açıklama boş." });
      continue;
    }
    const amount = parseAmount(rawAmount);
    if (amount === null || amount === 0) {
      skipped.push({ line: rec.line, reason: `Geçersiz tutar: "${rawAmount.slice(0, 20)}"` });
      continue;
    }
    const cardLast4 = parseCard(get("cardLast4")) ?? statementCard;
    drafts.push({
      line: rec.line,
      date,
      description,
      amount,
      cardLast4,
      installmentInfo: parseInstallment(get("installmentInfo"), description),
      installmentTotal: null,
      explicitType: parsePaymentType(get("paymentType")),
      paymentType: paymentTypeFor(cardLast4, companyCardLast4),
      kind: classifyTransaction(description),
    });
  }

  // Bazı bankalar harcamaları eksi yazar: satırların çoğu negatifse işaretler çevrilir.
  const negatives = drafts.filter((d) => d.amount < 0).length;
  const flip = negatives > drafts.length - negatives;

  const rows: ParsedStatementRow[] = [];
  for (const { line, explicitType, ...d } of drafts) {
    const amount = flip ? -d.amount : d.amount;
    if (amount <= 0) {
      skipped.push({ line, reason: "Alacak / iade / kart ödemesi satırı (harcama değil)." });
      continue;
    }
    rows.push({ ...d, amount, paymentType: explicitType ?? d.paymentType });
  }

  const cards = [...new Set(rows.map((r) => r.cardLast4).filter((c): c is string => !!c))];
  return {
    rows,
    skipped,
    source: {
      format: "csv",
      bank: detectBank(outside),
      cards,
      periodEnd: preamble.map(detectPeriodEnd).find(Boolean) ?? null,
      totalCheck: "unavailable",
      totalMessage: null,
    },
  };
}

// ================================================================ PDF

const AMOUNT_CELL = /^[+-]?\d{1,3}(?:\.\d{3})*,\d{2}(?:\s*(?:TL|TRY))?-?$/;
type Sign = "+" | "-" | "";
const signOf = (text: string): Sign => (text.startsWith("+") ? "+" : text.startsWith("-") || text.endsWith("-") ? "-" : "");

interface PdfDraft extends ParsedStatementRow {
  line: number;
  sign: Sign;
  section: number;
}

interface PdfSection {
  opening: number;
  /** Ekstrede yazan TOPLAM; yoksa null. */
  printedTotal: number | null;
}

/**
 * Dijital PDF ekstre (bankanın internet şubesinden indirilen). Satır yapısı: başta işlem tarihi ("03 Eylül 2026" veya
 * "03.09.2026"), sonra açıklama, "Tutar" sütununda tutar. Tarihsiz satırlar bir önceki işlemin devamıdır: taksit notu
 * ("4.000,00 TL'lik işlemin 1/2 taksidi") veya nakit avansın anapara/faiz/BSMV/KKDF kırılımı (ayrı harcama sayılmaz).
 * "Kart Numarası" satırı sonraki tablonun kartını, TOPLAM satırı ise sağlamayı verir.
 */
export function parseStatementPdf(lines: StatementPdfLine[], companyCardLast4: string[]): ParsedStatement {
  if (lines.length === 0) {
    throw badRequest(
      "PDF'te metin bulunamadı. Taranmış (fotoğraf) ekstreler henüz desteklenmiyor; bankanın internet şubesinden indirilen PDF veya CSV'yi yükleyin.",
    );
  }
  const isHeader = (text: string) => /\bTARIH/.test(fold(text)) && /\bTUTAR/.test(fold(text));
  const permissive = !lines.some((line) => isHeader(line.text));

  const drafts: PdfDraft[] = [];
  const sections: PdfSection[] = [];
  const outside: string[] = [];
  let periodEnd: string | null = null;
  let card: string | null = null;
  let amountX: number | null = null;
  let inTable = permissive;
  let section = -1;
  const startSection = () => {
    sections.push({ opening: 0, printedTotal: null });
    section = sections.length - 1;
  };
  if (permissive) startSection();

  /** Tutar sütunundaki hücre: başlıktaki "Tutar" konumuna en yakın tutar biçimli hücre. */
  const amountCell = (cells: StatementPdfLine["cells"], from = 0) => {
    const candidates = cells.slice(from).filter((cell) => AMOUNT_CELL.test(cell.text));
    if (candidates.length === 0) return null;
    if (amountX === null) return candidates[0];
    return candidates.reduce((best, cell) => (Math.abs(cell.x - amountX!) < Math.abs(best.x - amountX!) ? cell : best));
  };

  lines.forEach((line, index) => {
    const folded = fold(line.text);
    periodEnd ??= detectPeriodEnd(line.text);
    if (/\bKART (NUMARASI|NO)\b/.test(folded)) {
      card = maskedCardLast4(line.text) ?? card;
      outside.push(line.text);
      return;
    }
    if (isHeader(line.text)) {
      inTable = true;
      const tutar = line.cells.find((cell) => /\bTUTAR/.test(fold(cell.text)));
      amountX = tutar?.x ?? null;
      startSection();
      return;
    }
    if (!inTable) {
      outside.push(line.text);
      return;
    }

    const date = parseDate(line.cells[0]?.text ?? "");
    if (!date) {
      const cell = amountCell(line.cells);
      const note = parseInstallmentNote(line.text);
      const previous = drafts.at(-1);
      if (note && previous?.section === section) {
        previous.installmentInfo = note.info;
        previous.installmentTotal = note.total;
      } else if (/^(GENEL )?TOPLAM\b/.test(folded) && cell) {
        sections[section].printedTotal = parseAmount(cell.text);
        if (!permissive) inTable = false;
      } else if (cell && /\bONCEKI DONEM|\bDEVREDEN\b/.test(folded) && !drafts.some((d) => d.section === section)) {
        sections[section].opening = parseAmount(cell.text) ?? 0;
      } else if (!cell) {
        outside.push(line.text);
      }
      // Tutarlı diğer tarihsiz satırlar önceki işlemin kırılımıdır (nakit avans anapara/faiz/BSMV/KKDF).
      return;
    }

    const cellIndex = line.cells.findIndex((cell) => cell === amountCell(line.cells, 1));
    if (cellIndex < 0) return;
    const amountText = line.cells[cellIndex].text;
    const amount = parseAmount(amountText);
    const description = cleanDescription(line.cells.slice(1, cellIndex).map((cell) => cell.text).join(" "));
    if (amount === null || amount === 0 || !description) return;
    drafts.push({
      line: index + 1,
      section,
      sign: signOf(amountText),
      date,
      description,
      amount: Math.abs(amount),
      cardLast4: card,
      installmentInfo: parseInstallment("", description),
      installmentTotal: null,
      paymentType: paymentTypeFor(card, companyCardLast4),
      kind: classifyTransaction(description),
    });
  });

  if (drafts.length > MAX_ROWS) throw badRequest(`Tek ekstrede en fazla ${MAX_ROWS} satır yüklenebilir.`);
  if (drafts.length === 0) {
    throw badRequest("PDF'te ekstre satırı bulunamadı. Tarih, açıklama ve tutar sütunları olan bir hesap özeti yükleyin.");
  }

  // Harcamalar en sık görülen işaretle yazılır (çoğunlukla işaretsiz); farklı işaretli satırlar ödeme/iadedir.
  const signCounts = new Map<Sign, number>();
  for (const d of drafts) signCounts.set(d.sign, (signCounts.get(d.sign) ?? 0) + 1);
  const expenseSign = [...signCounts.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const singleSign = signCounts.size === 1;

  const rows: ParsedStatementRow[] = [];
  const skipped: SkippedRow[] = [];
  const sectionSums = sections.map(() => 0);
  for (const { line, section: s, sign, ...row } of drafts) {
    const credit = sign !== expenseSign || (singleSign && isCardPayment(row.description));
    sectionSums[s] += credit ? -row.amount : row.amount;
    if (credit) {
      skipped.push({ line, reason: "Alacak / iade / kart ödemesi satırı (harcama değil)." });
      continue;
    }
    rows.push(row);
  }

  // Sağlama: devreden + harcamalar − ödemeler = ekstredeki TOPLAM (kuruşu kuruşuna).
  const checked = sections
    .map((s, i) => ({ ...s, computed: Math.round((s.opening + sectionSums[i]) * 100) / 100 }))
    .filter((s) => s.printedTotal !== null);
  const mismatches = checked.filter((s) => Math.round(s.computed * 100) !== Math.round(s.printedTotal! * 100));
  const fmt = (n: number) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totalCheck: StatementSourceInfo["totalCheck"] = checked.length === 0 ? "unavailable" : mismatches.length ? "mismatch" : "verified";
  const totalMessage =
    totalCheck === "verified"
      ? `Okunan satırlar ekstredeki ${checked.length === 1 ? "toplamla" : `${checked.length} tablonun toplamıyla`} kuruşu kuruşuna tuttu.`
      : totalCheck === "mismatch"
        ? `Ekstre toplamı tutmadı (ekstrede ${fmt(mismatches[0].printedTotal!)} TL, okunan ${fmt(mismatches[0].computed)} TL): eksik veya fazla satır olabilir, ekstreyi kontrol edin.`
        : null;

  return {
    rows,
    skipped,
    source: {
      format: "pdf",
      bank: detectBank(outside),
      cards: [...new Set(rows.map((r) => r.cardLast4).filter((c): c is string => !!c))],
      periodEnd,
      totalCheck,
      totalMessage,
    },
  };
}
