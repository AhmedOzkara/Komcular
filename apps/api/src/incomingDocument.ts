// Gelen dosyanın türü (içeriğe bakarak, uzantıya güvenmeden): fiş görseli/PDF, e-Fatura XML/ZIP veya ekstre.
// WhatsApp'tan gelen her belge buradan geçer; web yüklemesinde e-Fatura tespiti için de kullanılır.
import { createHash } from "node:crypto";
import { extractPdfTextLines } from "./core/adapter";
import { sniffImage } from "./receiptPipeline";
import { parseStatementPdf, type ParsedStatement } from "./reconcile";
import { detectSpreadsheet, SpreadsheetError, unzipEntries } from "./spreadsheet";
import { isPdf } from "./statementUpload";

export const MAX_EINVOICES_PER_UPLOAD = 200;

export interface EInvoiceFile {
  name: string;
  hash: string;
  xml: string;
}

const UBL_INVOICE = /urn:oasis:names:specification:ubl:schema:xsd:Invoice-2/;

function decodeXml(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  return bytes.toString("utf8").replace(/^﻿/, "");
}

const looksLikeUbl = (text: string) => /<(?:[\w-]+:)?Invoice[\s>]/.test(text.slice(0, 4096)) && UBL_INVOICE.test(text.slice(0, 4096));
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const isZip = (buf: Buffer) => buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;

/**
 * e-Fatura / e-Arşiv: tek UBL XML ya da içinde UBL XML'ler olan ZIP (GİB portalı ve entegratörlerin toplu indirmesi).
 * e-Fatura değilse null.
 */
export function eInvoiceFiles(buf: Buffer, fileName = "fatura.xml"): EInvoiceFile[] | null {
  if (isZip(buf)) {
    let entries: Map<string, () => Buffer>;
    try {
      entries = unzipEntries(buf);
    } catch {
      return null;
    }
    if (entries.has("xl/workbook.xml") || entries.has("[Content_Types].xml")) return null; // Excel/Office dosyası
    const files: EInvoiceFile[] = [];
    for (const [name, read] of entries) {
      if (!/\.xml$/i.test(name) || name.startsWith("__MACOSX/")) continue;
      let bytes: Buffer;
      try {
        bytes = read();
      } catch (err) {
        if (err instanceof SpreadsheetError) return files.length > 0 ? files : null;
        throw err;
      }
      const xml = decodeXml(bytes);
      if (!looksLikeUbl(xml)) continue;
      files.push({ name: name.split("/").pop() || name, hash: sha256(bytes), xml });
      if (files.length >= MAX_EINVOICES_PER_UPLOAD) break;
    }
    return files.length > 0 ? files : null;
  }
  const head = buf.subarray(0, 4096);
  if (!head.includes("<") || head.includes(0)) {
    // UTF-16 XML'de her karakterin yanında 0 baytı olur.
    if (!(buf[0] === 0xff && buf[1] === 0xfe) && !(buf[0] === 0xfe && buf[1] === 0xff)) return null;
  }
  const xml = decodeXml(buf);
  return looksLikeUbl(xml) ? [{ name: fileName, hash: sha256(buf), xml }] : null;
}

/** CSV ekstreye benziyor mu: metin dosyası ve başlıkta tarih + tutar/borç sütunu. */
function looksLikeCsvStatement(buf: Buffer): boolean {
  const head = buf.subarray(0, 8192);
  if (head.includes(0)) return false;
  const text = head.toString("utf8").toLocaleUpperCase("tr-TR");
  return /TAR[İI]H/.test(text) && /(TUTAR|BORÇ|BORC|ALACAK|AMOUNT)/.test(text) && /[;,\t]/.test(text);
}

const STATEMENT_WORDS = /HESAP ÖZET|HESAP EKSTRE|KART EKSTRE|EKSTRE DÖNEM|SON ÖDEME TAR|DÖNEM BORCU|ASGAR[İI] ÖDEME|HESAP HAREKETLER/;

export type IncomingDocument =
  | { kind: "einvoice"; files: EInvoiceFile[] }
  | { kind: "statement"; parsed?: ParsedStatement }
  | { kind: "receipt" }
  | { kind: "unsupported" };

/**
 * WhatsApp'tan gelen belgenin türü. PDF'te önce dijital metne bakılır: ekstre ifadeleri geçiyor ve ekstre satırları
 * okunabiliyorsa ekstre, değilse fiş/fatura (yapay zekâ ile okunur).
 */
