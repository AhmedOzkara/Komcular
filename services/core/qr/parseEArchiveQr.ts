import type { QrInvoiceEvidence } from "../taxEngine.ts";
import type { ExtractedReceipt } from "../types.ts";

type ParsedEArchiveQr = QrInvoiceEvidence & {
  ettn: string;
  receipt: ExtractedReceipt;
};

const maxCents = Math.floor(Number.MAX_SAFE_INTEGER / 100);

function readAmount(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const decimal = String(value).trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(decimal)) return null;
  const cents = Math.round(Number(decimal.replace(",", ".")) * 100);
  return cents <= maxCents ? cents : null;
}

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// GİB Karekod Standardı Kılavuzu §2.2 uses ProfileID, not InvoiceTypeCode, for e-Arşiv.
export function parseEArchiveQr(payload: string): ParsedEArchiveQr | null {
  let value: unknown;
  try {
    value = JSON.parse(payload.trim());
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const fields = new Map<string, unknown>();
  for (const [key, field] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/\s/g, "");
    if (fields.has(normalized) && fields.get(normalized) !== field) return null;
    fields.set(normalized, field);
  }
  const stringField = (key: string) => {
    const field = fields.get(key);
    return typeof field === "string" ? field.trim() : "";
  };
  if (stringField("senaryo").toUpperCase() !== "EARSIVFATURA" || stringField("parabirimi").toUpperCase() !== "TRY") return null;

  const merchantVkn = stringField("vkntckn");
  const buyerTaxId = stringField("avkntckn");
  const receiptNo = stringField("no").toUpperCase();
  const receiptDate = stringField("tarih");
  const ettn = stringField("ettn");
  const invoiceType = stringField("tip").toUpperCase();
  if (!/^\d{10,11}$/.test(merchantVkn) || !/^\d{10,11}$/.test(buyerTaxId) || !/^[A-Z0-9]{3}\d{13}$/.test(receiptNo)
    || !isDate(receiptDate) || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(ettn) || !invoiceType) return null;

  const subtotal = readAmount(fields.get("malhizmettoplam"));
  const taxInclusive = readAmount(fields.get("vergidahil"));
  const payable = readAmount(fields.get("odenecek"));
  if (subtotal === null || taxInclusive === null || payable === null || payable === 0) return null;

  const groups = new Map<number, { net?: number; vat?: number }>();
  for (const [key, field] of fields) {
    const match = /^(kdvmatrah|hesaplanankdv)\((\d{1,3}(?:[.,]\d{1,2})?)\)$/.exec(key);
    if (!match) continue;
    const rate = Number(match[2].replace(",", "."));
    const amount = readAmount(field);
    if (amount === null || rate > 100) return null;

    const group = groups.get(rate) ?? {};
    const kind = match[1] === "kdvmatrah" ? "net" : "vat";
    if (group[kind] !== undefined && group[kind] !== amount) return null;
    group[kind] = amount;
    groups.set(rate, group);
  }
  if (groups.size === 0 && taxInclusive === subtotal) groups.set(0, { net: subtotal, vat: 0 });
  if (groups.size === 0) return null;

  const lineItems: ExtractedReceipt["lineItems"] = [];
  const lines: QrInvoiceEvidence["lines"][number][] = [];
  let vatTotal = 0;

  for (const [rate, { net, vat }] of [...groups.entries()].sort(([left], [right]) => left - right)) {
    if (net === undefined || vat === undefined || net + vat > maxCents) return null;
    lines.push({ net, vat, gross: net + vat });
    vatTotal += vat;
    lineItems.push({
      description: `Fatura KDV grubu (%${rate})`, quantity: null, grossAmount: (net + vat) / 100,
      vatRate: rate, category: "other", isAlcoholOrPersonal: false,
    });
  }
  if (vatTotal > maxCents) return null;

  return {
    buyerTaxId, ettn, invoiceType, lines, taxInclusive,
    receipt: {
      documentType: "e_arsiv", hasNonFiscalNotice: false, merchantName: null, merchantVkn, receiptNo, receiptDate,
      plateDetected: null, paymentMethod: "unknown", cardLast4: null, readabilityScore: 100, lineItems,
      subtotal: subtotal / 100, vatTotal: vatTotal / 100, grandTotal: payable / 100, naceFit: "suspicious",
      shortTurkishExplanation: "Fatura tutarları GİB karekodundan okundu. Ödeme ve NACE uyumu belge üzerinden incelenmeli.",
    },
  };
}
