// e-Fatura / e-Arşiv faturanın XML'i (UBL-TR 1.2). Yapay zekâ kullanılmaz: satırlar, tutarlar, KDV, satıcı ve alıcı
// doğrudan dosyadan okunur ve vergi motorunda karekodlu fatura gibi "basılı tutar" kanıtıyla değerlendirilir.
//
// Güvenlik: DTD / ENTITY içeren XML reddedilir (entity genişletme saldırısı yok). Ayrıştırma doğrusal zamanlıdır;
// düğüm sayısı ve derinlik sınırlıdır.
import type { QrInvoiceEvidence } from "../taxEngine.ts";
import type { ExtractedLine, ExtractedReceipt, LineCategory, PaymentMethod } from "../types.ts";

export class EInvoiceError extends Error {
  override name = "EInvoiceError";
}

export interface ParsedEInvoice extends QrInvoiceEvidence {
  ettn: string;
  profile: string;
  currency: string;
  supplierTaxId: string;
  receipt: ExtractedReceipt;
}

// ------------------------------------------------------------------ küçük, güvenli XML ayrıştırıcı

interface XNode {
  name: string;
  attrs: Record<string, string>;
  children: XNode[];
  text: string;
}

const MAX_NODES = 200_000;
const MAX_DEPTH = 64;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,4});/g, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[ref] ?? whole;
  });
}

const localName = (qname: string) => qname.slice(qname.indexOf(":") + 1);

/** "<tag a='1' b="2">" içindeki öznitelikler (ad önekleri atılır). */
function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(source); m; m = re.exec(source)) attrs[localName(m[1])] = decode(m[2] ?? m[3] ?? "");
  return attrs;
}

export function parseXml(xml: string): XNode {
  const root: XNode = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XNode[] = [root];
  let nodes = 0;
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    const top = stack[stack.length - 1];
    if (lt < 0) {
      top.text += decode(xml.slice(i));
      break;
    }
    if (lt > i) top.text += decode(xml.slice(i, lt));
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end < 0) throw new EInvoiceError("XML yorumu kapanmamış.");
      i = end + 3;
    } else if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end < 0) throw new EInvoiceError("XML CDATA bölümü kapanmamış.");
      top.text += xml.slice(lt + 9, end);
      i = end + 3;
    } else if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      if (end < 0) throw new EInvoiceError("XML işleme talimatı kapanmamış.");
      i = end + 2;
    } else if (xml.startsWith("<!", lt)) {
      throw new EInvoiceError("DTD / ENTITY içeren XML güvenlik nedeniyle işlenmez.");
    } else {
      // Etiketin sonu: tırnak içindeki ">" karakterleri atlanır.
      let j = lt + 1;
      let quote = "";
      for (; j < xml.length; j++) {
        const c = xml[j];
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
      }
      if (j >= xml.length) throw new EInvoiceError("XML etiketi kapanmamış.");
      const raw = xml.slice(lt + 1, j);
      i = j + 1;
      if (raw[0] === "/") {
        const name = localName(raw.slice(1).trim());
        if (stack.length <= 1 || stack[stack.length - 1].name !== name) throw new EInvoiceError(`XML yapısı bozuk (</${name}>).`);
        stack.pop();
        continue;
      }
      const selfClosing = raw.endsWith("/");
      const body = selfClosing ? raw.slice(0, -1) : raw;
      const space = body.search(/\s/);
      const qname = space < 0 ? body : body.slice(0, space);
      if (!qname) throw new EInvoiceError("XML etiketi adsız.");
      if (++nodes > MAX_NODES) throw new EInvoiceError("XML çok büyük.");
      const node: XNode = { name: localName(qname), attrs: space < 0 ? {} : parseAttrs(body.slice(space)), children: [], text: "" };
      top.children.push(node);
      if (!selfClosing) {
        if (stack.length > MAX_DEPTH) throw new EInvoiceError("XML çok derin.");
        stack.push(node);
      }
    }
  }
  if (stack.length !== 1) throw new EInvoiceError("XML yapısı eksik (kapanmamış etiket).");
  return root;
}

const kids = (node: XNode | undefined, name: string) => node?.children.filter((c) => c.name === name) ?? [];
const kid = (node: XNode | undefined, name: string) => node?.children.find((c) => c.name === name);
function at(node: XNode | undefined, ...path: string[]): XNode | undefined {
  let current = node;
  for (const name of path) current = kid(current, name);
  return current;
}
const textAt = (node: XNode | undefined, ...path: string[]) => (at(node, ...path)?.text ?? "").trim();

