// Yüklenen dosyayı (fotoğraf, iPhone HEIC, e-Arşiv PDF) Muse Glimmer'a ve karekod okuyucuya gidecek görsellere çevirir.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseEArchiveQr } from "../qr/parseEArchiveQr.ts";

export type DocumentKind = "jpeg" | "png" | "webp" | "heic" | "pdf";
export type PageMimeType = "image/jpeg" | "image/png" | "image/webp";

export interface PreparedPage {
  bytes: Buffer;
  mimeType: PageMimeType;
}

export interface PreparedDocument {
  kind: DocumentKind;
  /** Analizde kullanılacak sayfalar; ilki aynı zamanda belgenin önizleme görselidir. */
  pages: PreparedPage[];
  /** PDF'e gömülü e-Arşiv karekodlarından okunan, GİB biçimine uyan içerikler (sayfa sırasıyla). */
  qrPayloads: string[];
}

/** PDF'in yalnız ilk sayfaları okunur: e-Arşiv fatura genelde tek sayfadır, kalan sayfalar kota harcamasın. */
export const MAX_PDF_PAGES = 4;
/** Muse ve karekod okuyucunun rahat işlediği boyut; iPhone'un 48 MP fotoğrafları bu sınıra küçültülür. */
const MAX_PIXELS = 16_000_000;
const MAX_LONG_EDGE = 4096;
/** PDF sayfası bu uzun kenarla görüntüye çevrilir (A4'te ~170 dpi): küçük punto satırlar okunur, görsel küçük kalır. */
const PDF_LONG_EDGE = 2000;
const JPEG_QUALITY = 90;

const heicBrands = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

/** Dosya türü desteklenmiyor veya açılamıyor; API bunu 415 olarak döner. */
export class UnsupportedDocumentError extends Error {
  override name = "UnsupportedDocumentError";
}

/** Dosya uzantısına ve Content-Type'a güvenmeden içerikten belge türünü bulur. */
export function sniffDocument(bytes: Uint8Array): DocumentKind | null {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer.length >= 12 && buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (buffer.length >= 16 && buffer.toString("latin1", 4, 8) === "ftyp") {
    // ftyp kutusu: ana marka + uyumlu markalar. AVIF de mif1 taşır; ana markası avif/avis olanı HEIC sayma.
    const boxSize = Math.min(buffer.readUInt32BE(0), buffer.length, 256);
    const major = buffer.toString("latin1", 8, 12);
    const brands = [major];
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) brands.push(buffer.toString("latin1", offset, offset + 4));
    if (!major.startsWith("avi") && brands.some((brand) => heicBrands.has(brand))) return "heic";
  }
  // PDF başlığı dosyanın ilk 1024 baytı içinde olabilir (PDF 1.7, 7.5.2).
  if (buffer.subarray(0, 1024).includes("%PDF-")) return "pdf";
  return null;
}

/** JPEG'in EXIF yön etiketi (1 = düz). iPhone fotoğrafları pikselleri döndürmeden bu etiketle kaydeder. */
export function jpegOrientation(bytes: Buffer): number {
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1];
    const length = bytes.readUInt16BE(offset + 2);
    if (marker === 0xda || length < 2) break; // görüntü verisi başladı
    if (marker === 0xe1 && bytes.toString("latin1", offset + 4, offset + 10) === "Exif\0\0") {
      const tiff = offset + 10;
      const little = bytes.toString("latin1", tiff, tiff + 2) === "II";
      const read16 = (at: number) => (little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at));
      const read32 = (at: number) => (little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
      const end = Math.min(bytes.length, offset + 2 + length);
      const ifd = tiff + read32(tiff + 4);
      if (ifd + 2 > end) return 1;
      const entries = read16(ifd);
      for (let index = 0; index < entries; index++) {
        const entry = ifd + 2 + index * 12;
        if (entry + 12 > end) break;
        if (read16(entry) === 0x0112) {
          const value = read16(entry + 8);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
      return 1;
    }
    offset += 2 + length;
  }
  return 1;
}

const require = createRequire(import.meta.url);
type Canvas = typeof import("@napi-rs/canvas");
let canvasModule: Canvas | undefined;
const canvas = (): Canvas => (canvasModule ??= require("@napi-rs/canvas") as Canvas);

