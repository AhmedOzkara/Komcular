// Kurulum yükünü azaltma (yol haritası 3.5):
//  1) Mükellef listesini Excel / CSV'den içe alma (önce önizleme, sonra kayıt).
//  2) Şirket kartlarını ekstreden, plakaları fişlerden önerme; müşavir tek tıkla ekler.
import { db } from "./db";
import { HttpError, badRequest, notFound } from "./http";
import { findCompanyByVkn, getCompanyProfile, listReceipts } from "./repo";
import { upsertCompany } from "./routes/companies";
import { readSpreadsheet, detectSpreadsheet, SpreadsheetError } from "./spreadsheet";
import { decodeCsv, parseCsvTable } from "./statementParser";
import { officeInfo } from "./office";

export interface ImportRow {
  /** Dosyadaki satır numarası (1'den). */
  row: number;
  name: string;
  vkn: string;
  action: "create" | "update" | "skip";
  reason: string | null;
  companyId: string | null;
}

export interface ImportResult {
  dryRun: boolean;
  created: number;
  updated: number;
  skipped: number;
  rows: ImportRow[];
  /** Tanınan sütunlar: alan → dosyadaki başlık. */
  columns: Record<string, string>;
}

const MAX_IMPORT_ROWS = 2000;

const fold = (s: string) =>
  s
    .toLocaleLowerCase("tr-TR")
    .replace(/[çğıöşü]/g, (ch) => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" })[ch]!)
    .normalize("NFD")
    .replace(/[^a-z0-9]/g, "");

type Field = "name" | "vkn" | "naceCode" | "naceDescription" | "ledgerType" | "phones" | "cards";

const ALIASES: Record<Field, string[]> = {
  name: ["unvan", "ticariunvan", "firmaadi", "firma", "firmaunvani", "mukellef", "mukellefadi", "mukellefunvani", "sirket", "sirketadi", "adsoyad", "adisoyadi", "ad"],
  vkn: ["vkn", "vergino", "vergikimlikno", "vergikimliknumarasi", "vergino/tckn", "tckn", "tckimlikno", "vkntckn", "vergiveyatckn"],
  naceCode: ["nace", "nacekodu", "nacekod", "faaliyetkodu"],
  naceDescription: ["faaliyet", "faaliyetkonusu", "faaliyetaciklamasi", "naceaciklama", "naceaciklamasi", "sektor"],
  ledgerType: ["defter", "defterturu", "deftertipi", "defterturu"],
  phones: ["whatsapp", "whatsappnumarasi", "whatsappno", "telefon", "telefonno", "cep", "ceptelefonu", "gsm"],
  cards: ["kart", "sirketkarti", "sirketkartlari", "kartson4", "kredikarti", "kartno"],
};

function mapHeader(cells: string[]): Partial<Record<Field, number>> | null {
  const map: Partial<Record<Field, number>> = {};
  cells.forEach((cell, i) => {
    const key = fold(cell);
    if (!key) return;
    for (const [field, aliases] of Object.entries(ALIASES) as Array<[Field, string[]]>) {
      if (map[field] === undefined && aliases.some((a) => fold(a) === key)) map[field] = i;
    }
  });
  return map.name !== undefined && map.vkn !== undefined ? map : null;
}

function tableOf(buf: Buffer): string[][] {
  if (detectSpreadsheet(buf)) {
    try {
      const sheets = readSpreadsheet(buf);
      return sheets.find((s) => s.rows.slice(0, 10).some((r) => mapHeader(r))) ?.rows ?? sheets[0]?.rows ?? [];
    } catch (err) {
      if (err instanceof SpreadsheetError) throw new HttpError(415, err.message);
      throw err;
    }
  }
  if (buf.includes(0)) throw new HttpError(415, "Dosya Excel ya da CSV biçiminde değil.");
  return parseCsvTable(decodeCsv(buf));
}

function normalizeVkn(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 9 ? `0${digits}` : digits; // Excel baştaki sıfırı siler
}

function normalizeNace(raw: string): string | undefined {
  const t = raw.trim().replace(",", ".");
  if (!t) return undefined;
  if (/^\d{4}$/.test(t)) return `${t.slice(0, 2)}.${t.slice(2)}`;
  if (/^\d{6}$/.test(t)) return `${t.slice(0, 2)}.${t.slice(2, 4)}.${t.slice(4)}`;
  return t;
}

function normalizeLedger(raw: string): string | undefined {
  const k = fold(raw);
  if (!k) return undefined;
  if (k.startsWith("bil") || k === "b") return "bilanco";
  if (k.startsWith("isl") || k === "i" || k.includes("serbest")) return "isletme";
  return raw.trim(); // geçersiz değer doğrulamada açıklamalı reddedilir
}

const splitList = (raw: string) => raw.split(/[;,/\n|]+/).map((s) => s.trim()).filter(Boolean);
const cardsOf = (raw: string) => splitList(raw).map((s) => s.replace(/\D/g, "")).filter((d) => d.length >= 4).map((d) => d.slice(-4));

/** POST /api/companies/import: dryRun=true önizler, false kaydeder. Satır hataları içe almayı durdurmaz. */
export function importCompanies(buf: Buffer, dryRun: boolean): ImportResult {
  const table = tableOf(buf);
  const headerIndex = table.slice(0, 10).findIndex((r) => mapHeader(r));
  if (headerIndex < 0) {
    throw badRequest("Başlık satırı bulunamadı. İlk satırda en az “Unvan” ve “VKN” sütunları olmalı (isteğe bağlı: NACE, Faaliyet, Defter türü, WhatsApp, Kart).");
  }
  const map = mapHeader(table[headerIndex])!;
  const dataRows = table.slice(headerIndex + 1);
  if (dataRows.length > MAX_IMPORT_ROWS) throw badRequest(`Tek seferde en fazla ${MAX_IMPORT_ROWS} mükellef içe alınabilir.`);

  const cell = (r: string[], f: Field) => (map[f] === undefined ? "" : (r[map[f]!] ?? "").trim());
  const { plan, usage } = officeInfo();
  let capacity = plan.maxCompanies === null ? Infinity : plan.maxCompanies - usage.companies;
  const seen = new Set<string>();
  const rows: ImportRow[] = [];

  dataRows.forEach((r, i) => {
    const rowNo = headerIndex + i + 2;
    const name = cell(r, "name");
    const vkn = normalizeVkn(cell(r, "vkn"));
    if (!name && !vkn) return; // boş satır
    const base = { row: rowNo, name, vkn };
    if (!vkn) return rows.push({ ...base, action: "skip", reason: "VKN / TCKN yok.", companyId: null });
    if (seen.has(vkn)) return rows.push({ ...base, action: "skip", reason: "Bu VKN dosyada daha önce geçti.", companyId: null });
    seen.add(vkn);

    const existing = findCompanyByVkn(vkn);
    const phones = splitList(cell(r, "phones"));
    const body: Record<string, unknown> = {
      vkn,
      name: name || undefined,
      naceCode: normalizeNace(cell(r, "naceCode")),
      naceDescription: cell(r, "naceDescription") || undefined,
      ledgerType: normalizeLedger(cell(r, "ledgerType")),
      companyCardLast4: cardsOf(cell(r, "cards")),
    };
    if (phones.length) {
      // Güncellemede mevcut numaralar korunur, yeniler eklenir.
      body.whatsappPhones = [...(existing?.whatsappPhones ?? []), ...phones.map((p) => ({ phone: p, label: null }))];
    }
    if (!existing && capacity <= 0) {
      return rows.push({ ...base, action: "skip", reason: `${plan.name} paketinin mükellef sınırı (${plan.maxCompanies}) doldu.`, companyId: null });
    }
    try {
      const result = upsertCompany(body, { dryRun });
      if (result.created) capacity--;
      rows.push({ ...base, name: result.name, action: result.created ? "create" : "update", reason: null, companyId: result.companyId });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      // Telefon listesinde yinelenen numaralar doğrulamada elenir; mesaj müşavire olduğu gibi gösterilir.
      rows.push({ ...base, action: "skip", reason: err.message, companyId: null });
    }
  });

  const count = (a: ImportRow["action"]) => rows.filter((x) => x.action === a).length;
  const columns = Object.fromEntries(
    (Object.entries(map) as Array<[Field, number]>).map(([f, i]) => [f, table[headerIndex][i]]),
  );
  return { dryRun, created: count("create"), updated: count("update"), skipped: count("skip"), rows, columns };
}

// ---------------------------------------------------------------- kart ve plaka önerileri

export interface SetupSuggestions {
  cards: Array<{ last4: string; transactions: number; total: number }>;
  plates: Array<{ plate: string; receipts: number; lastMerchant: string | null }>;
}

const plateKey = (p: string) => p.toUpperCase().replace(/\s+/g, "");

/** GET /api/companies/:id/setup-suggestions: ekstrede görülen ama tanımlı olmayan kartlar, fişlerde görülen kayıtsız plakalar. */
export function setupSuggestions(companyId: string): SetupSuggestions {
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);
  const known = new Set(company.companyCardLast4);
  const cardRows = db
    .prepare(
      `SELECT card_last4 AS last4, COUNT(*) AS n, SUM(amount) AS total FROM statement_transactions
       WHERE company_id = ? AND card_last4 IS NOT NULL AND kind = 'purchase' GROUP BY card_last4 ORDER BY n DESC`,
    )
    .all(companyId) as Array<{ last4: string; n: number; total: number }>;
  const cards = cardRows
    .filter((c) => /^\d{4}$/.test(c.last4) && !known.has(c.last4))
    .map((c) => ({ last4: c.last4, transactions: c.n, total: Math.round(c.total * 100) / 100 }));

  const registered = new Set(company.vehicles.map((v) => plateKey(v.plate)));
  const plates = new Map<string, { plate: string; receipts: number; lastMerchant: string | null }>();
  for (const r of listReceipts({ companyId })) {
    if (!r.plateDetected || r.status === "rejected") continue;
    const key = plateKey(r.plateDetected);
    if (registered.has(key) || !/^\d{2}[A-Z]{1,3}\d{2,5}$/.test(key)) continue;
    const item = plates.get(key) ?? { plate: r.plateDetected.toUpperCase(), receipts: 0, lastMerchant: r.merchantName };
    item.receipts++;
    plates.set(key, item);
  }
  return { cards, plates: [...plates.values()].sort((a, b) => b.receipts - a.receipts) };
}