// ------------------------------------------------------------------ yardımcılar

const maxCents = Math.floor(Number.MAX_SAFE_INTEGER / 100);

function cents(value: string): number | null {
  const v = value.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(v)) return null;
  const c = Math.round(Number(v) * 100);
  return Math.abs(c) <= maxCents ? c : null;
}

const asciiUpper = (text: string) =>
  text.toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/Ş/g, "S").replace(/Ğ/g, "G")
    .replace(/Ü/g, "U").replace(/Ö/g, "O").replace(/Ç/g, "C");

const CATEGORY_RULES: Array<[LineCategory, RegExp]> = [
  ["alcohol", /\b(BIRA|RAKI|SARAP|VISKI|VOTKA|LIKOR|TEKILA|KONYAK|ALKOLLU|ALKOL|BEER|WINE|WHISKY|VODKA|EFES PILSEN|TUBORG)\b/],
  ["fuel", /\b(BENZIN|MOTORIN|DIZEL|DIESEL|LPG|OTOGAZ|AKARYAKIT|KURSUNSUZ|EURODIESEL|ADBLUE)\b/],
  ["transport", /\b(TAKSI|OTOPARK|KOPRU|OTOYOL|HGS|OGS|OTOBUS BILETI|UCAK BILETI|ULASIM|LASTIK|ARAC BAKIM|PERIYODIK BAKIM|MOTOR YAGI|YAG DEGISIM|OTO YIKAMA)\b/],
  ["food", /\b(YEMEK|MENU|KAHVALTI|YIYECEK|RESTORAN|CATERING|PIDE|KEBAP|PIZZA|BURGER|CORBA|TATLI|KAHVE|CAY|SU|AYRAN|ICECEK|GIDA)\b/],
  ["office_supply", /\b(KAGIT|KALEM|TONER|KARTUS|KIRTASIYE|DOSYA|KLASOR|ZARF|FOTOKOPI|A4|DEFTER|ZIMBA)\b/],
  ["electronics", /\b(BILGISAYAR|LAPTOP|NOTEBOOK|TELEFON|MONITOR|YAZICI|TABLET|KLAVYE|MOUSE|SSD|HARDDISK|TELEVIZYON|MODEM)\b/],
];

/** Kalem adından kategori; tanınmayan kalem "other" olur ve müşavir incelemesine kalır. */
export function categorizeItem(name: string): LineCategory {
  const upper = asciiUpper(name);
  for (const [category, re] of CATEGORY_RULES) if (re.test(upper)) return category;
  return "other";
}

const PLATE = /\b(0[1-9]|[1-7]\d|8[01])\s?([A-Z]{1,3})\s?(\d{2,5})\b/;

function findPlate(texts: string[]): string | null {
  for (const t of texts) {
    const m = PLATE.exec(asciiUpper(t));
    if (m) return `${m[1]}${m[2]}${m[3]}`;
  }
  return null;
}

/** UBL PaymentMeansCode (UN/ECE 4461): 10 nakit, 30/31/42 havale, 48/54/55 kart. */
function paymentFrom(code: string): PaymentMethod {
  if (code === "10") return "cash";
  if (code === "30" || code === "31" || code === "42") return "bank_transfer";
  return "unknown";
}

function partyTaxId(party: XNode | undefined): string {
  for (const id of kids(party, "PartyIdentification")) {
    const node = kid(id, "ID");
    const scheme = (node?.attrs.schemeID ?? "").toUpperCase();
    if ((scheme === "VKN" || scheme === "TCKN") && /^\d{10,11}$/.test((node?.text ?? "").trim())) return node!.text.trim();
  }
  return "";
}

function partyName(party: XNode | undefined): string | null {
  const name = textAt(party, "PartyName", "Name");
  if (name) return name;
  const person = at(party, "Person");
  const full = [textAt(person, "FirstName"), textAt(person, "FamilyName")].filter(Boolean).join(" ");
  return full || null;
}

