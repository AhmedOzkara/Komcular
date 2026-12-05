// Dijital PDF'in (banka ekstresi gibi) metnini satır satır, sütun konumlarıyla çıkarır. Yapay zekâ kullanılmaz.
import { UnsupportedDocumentError, openPdf, sniffDocument } from "./prepareDocument.ts";

/** Bir satırdaki metin parçası; x sayfanın solundan uzaklıktır (pt). */
export interface PdfTextCell {
  x: number;
  text: string;
}

export interface PdfTextLine {
  page: number;
  /** Sayfanın üstünden uzaklık (pt); aynı sayfada yukarıdan aşağı sıralıdır. */
  top: number;
  cells: PdfTextCell[];
  /** Parçaların soldan sağa birleşimi. */
  text: string;
}

/** Banka ekstreleri birkaç sayfadır; hesap dökümleri uzayabilir. */
export const MAX_TEXT_PAGES = 30;
/** Aynı satır sayılan dikey sapma (pt). */
const LINE_TOLERANCE = 2.5;

/**
 * PDF'teki metni sayfa sayfa, yukarıdan aşağı satırlara ayırır. Taranmış (yalnız görsel) PDF'te boş liste döner.
 * PDF değilse veya açılamıyorsa UnsupportedDocumentError atar.
 */
export async function extractPdfTextLines(bytes: Buffer, maxPages = MAX_TEXT_PAGES): Promise<PdfTextLine[]> {
  if (sniffDocument(bytes) !== "pdf") throw new UnsupportedDocumentError("Dosya PDF değil.");
  const { task, document } = await openPdf(bytes);
  try {
    const lines: PdfTextLine[] = [];
    for (let number = 1; number <= Math.min(document.numPages, maxPages); number++) {
      const page = await document.getPage(number);
      const height = page.getViewport({ scale: 1 }).height;
      const rows: Array<{ top: number; cells: PdfTextCell[] }> = [];
      for (const item of (await page.getTextContent()).items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const top = height - item.transform[5];
        const cell = { x: item.transform[4], text: item.str.replace(/\s+/g, " ").trim() };
        const row = rows.find((candidate) => Math.abs(candidate.top - top) <= LINE_TOLERANCE);
        if (row) row.cells.push(cell);
        else rows.push({ top, cells: [cell] });
      }
      for (const row of rows.sort((left, right) => left.top - right.top)) {
        const cells = row.cells.sort((left, right) => left.x - right.x);
        lines.push({ page: number, top: Math.round(row.top * 10) / 10, cells, text: cells.map((cell) => cell.text).join(" ") });
      }
      page.cleanup();
    }
    return lines;
  } finally {
    await task.destroy();
  }
}
