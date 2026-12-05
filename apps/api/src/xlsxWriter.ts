// Bağımlılıksız .xlsx (Office Open XML) yazıcısı. Metinler "inline string" olarak yazılır: hücre hiçbir zaman formül
// olarak yorumlanmaz (fişten okunan satıcı adı "=..." ile başlasa bile).
import { createZip } from "./zipWriter";

export type CellValue = string | number | null | { date: string } | { money: number };

export interface SheetColumn {
  header: string;
  /** Excel karakter genişliği. */
  width?: number;
}

export interface SheetSpec {
  name: string;
  columns: SheetColumn[];
  rows: CellValue[][];
  /** Başlık satırına otomatik filtre ve dondurma (varsayılan: açık). */
  table?: boolean;
}

// Stil indeksleri (styles.xml cellXfs sırası)
const STYLE_HEADER = 1;
const STYLE_MONEY = 2;
const STYLE_DATE = 3;
const STYLE_BOLD_MONEY = 4;

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const esc = (s: string) =>
  s
    // XML 1.0'da geçersiz kontrol karakterleri atılır.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** yyyy-mm-dd → Excel seri tarihi (1900 sistemi). Geçersizse null. */
export function isoToExcelSerial(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // 2026-02-29 gibi geçersiz günler Date.UTC'de sonraki aya kayar; metin olarak bırakılır.
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== iso) return null;
  return Math.round(t / 86_400_000) + 25569;
}

function cellXml(ref: string, value: CellValue, header: boolean): string {
  if (value === null || value === "") return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? `<c r="${ref}"><v>${value}</v></c>` : "";
  }
  if (typeof value === "object" && "money" in value) {
    if (!Number.isFinite(value.money)) return "";
    return `<c r="${ref}" s="${header ? STYLE_BOLD_MONEY : STYLE_MONEY}"><v>${Math.round(value.money * 100) / 100}</v></c>`;
  }
  if (typeof value === "object" && "date" in value) {
    const serial = isoToExcelSerial(value.date);
    if (serial !== null) return `<c r="${ref}" s="${STYLE_DATE}"><v>${serial}</v></c>`;
    value = value.date;
  }
  const text = String(value).slice(0, 32_767);
  return `<c r="${ref}" t="inlineStr"${header ? ` s="${STYLE_HEADER}"` : ""}><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

function sheetXml(sheet: SheetSpec): string {
  const table = sheet.table !== false;
  const lastCol = columnName(Math.max(sheet.columns.length, 1) - 1);
  const rows: string[] = [];
  const header = sheet.columns.map((c, i) => cellXml(`${columnName(i)}1`, c.header, true)).join("");
  rows.push(`<row r="1">${header}</row>`);
  sheet.rows.forEach((row, r) => {
    const n = r + 2;
    // Satırdaki ilk hücre "TOPLAM" ise satır kalın yazılır (özet satırları).
    const bold = typeof row[0] === "string" && /^TOPLAM/.test(row[0]);
    const cells = row.map((v, c) => cellXml(`${columnName(c)}${n}`, v, bold)).join("");
    rows.push(`<row r="${n}">${cells}</row>`);
  });
  const cols = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"/>`).join("");
  const pane = table
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const filter = table && sheet.rows.length > 0 ? `<autoFilter ref="A1:${lastCol}${sheet.rows.length + 1}"/>` : "";
  return (
    XML_HEADER +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `${pane}<cols>${cols}</cols><sheetData>${rows.join("")}</sheetData>${filter}</worksheet>`
  );
}

const STYLES =
  XML_HEADER +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE2F0EE"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="5">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
  "</cellXfs>" +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

/** Excel sayfa adı: en fazla 31 karakter, : \ / ? * [ ] içeremez, benzersiz. */
function sheetNames(sheets: SheetSpec[]): string[] {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    let name = s.name.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31) || `Sayfa${i + 1}`;
    while (used.has(name.toLowerCase())) name = `${name.slice(0, 28)}_${i + 1}`;
    used.add(name.toLowerCase());
    return name;
  });
}

export function writeXlsx(sheets: SheetSpec[], meta: { title?: string; modified?: Date } = {}): Buffer {
  const names = sheetNames(sheets);
  const modified = meta.modified ?? new Date();
  const files = [
    {
      name: "[Content_Types].xml",
      data:
        XML_HEADER +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        sheets
          .map(
            (_, i) =>
              `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join("") +
        "</Types>",
    },
    {
      name: "_rels/.rels",
      data:
        XML_HEADER +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        "</Relationships>",
    },
    {
      name: "docProps/core.xml",
      data:
        XML_HEADER +
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        `<dc:title>${esc(meta.title ?? "")}</dc:title><dc:creator>Mali Müşavirin Asistanı</dc:creator>` +
        `<dcterms:modified xsi:type="dcterms:W3CDTF">${modified.toISOString().replace(/\.\d{3}Z$/, "Z")}</dcterms:modified>` +
        "</cp:coreProperties>",
    },
    {
      name: "xl/workbook.xml",
      data:
        XML_HEADER +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
        "</sheets></workbook>",
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data:
        XML_HEADER +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        "</Relationships>",
    },
    { name: "xl/styles.xml", data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return createZip(files, modified);
}