/** Bir vergi toplamındaki KDV (vergi kodu 0015) ve diğer vergiler (ÖTV, ÖİV, konaklama vergisi...). */
function taxParts(taxTotal: XNode | undefined): { vat: number; other: number; rate: number | null } | null {
  let vat = 0;
  let other = 0;
  let rate: number | null = null;
  for (const sub of kids(taxTotal, "TaxSubtotal")) {
    const amount = cents(textAt(sub, "TaxAmount"));
    if (amount === null) return null;
    const code = textAt(sub, "TaxCategory", "TaxScheme", "TaxTypeCode");
    const percent = textAt(sub, "Percent") || textAt(sub, "TaxCategory", "Percent");
    if (code === "0015" || (!code && percent)) {
      vat += amount;
      const p = Number(percent);
      if (percent && Number.isFinite(p) && p >= 0 && p <= 100) rate = rate === null || rate === p ? p : NaN;
    } else {
      other += amount;
    }
  }
  return { vat, other, rate };
}

// ------------------------------------------------------------------ ana giriş

/** Metnin UBL fatura XML'i olup olmadığı (içeriğe bakarak). */
export function looksLikeUblInvoice(text: string): boolean {
  const head = text.slice(0, 4096);
  return /<(?:[\w-]+:)?Invoice[\s>]/.test(head) && /urn:oasis:names:specification:ubl:schema:xsd:Invoice-2/.test(head);
}

/** UTF-8 / UTF-16 (BOM'lu) XML baytını metne çevirir. */
export function decodeXml(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  return bytes.toString("utf8").replace(/^﻿/, "");
}

