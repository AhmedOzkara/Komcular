// Excel ekstrelerini hücre tablosuna çevirir; dış kütüphane kullanılmaz (yüklenen dosya güvenilmezdir).
//   .xlsx / .xlsm         → zip + XML (Office Open XML)
//   .xls (Excel 97-2003)  → OLE bileşik dosya + BIFF8 kayıtları
//   .xls (HTML tablo)     → bazı bankaların "Excel'e aktar" çıktısı aslında HTML'dir
//   .xls (XML 2003)       → Excel 2003 XML elektronik tablosu
// Tarih hücreleri "gg.aa.yyyy" metnine, sayılar "1234.56" biçimine çevrilir; ekstre ayrıştırıcı metin bekler.
import { inflateRawSync } from "node:zlib";

export type SpreadsheetKind = "xlsx" | "xls" | "html" | "xml2003";

export interface Sheet {
  name: string;
  /** Satır satır hücre metinleri; boş hücre "". */
  rows: string[][];
}

/** Okunamayan / desteklenmeyen elektronik tablo (API 415 döner). */
export class SpreadsheetError extends Error {
  override name = "SpreadsheetError";
}

/** Sıkıştırılmış XML'in açılmış boyut sınırı (zip bombasına karşı). */
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;
const MAX_ROWS = 20_000;
const MAX_COLS = 200;

// ================================================================ Tür tespiti

const startsWith = (buf: Buffer, bytes: number[]) => bytes.every((b, i) => buf[i] === b);

export function detectSpreadsheet(buf: Buffer): SpreadsheetKind | null {
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) return "xlsx";
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "xls";
  const head = decodeText(buf.subarray(0, 4096)).trimStart().toLowerCase();
  if (head.includes("urn:schemas-microsoft-com:office:spreadsheet") && /<workbook\b/.test(head)) return "xml2003";
  if (/^<(!doctype html|html|table|meta|head|body|style)\b/.test(head) || (/^<\?xml/.test(head) && /<html\b/.test(head))) {
    return "html";
  }
  return null;
}

/** Tüm sayfalar. Bozuk / desteklenmeyen dosyada yalnızca SpreadsheetError atar. */
export function readSpreadsheet(buf: Buffer): Sheet[] {
  const kind = detectSpreadsheet(buf);
  if (!kind) throw new SpreadsheetError("Dosya Excel biçiminde değil.");
  try {
    const sheets =
      kind === "xlsx" ? readXlsx(buf)
      : kind === "xls" ? readXls(buf)
      : kind === "html" ? readHtmlTables(decodeText(buf))
      : readXml2003(decodeText(buf));
    return sheets.map((sheet) => ({ name: sheet.name, rows: trimRows(sheet.rows) }));
  } catch (err) {
    if (err instanceof SpreadsheetError) throw err;
    throw new SpreadsheetError(`Excel dosyası okunamadı (bozuk olabilir). Dosyayı Excel'de açıp yeniden kaydetmeyi deneyin.`);
  }
}

function trimRows(rows: string[][]): string[][] {
  const out = rows.slice(0, MAX_ROWS).map((row) => {
    const cells = row.slice(0, MAX_COLS).map((cell) => (cell ?? "").replace(/\s+/g, " ").trim());
    while (cells.length && cells[cells.length - 1] === "") cells.pop();
    return cells;
  });
  while (out.length && out[out.length - 1].length === 0) out.pop();
  return out;
}