export async function classifyIncoming(buf: Buffer, fileName: string, companyCardLast4: string[]): Promise<IncomingDocument> {
  const einvoices = eInvoiceFiles(buf, fileName);
  if (einvoices) return { kind: "einvoice", files: einvoices };
  if (detectSpreadsheet(buf)) return { kind: "statement" };
  if (isPdf(buf)) {
    try {
      const lines = await extractPdfTextLines(buf);
      if (lines && STATEMENT_WORDS.test(lines.map((l) => l.text).join("\n").toLocaleUpperCase("tr-TR"))) {
        const parsed = parseStatementPdf(lines, companyCardLast4);
        if (parsed.rows.length > 0) return { kind: "statement", parsed };
      }
    } catch {
      /* ekstre olarak okunamadı: fiş/fatura olarak denenir */
    }
    return { kind: "receipt" };
  }
  if (sniffImage(buf)) return { kind: "receipt" };
  if (looksLikeCsvStatement(buf)) return { kind: "statement" };
  return { kind: "unsupported" };
}

// ------------------------------------------------------------------ e-Fatura önizleme görseli

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const tl = (n: number) => `${n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * e-Faturanın arayüzde fiş fotoğrafı yerine gösterilen sade önizlemesi (SVG). Yalnızca kodla üretilir; tüm metinler
 * kaçışlıdır ve betik içermez.
 */
export function eInvoicePreviewSvg(r: {
  documentType: string;
  merchantName: string | null;
  merchantVkn: string | null;
  receiptNo: string | null;
  receiptDate: string | null;
  lineItems: Array<{ description: string; grossAmount: number; vatRate: number }>;
  vatTotal: number;
  grandTotal: number;
}): Buffer {
  const lines = r.lineItems.slice(0, 14);
  const width = 560;
  const rowH = 24;
  const top = 190;
  const height = top + lines.length * rowH + (r.lineItems.length > lines.length ? rowH : 0) + 110;
  const rawDate = r.receiptDate ?? "-";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate.split("-").reverse().join(".") : rawDate;
  const rows = lines
    .map((l, i) => {
      const y = top + i * rowH;
      return `<text x="28" y="${y}">${esc(clip(l.description, 46))}</text><text x="400" y="${y}" text-anchor="end">%${l.vatRate}</text><text x="532" y="${y}" text-anchor="end">${esc(tl(l.grossAmount))}</text>`;
    })
    .join("");
  const more = r.lineItems.length > lines.length
    ? `<text x="28" y="${top + lines.length * rowH}" fill="#64748b">… ${r.lineItems.length - lines.length} kalem daha</text>`
    : "";
  const totalsY = height - 70;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#0f172a">
<rect width="100%" height="100%" fill="#ffffff"/><rect x="0" y="0" width="${width}" height="56" fill="#0f766e"/>
<text x="28" y="35" font-size="20" font-weight="700" fill="#ffffff">${r.documentType === "e_arsiv" ? "e-Arşiv Fatura" : "e-Fatura"}</text>
<text x="532" y="35" text-anchor="end" fill="#ccfbf1">XML'den okundu · yapay zekâ kullanılmadı</text>
<text x="28" y="90" font-size="16" font-weight="600">${esc(clip(r.merchantName ?? "Satıcı adı yok", 52))}</text>
<text x="28" y="114" fill="#475569">VKN/TCKN: ${esc(r.merchantVkn ?? "-")}</text>
<text x="28" y="138" fill="#475569">Fatura no: ${esc(r.receiptNo ?? "-")} · Tarih: ${esc(date)}</text>
<line x1="28" y1="${top - 22}" x2="532" y2="${top - 22}" stroke="#cbd5e1"/>
${rows}${more}
<line x1="28" y1="${totalsY - 22}" x2="532" y2="${totalsY - 22}" stroke="#cbd5e1"/>
<text x="28" y="${totalsY}" fill="#475569">KDV toplamı</text><text x="532" y="${totalsY}" text-anchor="end">${esc(tl(r.vatTotal))}</text>
<text x="28" y="${totalsY + 30}" font-size="16" font-weight="700">Ödenecek tutar</text><text x="532" y="${totalsY + 30}" text-anchor="end" font-size="16" font-weight="700">${esc(tl(r.grandTotal))}</text>
</svg>`;
  return Buffer.from(svg, "utf8");
}