export function parseUblInvoice(xml: string): ParsedEInvoice {
  const doc = parseXml(xml);
  const invoice = doc.children.find((c) => c.name === "Invoice");
  if (!invoice) throw new EInvoiceError("Dosya bir e-Fatura / e-Arşiv faturası (UBL Invoice) değil.");

  const profile = textAt(invoice, "ProfileID").toUpperCase();
  const invoiceType = textAt(invoice, "InvoiceTypeCode").toUpperCase() || "SATIS";
  const receiptNo = textAt(invoice, "ID").toUpperCase();
  const ettn = textAt(invoice, "UUID");
  const receiptDate = textAt(invoice, "IssueDate");
  const currency = (textAt(invoice, "DocumentCurrencyCode") || "TRY").toUpperCase();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receiptDate)) throw new EInvoiceError("Faturanın düzenlenme tarihi okunamadı.");
  if (currency !== "TRY" && currency !== "TL") {
    throw new EInvoiceError(`Dövizli fatura (${currency}) henüz otomatik işlenmiyor; mali müşavir elle kaydetmeli.`);
  }

  const supplier = at(invoice, "AccountingSupplierParty", "Party");
  const customer = at(invoice, "AccountingCustomerParty", "Party");
  const supplierTaxId = partyTaxId(supplier);
  const buyerTaxId = partyTaxId(customer);

  const totals = at(invoice, "LegalMonetaryTotal");
  const payable = cents(textAt(totals, "PayableAmount"));
  const taxInclusive = cents(textAt(totals, "TaxInclusiveAmount"));
  const taxExclusive = cents(textAt(totals, "TaxExclusiveAmount"));
  if (payable === null || taxInclusive === null) throw new EInvoiceError("Faturanın toplam tutarı okunamadı.");

  // Satır kanıtı: her kalemin matrahı (+ KDV dışı vergiler) ve KDV'si.
  const lineNodes = kids(invoice, "InvoiceLine");
  const notes = [...kids(invoice, "Note").map((n) => n.text), ...lineNodes.map((l) => textAt(l, "Item", "Name"))];
  const itemLines: Array<{ item: ExtractedLine; amounts: { net: number; vat: number; gross: number } }> = [];
  let linesOk = lineNodes.length > 0;
  for (const line of lineNodes) {
    const net = cents(textAt(line, "LineExtensionAmount"));
    const tax = taxParts(at(line, "TaxTotal"));
    if (net === null || !tax || (tax.rate !== null && Number.isNaN(tax.rate))) {
      linesOk = false;
      break;
    }
    const name = [textAt(line, "Item", "Name"), textAt(line, "Item", "Description")].find(Boolean) ?? "Fatura kalemi";
    const quantity = Number(textAt(line, "InvoicedQuantity"));
    const base = net + tax.other;
    const rate = tax.rate ?? (tax.vat === 0 ? 0 : null);
    if (rate === null) {
      linesOk = false;
      break;
    }
    const category = categorizeItem(name);
    itemLines.push({
      item: {
        description: name.slice(0, 200), quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : null,
        grossAmount: (base + tax.vat) / 100, vatRate: rate, category, isAlcoholOrPersonal: category === "alcohol",
      },
      amounts: { net: base, vat: tax.vat, gross: base + tax.vat },
    });
  }

  // Satırlar toplamla tutmuyorsa (belge düzeyinde iskonto vb.) KDV oranı gruplarına düşülür (karekoddaki gibi).
  const sum = (key: "net" | "vat") => itemLines.reduce((total, l) => total + l.amounts[key], 0);
  if (linesOk && sum("net") + sum("vat") !== taxInclusive) linesOk = false;

  let lines: ExtractedLine[];
  let evidence: Array<{ net: number; vat: number; gross: number }>;
  if (linesOk) {
    lines = itemLines.map((l) => l.item);
    evidence = itemLines.map((l) => l.amounts);
  } else {
    const groups = new Map<number, { net: number; vat: number }>();
    let other = 0;
    for (const sub of kids(at(invoice, "TaxTotal"), "TaxSubtotal")) {
      const code = textAt(sub, "TaxCategory", "TaxScheme", "TaxTypeCode");
      const amount = cents(textAt(sub, "TaxAmount"));
      const taxable = cents(textAt(sub, "TaxableAmount"));
      if (amount === null) throw new EInvoiceError("Faturanın vergi tutarları okunamadı.");
      if (code && code !== "0015") {
        other += amount;
        continue;
      }
      const rate = Number(textAt(sub, "Percent") || textAt(sub, "TaxCategory", "Percent"));
      if (!Number.isFinite(rate) || taxable === null) throw new EInvoiceError("Faturanın KDV oranları okunamadı.");
      const g = groups.get(rate) ?? { net: 0, vat: 0 };
      g.net += taxable;
      g.vat += amount;
      groups.set(rate, g);
    }
    if (groups.size === 0 && taxExclusive !== null) groups.set(0, { net: taxExclusive, vat: 0 });
    const sorted = [...groups.entries()].sort(([a], [b]) => a - b);
    // KDV dışı vergiler (ÖTV vb.) en büyük matrahlı gruba eklenir: gider matrahının parçasıdır.
    if (other && sorted.length > 0) sorted.reduce((a, b) => (b[1].net > a[1].net ? b : a))[1].net += other;
    const category = itemLines.length > 0 && itemLines.every((l) => l.item.category === itemLines[0].item.category)
      ? itemLines[0].item.category : "other";
    lines = sorted.map(([rate, g]) => ({
      description: `Fatura KDV grubu (%${rate})`, quantity: null, grossAmount: (g.net + g.vat) / 100, vatRate: rate,
      category, isAlcoholOrPersonal: category === "alcohol",
    }));
    evidence = sorted.map(([, g]) => ({ net: g.net, vat: g.vat, gross: g.net + g.vat }));
  }

  const netTotal = evidence.reduce((t, l) => t + l.net, 0);
  const vatTotal = evidence.reduce((t, l) => t + l.vat, 0);
  const paymentCode = textAt(invoice, "PaymentMeans", "PaymentMeansCode");
  const merchantName = partyName(supplier);
  const isEArchive = profile === "EARSIVFATURA";
  const typeNote = invoiceType === "SATIS" ? "" : ` Fatura tipi ${invoiceType}; müşavir incelemesi gerekir.`;

  return {
    ettn, profile, currency, supplierTaxId, buyerTaxId, invoiceType, lines: evidence,
    // Ödenecek tutar tevkifat vb. ile vergiler dahil toplamdan farklıysa motor bunu tutarsızlık olarak işaretler.
    taxInclusive,
    receipt: {
      documentType: isEArchive ? "e_arsiv" : "fatura",
      documentTitle: isEArchive ? "e-Arşiv Fatura" : "e-Fatura",
      hasNonFiscalNotice: false,
      merchantName,
      merchantVkn: supplierTaxId || null,
      receiptNo: receiptNo || null,
      receiptDate,
      plateDetected: findPlate(notes),
      paymentMethod: paymentFrom(paymentCode),
      cardLast4: null,
      readabilityScore: 100,
      lineItems: lines,
      subtotal: netTotal / 100,
      vatTotal: vatTotal / 100,
      grandTotal: payable / 100,
      naceFit: "suspicious",
      shortTurkishExplanation:
        `${isEArchive ? "e-Arşiv" : "e-Fatura"} XML dosyasından yapay zekâ kullanılmadan okundu; satırlar, tutarlar ve KDV faturadan birebir alındı.${typeNote}`,
    },
  };
}