function decodeText(buf: Buffer): string {
  if (startsWith(buf, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(buf.subarray(2));
  if (startsWith(buf, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(buf.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1254").decode(buf);
  }
}

// ================================================================ Ortak hücre biçimleme

/** Excel seri günü → "gg.aa.yyyy" (1900 sistemi; 1904 sistemi isteğe bağlı). */
export function excelSerialToDate(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  // 1900 sisteminde Excel 1900'ü artık yıl sayar (60 = 29.02.1900); 61'den itibaren 30.12.1899 tabanı doğrudur.
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 61 ? 31 : 30);
  const dt = new Date(base + Math.floor(serial) * 86_400_000);
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}.${mm}.${dt.getUTCFullYear()}`;
}

/** Sayı hücresi: tam sayı olduğu gibi (kart no, taksit), kesirli 2 haneye yuvarlanır (tutar). */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n)) return Number.isSafeInteger(n) ? String(n) : n.toFixed(0);
  return String(Math.round(n * 100) / 100);
}

/** Yerleşik Excel tarih biçimleri (14–22, 45–47) ve tarih kodları içeren özel biçimler. */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
export function isDateFormat(id: number, code: string | undefined): boolean {
  if (code === undefined) return BUILTIN_DATE_FORMATS.has(id);
  const stripped = code
    .replace(/"[^"]*"/g, "") // tırnaklı metin
    .replace(/\[(?!h\]|m\]|s\])[^\]]*\]/gi, "") // [$-41F], [Red] (süre kodları hariç)
    .replace(/\\./g, "");
  return /[dmy]/i.test(stripped) && !/^[#0.,%\s]*$/.test(stripped) && !/general/i.test(stripped);
}

// ================================================================ XML yardımcıları

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return XML_ENTITIES[code.toLowerCase()] ?? whole;
  });
}

const attr = (tag: string, name: string) => {
  const match = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return match ? decodeEntities(match[1] ?? match[2]) : undefined;
};

/**
 * Adı verilen öğeler (iç içe olmayan): açılış etiketinin öznitelikleri ve kapanışa (yoksa bir sonraki aynı öğeye)
 * kadar gövdesi. Kapanışı eksik / bozuk dosyada da doğrusal sürede çalışır (yavaşlatma saldırısına karşı).
 */
export function elements(xml: string, name: string): Array<{ attrs: string; body: string }> {
  const open = new RegExp(`<${name}(?=[\\s/>])([^<>]*)>`, "g");
  const close = new RegExp(`</${name}\\s*>`);
  const found = [...xml.matchAll(open)];
  return found.map((match, i) => {
    const selfClosing = match[1].endsWith("/");
    const start = match.index! + match[0].length;
    const end = i + 1 < found.length ? found[i + 1].index! : xml.length;
    let body = selfClosing ? "" : xml.slice(start, end);
    const closeAt = body.search(close);
    if (closeAt >= 0) body = body.slice(0, closeAt);
    return { attrs: selfClosing ? match[1].slice(0, -1) : match[1], body };
  });
}

/** Metindeki açılış…kapanış bloklarını siler (yorum, script); kapanışı yoksa sona kadar. Doğrusal. */
function removeBlocks(text: string, open: RegExp, close: string): string {
  let out = "";
  let pos = 0;
  const lower = text.toLowerCase();
  const opener = new RegExp(open.source, "gi");
  for (let match = opener.exec(text); match; match = opener.exec(text)) {
    out += text.slice(pos, match.index);
    const end = lower.indexOf(close, match.index + match[0].length);
    pos = end < 0 ? text.length : end + close.length;
    opener.lastIndex = pos;
  }
  return out + text.slice(pos);
}

/** <t>…</t> parçalarının birleşimi (zengin metin dahil, fonetik <rPh> hariç). */
const textRuns = (xml: string) =>
  elements(removeBlocks(xml, /<rPh\b/, "</rph>"), "t")
    .map((t) => decodeEntities(t.body))
    .join("");

/** "BC12" → 54 (0 tabanlı sütun) */
function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    if (ch < "A" || ch > "Z") break;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

// ================================================================ Zip (yalnız okuma)

/** Zip içindeki dosyalar (ad → tembel okuyucu). e-Fatura ZIP paketleri de bu okuyucuyla açılır. */
export const unzipEntries = (buf: Buffer) => unzip(buf);

function unzip(buf: Buffer): Map<string, () => Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new SpreadsheetError("Excel (xlsx) dosyası bozuk: zip dizini bulunamadı.");
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries = new Map<string, () => Buffer>();
  let budget = MAX_UNPACKED_BYTES;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new SpreadsheetError("Excel (xlsx) dosyası bozuk: zip dizini okunamadı.");
    }
    const flags = buf.readUInt16LE(offset + 8);
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLength).toString("utf8").replace(/^\//, "");
    offset += 46 + nameLength + extraLength + commentLength;
    entries.set(name, () => {
      if (flags & 0x1) throw new SpreadsheetError("Excel dosyası şifreli; şifresini kaldırıp yeniden kaydedin.");
      if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
        throw new SpreadsheetError("Excel (xlsx) dosyası bozuk.");
      }
      const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
      const data = buf.subarray(start, start + compressedSize);
      let out: Buffer;
      if (method === 0) out = Buffer.from(data);
      else if (method === 8) {
        try {
          out = inflateRawSync(data, { maxOutputLength: budget });
        } catch {
          throw new SpreadsheetError("Excel (xlsx) dosyası açılamadı (bozuk veya çok büyük).");
        }
      } else throw new SpreadsheetError(`Excel (xlsx) sıkıştırma yöntemi desteklenmiyor (${method}).`);
      budget -= out.length;
      if (budget < 0) throw new SpreadsheetError("Excel dosyası açıldığında çok büyük.");
      return out;
    });
  }
  return entries;
}

// ================================================================ .xlsx

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

function readXlsx(buf: Buffer): Sheet[] {
  const zip = unzip(buf);
  const text = (name: string) => {
    const entry = zip.get(name);
    return entry ? entry().toString("utf8") : null;
  };
  const workbookPath = (() => {
    const rels = text("_rels/.rels");
    const tag = [...(rels ?? "").matchAll(/<Relationship\b[^<>]*>/g)].find(([t]) => (attr(t, "Type") ?? "").endsWith("/officeDocument"))?.[0];
    const target = tag ? attr(tag, "Target") : undefined;
    return target ? resolvePath("", target) : "xl/workbook.xml";
  })();
  const workbook = text(workbookPath);
  if (!workbook) throw new SpreadsheetError("Excel (xlsx) dosyasında çalışma kitabı yok.");
  const date1904 = /<workbookPr\b[^<>]*\bdate1904\s*=\s*["'](1|true)["']/.test(workbook);

  const relsPath = resolvePath(workbookPath, `_rels/${workbookPath.split("/").pop()}.rels`);
  const targets = new Map<string, string>();
  for (const [tag] of (text(relsPath) ?? "").matchAll(/<Relationship\b[^<>]*>/g)) {
    const id = attr(tag, "Id");
    const target = attr(tag, "Target");
    if (id && target) targets.set(id, resolvePath(workbookPath, target));
  }
  const relOf = (type: string) => {
    for (const [tag] of (text(relsPath) ?? "").matchAll(/<Relationship\b[^<>]*>/g)) {
      if ((attr(tag, "Type") ?? "").endsWith(`/${type}`)) return resolvePath(workbookPath, attr(tag, "Target")!);
    }
    return null;
  };

  const shared: string[] = [];
  const sstXml = text(relOf("sharedStrings") ?? "xl/sharedStrings.xml");
  if (sstXml) for (const si of elements(sstXml, "si")) shared.push(textRuns(si.body));

  // Stil numarası → tarih biçimi mi?
  const dateStyles = new Set<number>();
  const stylesXml = text(relOf("styles") ?? "xl/styles.xml");
  if (stylesXml) {
    const customFormats = new Map<number, string>();
    for (const [tag] of stylesXml.matchAll(/<numFmt\b[^<>]*>/g)) {
      customFormats.set(Number(attr(tag, "numFmtId")), attr(tag, "formatCode") ?? "");
    }
    const cellXfs = stylesXml.match(/<cellXfs\b[^<>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? "";
    [...cellXfs.matchAll(/<xf\b[^<>]*>/g)].forEach(([tag], index) => {
      const id = Number(attr(tag, "numFmtId") ?? 0);
      if (isDateFormat(id, customFormats.get(id))) dateStyles.add(index);
    });
  }

  const sheets: Sheet[] = [];
  for (const [tag] of workbook.matchAll(/<sheet\b[^<>]*>/g)) {
    const relId = attr(tag, "r:id") ?? attr(tag, "id");
    const sheetPath = relId ? targets.get(relId) : undefined;
    const xml = sheetPath ? text(sheetPath) : null;
    if (!xml) continue;
    sheets.push({ name: attr(tag, "name") ?? `Sayfa ${sheets.length + 1}`, rows: xlsxSheetRows(xml, shared, dateStyles, date1904) });
  }
  if (sheets.length === 0) throw new SpreadsheetError("Excel (xlsx) dosyasında okunabilir sayfa yok.");
  return sheets;
}

function xlsxSheetRows(xml: string, shared: string[], dateStyles: Set<number>, date1904: boolean): string[][] {
  const rows: string[][] = [];
  let nextRow = 0;
  const data = xml.match(/<sheetData\b[^<>]*>([\s\S]*?)<\/sheetData>/)?.[1] ?? "";
  for (const { attrs: rowTag, body: rowBody } of elements(data, "row")) {
    const rowNumber = Number(attr(rowTag, "r") ?? nextRow + 1) - 1;
    if (!Number.isInteger(rowNumber) || rowNumber < 0) continue;
    nextRow = rowNumber + 1;
    if (rowNumber >= MAX_ROWS) break;
    const cells: string[] = [];
    let nextCol = 0;
    for (const { attrs: cellTag, body: cellBody } of elements(rowBody, "c")) {
      const ref = attr(cellTag, "r");
      const col = ref ? columnIndex(ref) : nextCol;
      nextCol = col + 1;
      if (col < 0 || col >= MAX_COLS) continue;
      const type = attr(cellTag, "t") ?? "n";
      const raw = cellBody.match(/<v\b[^<>]*>([\s\S]*?)<\/v>/)?.[1];
      let value = "";
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (type === "inlineStr") value = textRuns(cellBody.match(/<is\b[^<>]*>([\s\S]*?)<\/is>/)?.[1] ?? "");
      else if (type === "str" || type === "e") value = decodeEntities(raw ?? "");
      else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
      else if (type === "d") value = isoToTr(decodeEntities(raw ?? ""));
      else if (raw !== undefined) {
        const n = Number(raw);
        value = dateStyles.has(Number(attr(cellTag, "s") ?? 0)) ? excelSerialToDate(n, date1904) ?? formatNumber(n) : formatNumber(n);
      }
      while (cells.length < col) cells.push("");
      cells[col] = value;
    }
    while (rows.length < rowNumber) rows.push([]);
    rows[rowNumber] = cells;
  }
  return rows;
}

/** "2026-12-05T00:00:00" → "05.12.2026" */
const isoToTr = (iso: string) => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
};

// ================================================================ .xls (OLE bileşik dosya + BIFF8)

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

/** Bileşik dosyadan (Compound File Binary) adı verilen akışı okur. */
function readCfbStream(buf: Buffer, names: string[]): Buffer | null {
  if (buf.length < 512) throw new SpreadsheetError("Excel (xls) dosyası bozuk.");
  const sectorShift = buf.readUInt16LE(30);
  const miniShift = buf.readUInt16LE(32);
  if (sectorShift !== 9 && sectorShift !== 12) throw new SpreadsheetError("Excel (xls) dosyası bozuk.");
  const sectorSize = 1 << sectorShift;
  const miniSize = 1 << miniShift;
  const dirStart = buf.readUInt32LE(48);
  const miniCutoff = buf.readUInt32LE(56);
  const miniFatStart = buf.readUInt32LE(60);
  let difatSector = buf.readUInt32LE(68);
  // Başlık ilk sektörü kaplar (v3: 512, v4: 4096 bayt); n. sektör (n + 1) × sektör boyutundadır.
  const sectorCount = Math.floor(buf.length / sectorSize) - 1;
  const sectorOffset = (id: number) => (id + 1) * sectorSize;

  // DIFAT → FAT sektörleri
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const id = buf.readUInt32LE(76 + i * 4);
    if (id !== FREESECT && id !== ENDOFCHAIN) fatSectors.push(id);
  }
  for (let guard = 0; difatSector !== ENDOFCHAIN && difatSector !== FREESECT && guard < sectorCount; guard++) {
    if (difatSector >= sectorCount) break;
    const base = sectorOffset(difatSector);
    for (let i = 0; i < sectorSize / 4 - 1; i++) {
      const id = buf.readUInt32LE(base + i * 4);
      if (id !== FREESECT && id !== ENDOFCHAIN) fatSectors.push(id);
    }
    difatSector = buf.readUInt32LE(base + sectorSize - 4);
  }
  const fat: number[] = [];
  for (const id of fatSectors) {
    if (id >= sectorCount) continue;
    const base = sectorOffset(id);
    for (let i = 0; i < sectorSize / 4; i++) fat.push(buf.readUInt32LE(base + i * 4));
  }

  const chain = (start: number, table: number[], limit: number) => {
    const ids: number[] = [];
    const seen = new Set<number>();
    for (let id = start; id !== ENDOFCHAIN && id < table.length && id < limit; id = table[id]) {
      if (seen.has(id)) throw new SpreadsheetError("Excel (xls) dosyası bozuk (döngülü sektör zinciri).");
      seen.add(id);
      ids.push(id);
    }
    return ids;
  };
  const readChain = (start: number) =>
    Buffer.concat(chain(start, fat, sectorCount).map((id) => buf.subarray(sectorOffset(id), sectorOffset(id) + sectorSize)));

  const dir = readChain(dirStart);
  interface Entry { name: string; type: number; start: number; size: number }
  const entries: Entry[] = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const nameLength = dir.readUInt16LE(off + 64);
    entries.push({
      name: dir.subarray(off, off + Math.max(0, Math.min(64, nameLength) - 2)).toString("utf16le"),
      type: dir[off + 66],
      start: dir.readUInt32LE(off + 116),
      size: dir.readUInt32LE(off + 120),
    });
  }
  const entry = entries.find((e) => e.type === 2 && names.includes(e.name));
  if (!entry) return null;
  if (entry.size >= miniCutoff) return readChain(entry.start).subarray(0, entry.size);

  // Küçük akış: kök girdinin mini akışında, mini FAT ile.
  const root = entries.find((e) => e.type === 5);
  if (!root) throw new SpreadsheetError("Excel (xls) dosyası bozuk.");
  const miniStream = readChain(root.start);
  const miniFatBuf = readChain(miniFatStart);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBuf.length; i += 4) miniFat.push(miniFatBuf.readUInt32LE(i));
  const ids = chain(entry.start, miniFat, Math.floor(miniStream.length / miniSize));
  return Buffer.concat(ids.map((id) => miniStream.subarray(id * miniSize, (id + 1) * miniSize))).subarray(0, entry.size);
}

/** BIFF8 metni (XLUnicodeString / RichExtendedString); CONTINUE sınırında yeni bayrak baytı gelir. */
class BiffReader {
  private chunk = 0;
  private pos = 0;
  constructor(private readonly chunks: Buffer[]) {}

  private ensure(): void {
    while (this.chunk < this.chunks.length && this.pos >= this.chunks[this.chunk].length) {
      this.chunk++;
      this.pos = 0;
    }
    if (this.chunk >= this.chunks.length) throw new SpreadsheetError("Excel (xls) metin tablosu bozuk.");
  }
  u8(): number {
    this.ensure();
    return this.chunks[this.chunk][this.pos++];
  }
  u16(): number {
    return this.u8() | (this.u8() << 8);
  }
  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
  skip(n: number): void {
    for (let left = n; left > 0; ) {
      this.ensure();
      const take = Math.min(left, this.chunks[this.chunk].length - this.pos);
      this.pos += take;
      left -= take;
    }
  }
  string(): string {
    const count = this.u16();
    let flags = this.u8();
    const runs = flags & 0x08 ? this.u16() : 0;
    const ext = flags & 0x04 ? this.u32() : 0;
    let out = "";
    while (out.length < count) {
      this.ensure();
      const current = this.chunks[this.chunk];
      if (this.pos >= current.length) continue;
      const wide = (flags & 0x01) !== 0;
      const available = Math.floor((current.length - this.pos) / (wide ? 2 : 1));
      const take = Math.min(count - out.length, available);
      const end = this.pos + take * (wide ? 2 : 1);
      out += wide ? current.toString("utf16le", this.pos, end) : current.toString("latin1", this.pos, end);
      this.pos = end;
      if (out.length < count) {
        // Metin CONTINUE kaydına taşıyor: yeni kaydın ilk baytı yalnızca "geniş karakter" bayrağıdır.
        this.chunk++;
        this.pos = 0;
        this.ensure();
        flags = (flags & ~0x01) | (this.chunks[this.chunk][this.pos++] & 0x01);
      }
    }
    this.skip(runs * 4 + ext);
    return out;
  }
}

/** RK sayısı: 30 bitlik tam sayı veya IEEE üst 30 biti, isteğe bağlı /100. */
function rkValue(rk: number): number {
  let value: number;
  if (rk & 0x02) value = rk >> 2;
  else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4);
    value = b.readDoubleLE(0);
  }
  return rk & 0x01 ? value / 100 : value;
}

/** Kayıt içindeki kısa BIFF8 metni (BOUNDSHEET, FORMAT, LABEL, STRING). */
function shortString(data: Buffer, offset: number, lengthBytes: 1 | 2): string {
  const count = lengthBytes === 1 ? data[offset] : data.readUInt16LE(offset);
  const flags = data[offset + lengthBytes];
  const start = offset + lengthBytes + 1;
  return flags & 0x01 ? data.toString("utf16le", start, start + count * 2) : data.toString("latin1", start, start + count);
}

function readXls(buf: Buffer): Sheet[] {
  const stream = readCfbStream(buf, ["Workbook", "Book"]);
  if (!stream) throw new SpreadsheetError("Excel (xls) dosyasında çalışma kitabı yok.");

  const records: Array<{ type: number; offset: number; data: Buffer }> = [];
  for (let off = 0; off + 4 <= stream.length; ) {
    const type = stream.readUInt16LE(off);
    const size = stream.readUInt16LE(off + 2);
    records.push({ type, offset: off, data: stream.subarray(off + 4, off + 4 + size) });
    off += 4 + size;
  }
  const bof = records[0];
  if (!bof || bof.type !== 0x0809 || bof.data.readUInt16LE(0) !== 0x0600) {
    throw new SpreadsheetError("Bu Excel dosyası çok eski bir sürümde (Excel 95 veya öncesi); Excel'de .xlsx olarak kaydedin.");
  }

  // Çalışma kitabı genel kayıtları: sayfalar, paylaşılan metinler, biçimler.
  const sheetsMeta: Array<{ name: string; offset: number }> = [];
  const shared: string[] = [];
  const formats = new Map<number, string>();
  const xfFormat: number[] = [];
  let date1904 = false;
  for (let i = 0; i < records.length; i++) {
    const { type, data } = records[i];
    if (type === 0x002f) throw new SpreadsheetError("Excel dosyası şifreli; şifresini kaldırıp yeniden kaydedin.");
    if (type === 0x0085 && data[5] === 0) sheetsMeta.push({ offset: data.readUInt32LE(0), name: shortString(data, 6, 1) });
    else if (type === 0x0022) date1904 = data.readUInt16LE(0) === 1;
    else if (type === 0x041e) formats.set(data.readUInt16LE(0), shortString(data, 2, 2));
    else if (type === 0x00e0) xfFormat.push(data.readUInt16LE(2));
    else if (type === 0x00fc) {
      const chunks = [data.subarray(8)];
      while (records[i + 1]?.type === 0x003c) chunks.push(records[++i].data);
      const unique = data.readUInt32LE(4);
      const reader = new BiffReader(chunks);
      for (let n = 0; n < unique; n++) shared.push(reader.string());
    } else if (type === 0x000a) break; // çalışma kitabı bölümünün sonu
  }
  const isDateXf = (xf: number) => {
    const id = xfFormat[xf];
    return id !== undefined && isDateFormat(id, formats.get(id));
  };
  const numberCell = (n: number, xf: number) => (isDateXf(xf) ? excelSerialToDate(n, date1904) ?? formatNumber(n) : formatNumber(n));

  const sheets: Sheet[] = [];
  for (const meta of sheetsMeta) {
    let index = records.findIndex((r) => r.offset === meta.offset);
    if (index < 0) continue;
    const rows: string[][] = [];
    const put = (row: number, col: number, value: string) => {
      if (row >= MAX_ROWS || col >= MAX_COLS) return;
      while (rows.length <= row) rows.push([]);
      const cells = rows[row];
      while (cells.length < col) cells.push("");
      cells[col] = value;
    };
    let pendingFormula: { row: number; col: number } | null = null;
    for (index++; index < records.length && records[index].type !== 0x000a; index++) {
      const { type, data } = records[index];
      if (type === 0x0207) {
        // STRING: bir önceki FORMULA'nın metin sonucu
        if (pendingFormula && data.length >= 3) put(pendingFormula.row, pendingFormula.col, shortString(data, 0, 2));
        pendingFormula = null;
        continue;
      }
      if (data.length < 6) continue;
      const row = data.readUInt16LE(0);
      const col = data.readUInt16LE(2);
      switch (type) {
        case 0x00fd: // LABELSST
          put(row, col, shared[data.readUInt32LE(6)] ?? "");
          break;
        case 0x0204: // LABEL
          put(row, col, shortString(data, 6, 2));
          break;
        case 0x0203: // NUMBER
          put(row, col, numberCell(data.readDoubleLE(6), data.readUInt16LE(4)));
          break;
        case 0x027e: // RK
          put(row, col, numberCell(rkValue(data.readInt32LE(6)), data.readUInt16LE(4)));
          break;
        case 0x00bd: {
          // MULRK: sütun sütun (xf, rk) çiftleri
          const last = data.readUInt16LE(data.length - 2);
          for (let c = col, off = 4; c <= last && off + 6 <= data.length - 2; c++, off += 6) {
            put(row, c, numberCell(rkValue(data.readInt32LE(off + 2)), data.readUInt16LE(off)));
          }
          break;
        }
        case 0x0006: {
          // FORMULA: önbellekteki sonuç; 0xFFFF ile biten sonuç metin ise ardından STRING kaydı gelir.
          if (data.readUInt16LE(12) === 0xffff) {
            const kind = data[6];
            if (kind === 0) pendingFormula = { row, col };
            else if (kind === 1) put(row, col, data[8] ? "TRUE" : "FALSE");
          } else put(row, col, numberCell(data.readDoubleLE(6), data.readUInt16LE(4)));
          break;
        }
      }
    }
    sheets.push({ name: meta.name, rows });
  }
  if (sheets.length === 0) throw new SpreadsheetError("Excel (xls) dosyasında okunabilir sayfa yok.");
  return sheets;
}

// ================================================================ HTML tablo ve Excel 2003 XML

const stripTags = (html: string) =>
  decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^<>]+>/g, " "));

function readHtmlTables(html: string): Sheet[] {
  let clean = removeBlocks(html, /<!--/, "-->");
  clean = removeBlocks(clean, /<script\b/, "</script>");
  clean = removeBlocks(clean, /<style\b/, "</style>");
  const rows: string[][] = [];
  const spans = new Map<number, { left: number; value: string }>(); // rowspan ile aşağı taşan hücreler
  for (const [, rowHtml] of clean.matchAll(/<tr\b[^<>]*>([\s\S]*?)(?=<tr\b|<\/table>|$)/gi)) {
    const cells: string[] = [];
    let col = 0;
    const fillSpans = () => {
      while (spans.has(col)) {
        const span = spans.get(col)!;
        cells[col] = span.value;
        if (--span.left === 0) spans.delete(col);
        col++;
      }
    };
    for (const [, tag, body] of rowHtml.matchAll(/<t[dh]\b([^<>]*)>([\s\S]*?)(?=<t[dh]\b|<\/tr>|$)/gi)) {
      fillSpans();
      const value = stripTags(body.replace(/<\/t[dh]>[\s\S]*$/i, ""));
      const colspan = Math.min(MAX_COLS, Math.max(1, Number(attr(tag, "colspan")) || 1));
      const rowspan = Math.min(MAX_ROWS, Math.max(1, Number(attr(tag, "rowspan")) || 1));
      for (let k = 0; k < colspan && col < MAX_COLS; k++) {
        cells[col] = k === 0 ? value : "";
        if (rowspan > 1) spans.set(col, { left: rowspan - 1, value: k === 0 ? value : "" });
        col++;
      }
    }
    fillSpans();
    rows.push(Array.from(cells, (c) => c ?? ""));
    if (rows.length >= MAX_ROWS) break;
  }
  if (rows.length === 0) throw new SpreadsheetError("Dosyada tablo bulunamadı.");
  return [{ name: "Tablo", rows }];
}

function readXml2003(xml: string): Sheet[] {
  const sheets: Sheet[] = [];
  for (const { attrs: wsTag, body: wsBody } of elements(xml, "(?:ss:)?Worksheet")) {
    const rows: string[][] = [];
    let r = 0;
    for (const { attrs: rowTag, body: rowBody } of elements(wsBody, "(?:ss:)?Row")) {
      const index = Number(attr(rowTag, "ss:Index"));
      if (index > 0) r = index - 1;
      if (r >= MAX_ROWS) break;
      const cells: string[] = [];
      let c = 0;
      for (const { attrs: cellTag, body: cellBody } of elements(rowBody, "(?:ss:)?Cell")) {
        const ci = Number(attr(cellTag, "ss:Index"));
        if (ci > 0) c = ci - 1;
        if (c >= MAX_COLS) break;
        const data = cellBody.match(/<(?:ss:)?Data\b([^<>]*)>([\s\S]*?)<\/(?:ss:)?Data>/);
        let value = data ? stripTags(data[2]) : "";
        const type = data ? attr(data[1], "ss:Type") : undefined;
        if (type === "DateTime") value = isoToTr(value);
        else if (type === "Number" && value) value = formatNumber(Number(value));
        while (cells.length < c) cells.push("");
        cells[c] = value;
        c += 1 + (Number(attr(cellTag, "ss:MergeAcross")) || 0);
      }
      while (rows.length < r) rows.push([]);
      rows[r] = cells;
      r++;
    }
    sheets.push({ name: attr(wsTag, "ss:Name") ?? `Sayfa ${sheets.length + 1}`, rows });
  }
  if (sheets.length === 0) throw new SpreadsheetError("Excel XML dosyasında sayfa yok.");
  return sheets;
}