function fitInside(width: number, height: number) {
  const scale = Math.min(1, MAX_LONG_EDGE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Görseli düz (EXIF dönüşü uygulanmış) ve sınır içinde bir JPEG'e çevirir. */
async function normalizeRaster(source: Buffer | { width: number; height: number; data: Uint8ClampedArray }): Promise<PreparedPage> {
  const { createCanvas, loadImage } = canvas();
  if (Buffer.isBuffer(source)) {
    const image = await loadImage(source); // @napi-rs/canvas EXIF yönünü uygular
    const size = fitInside(image.width, image.height);
    const target = createCanvas(size.width, size.height);
    const context = target.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(image, 0, 0, size.width, size.height);
    return { bytes: target.toBuffer("image/jpeg", JPEG_QUALITY), mimeType: "image/jpeg" };
  }
  const original = createCanvas(source.width, source.height);
  original.getContext("2d").putImageData(new (canvas().ImageData)(source.data, source.width, source.height), 0, 0);
  const size = fitInside(source.width, source.height);
  if (size.width === source.width && size.height === source.height) {
    return { bytes: original.toBuffer("image/jpeg", JPEG_QUALITY), mimeType: "image/jpeg" };
  }
  const target = createCanvas(size.width, size.height);
  target.getContext("2d").drawImage(original, 0, 0, size.width, size.height);
  return { bytes: target.toBuffer("image/jpeg", JPEG_QUALITY), mimeType: "image/jpeg" };
}

async function decodeHeic(bytes: Buffer) {
  const { default: decode } = await import("heic-decode");
  return decode({ buffer: new Uint8Array(bytes) });
}

const mimeTypes: Record<"jpeg" | "png" | "webp", PageMimeType> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

async function prepareImage(bytes: Buffer, kind: "jpeg" | "png" | "webp"): Promise<PreparedPage> {
  if (kind === "webp") return { bytes, mimeType: mimeTypes[kind] }; // Skia WebP çözer ama küçültme gerekmez; QR okuyucusu kendi çözer
  const { loadImage } = canvas();
  const rotated = kind === "jpeg" && jpegOrientation(bytes) !== 1;
  // Düz ve makul boyutlu fotoğraflar olduğu gibi kalır (yeniden sıkıştırma okumayı bozmasın).
  const image = rotated ? null : await loadImage(bytes); // açılamayan görsel çağırana hata olarak döner
  if (image && image.width * image.height <= MAX_PIXELS) return { bytes, mimeType: mimeTypes[kind] };
  return normalizeRaster(bytes);
}

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfModule: Promise<PdfJs> | undefined;
const pdfjs = () => (pdfModule ??= import("pdfjs-dist/legacy/build/pdf.mjs"));
// pdf.js dosya yolunun "/" ile bitmesini ister; Windows'ta da düz eğik çizgi kullanılır.
const pdfAssets = (folder: string) =>
  `${fileURLToPath(new URL(folder, import.meta.resolve("pdfjs-dist/package.json"))).replaceAll("\\", "/")}/`;

type Matrix = number[];

/** Sayfadaki her görselin sayfa koordinatındaki dönüşüm matrisi (karekod adayları). */
function imagePlacements(operators: { fnArray: number[]; argsArray: unknown[][] }, { OPS, Util }: PdfJs): Matrix[] {
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  const placements: Matrix[] = [];
  operators.fnArray.forEach((operator, index) => {
    const args = operators.argsArray[index];
    if (operator === OPS.save) stack.push(matrix);
    else if (operator === OPS.restore) matrix = stack.pop() ?? matrix;
    else if (operator === OPS.transform) matrix = Util.transform(matrix, args as Matrix);
    else if (operator === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (Array.isArray(args?.[0])) matrix = Util.transform(matrix, args[0] as Matrix);
    } else if (operator === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? matrix;
    else if (operator === OPS.paintImageXObject || operator === OPS.paintInlineImageXObject || operator === OPS.paintImageMaskXObject) {
      placements.push(matrix);
    }
  });
  return placements;
}

const readQrCode = (): typeof import("jsqr").default => require("jsqr");

/**
 * e-Arşiv PDF'inde karekod küçük bir gömülü görseldir; tüm sayfada aramak yerine her kare görselin bulunduğu alan
 * yüksek çözünürlükte ayrıca çizilip okunur.
 */
async function readPdfQr(page: import("pdfjs-dist/types/src/display/api").PDFPageProxy, lib: PdfJs): Promise<string | null> {
  const placements = imagePlacements(await page.getOperatorList(), lib);
  const base = page.getViewport({ scale: 1 });
  const { createCanvas } = canvas();
  for (const matrix of placements) {
    const device = lib.Util.transform(base.transform, matrix);
    const xs = [device[4], device[4] + device[0], device[4] + device[2], device[4] + device[0] + device[2]];
    const ys = [device[5], device[5] + device[1], device[5] + device[3], device[5] + device[1] + device[3]];
    const width = Math.max(...xs) - Math.min(...xs);
    const height = Math.max(...ys) - Math.min(...ys);
    if (width < 30 || height < 30 || width / height > 1.3 || height / width > 1.3) continue;
    const margin = 0.15 * Math.max(width, height);
    for (const scale of [4, 6]) {
      const left = Math.max(0, Math.min(...xs) - margin) * scale;
      const top = Math.max(0, Math.min(...ys) - margin) * scale;
      const crop = { width: Math.ceil((width + 2 * margin) * scale), height: Math.ceil((height + 2 * margin) * scale) };
      const target = createCanvas(crop.width, crop.height);
      const context = target.getContext("2d");
      const viewport = page.getViewport({ scale, offsetX: -left, offsetY: -top });
      await page.render({ canvas: target as unknown as HTMLCanvasElement, canvasContext: context as unknown as CanvasRenderingContext2D, viewport }).promise;
      const pixels = context.getImageData(0, 0, crop.width, crop.height);
      const code = readQrCode()(new Uint8ClampedArray(pixels.data), crop.width, crop.height);
      if (code && parseEArchiveQr(code.data)) return code.data;
    }
  }
  return null;
}

async function preparePdf(bytes: Buffer): Promise<PreparedDocument> {
  const lib = await pdfjs();
  const task = lib.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    verbosity: 0,
    standardFontDataUrl: pdfAssets("standard_fonts"),
    cMapUrl: pdfAssets("cmaps"),
    cMapPacked: true,
  });
  let document;
  try {
    document = await task.promise;
  } catch {
    throw new UnsupportedDocumentError("PDF açılamadı; dosya bozuk ya da parola korumalı olabilir.");
  }
  try {
    const pages: PreparedPage[] = [];
    const qrPayloads: string[] = [];
    const { createCanvas } = canvas();
    for (let number = 1; number <= Math.min(document.numPages, MAX_PDF_PAGES); number++) {
      const page = await document.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(4, PDF_LONG_EDGE / Math.max(base.width, base.height)) });
      const target = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const context = target.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, target.width, target.height);
      await page.render({ canvas: target as unknown as HTMLCanvasElement, canvasContext: context as unknown as CanvasRenderingContext2D, viewport }).promise;
      pages.push({ bytes: target.toBuffer("image/jpeg", JPEG_QUALITY), mimeType: "image/jpeg" });
      const qr = await readPdfQr(page, lib).catch(() => null);
      if (qr) qrPayloads.push(qr);
      page.cleanup();
    }
    if (pages.length === 0) throw new UnsupportedDocumentError("PDF'te sayfa bulunamadı.");
    return { kind: "pdf", pages, qrPayloads };
  } finally {
    await task.destroy();
  }
}

/** Yüklenen dosyayı analize hazırlar. Desteklenmeyen veya açılamayan dosyada UnsupportedDocumentError atar. */
export async function prepareReceiptDocument(bytes: Buffer): Promise<PreparedDocument> {
  const kind = sniffDocument(bytes);
  if (!kind) throw new UnsupportedDocumentError("Desteklenmeyen dosya türü. JPG, PNG, WEBP, HEIC (iPhone) veya PDF yükleyin.");
  if (kind === "pdf") return preparePdf(bytes);
  if (kind === "heic") {
    let decoded;
    try {
      decoded = await decodeHeic(bytes);
    } catch {
      throw new UnsupportedDocumentError("HEIC fotoğrafı açılamadı.");
    }
    return { kind, pages: [await normalizeRaster(decoded)], qrPayloads: [] };
  }
  try {
    return { kind, pages: [await prepareImage(bytes, kind)], qrPayloads: [] };
  } catch {
    throw new UnsupportedDocumentError("Görsel açılamadı; dosya bozuk olabilir.");
  }
}
