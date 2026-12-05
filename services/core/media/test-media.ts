import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import QRCode from "qrcode";
import { parseEArchiveQr } from "../qr/parseEArchiveQr.ts";
import { extractPdfTextLines } from "./pdfText.ts";
import { MAX_PDF_PAGES, UnsupportedDocumentError, jpegOrientation, prepareReceiptDocument, sniffDocument } from "./prepareDocument.ts";

const { loadImage } = createRequire(import.meta.url)("@napi-rs/canvas") as typeof import("@napi-rs/canvas");

// GİB Karekod Standardı biçiminde, sentetik kimlik bilgileriyle.
const qrInvoice = JSON.stringify({
  vkntckn: "1234567890", avkntckn: "11111111111", senaryo: "EARSIVFATURA", tip: "SATIS", tarih: "2026-12-03",
  no: "ABC2026000000001", ettn: "04e26a62-7c00-45d0-968c-6f7c60834525", parabirimi: "TRY", malhizmettoplam: "100.00",
  "kdvmatrah(20)": "100.00", "hesaplanankdv(20)": "20.00", vergidahil: "120.00", odenecek: "120.00",
});

/** iPhone gibi pikselleri döndürmeden EXIF yön etiketiyle kaydedilmiş JPEG. */
function jpegWithOrientation(orientation: number, width = 40, height = 20) {
  const plain = jpeg.encode({ data: Buffer.alloc(width * height * 4, 255), width, height }, 90).data;
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]), payload]);
  return Buffer.concat([plain.subarray(0, 2), app1, plain.subarray(2)]);
}

/** Her sayfası verilen içerik akışını çizen en küçük geçerli PDF; isteğe bağlı RGB görsel (/Im1) içerir. */
function buildPdf(pageContents: string[], image?: { width: number; height: number; rgb: Buffer }) {
  const objects: Buffer[] = [];
  const add = (body: string | Buffer) => objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1"));
  const pageIds = pageContents.map((_, index) => 5 + index * 2);
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  add(image
    ? Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${image.rgb.length} >>\nstream\n`, "latin1"), image.rgb, Buffer.from("\nendstream", "latin1")])
    : "<< >>");
  for (const [index, content] of pageContents.entries()) {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> /XObject << /Im1 4 0 R >> >> /Contents ${pageIds[index] + 1} 0 R >>`);
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  const chunks = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [];
  let length = chunks[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
    chunks.push(chunk);
    length += chunk.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`].join("");
  return Buffer.concat([...chunks, Buffer.from(xref, "latin1")]);
}

/** PDF'lerdeki gibi kenar boşluğu olmayan, modül başına bir pikselli karekod görseli. */
async function qrImage(payload: string) {
  const png = PNG.sync.read(await QRCode.toBuffer(payload, { margin: 0, scale: 1, errorCorrectionLevel: "M" }));
  const rgb = Buffer.alloc(png.width * png.height * 3);
  for (let pixel = 0; pixel < png.width * png.height; pixel++) png.data.copy(rgb, pixel * 3, pixel * 4, pixel * 4 + 3);
  return { width: png.width, height: png.height, rgb };
}

test("dosya türü uzantıya değil içeriğe göre bulunur: fotoğraf, iPhone HEIC ve PDF", () => {
  const ftyp = (...brands: string[]) => {
    const box = Buffer.alloc(8 + brands.length * 4 + 4);
    box.writeUInt32BE(box.length, 0);
    box.write("ftyp", 4, "latin1");
    box.write(brands[0], 8, "latin1");
    brands.slice(1).forEach((brand, index) => box.write(brand, 16 + index * 4, "latin1"));
    return box;
  };
  assert.equal(sniffDocument(jpegWithOrientation(1)), "jpeg");
  assert.equal(sniffDocument(ftyp("heic", "mif1", "heic")), "heic");
  assert.equal(sniffDocument(ftyp("mif1", "mif1", "heic")), "heic");
  assert.equal(sniffDocument(ftyp("avif", "mif1", "avif")), null, "AVIF HEIC sayılmaz");
  assert.equal(sniffDocument(Buffer.from("%PDF-1.7\n")), "pdf");
  assert.equal(sniffDocument(Buffer.from("merhaba")), null);
});

test("iPhone JPEG: EXIF yönü piksellere uygulanır, düz fotoğraf olduğu gibi kalır", async () => {
  const rotated = jpegWithOrientation(6);
  assert.equal(jpegOrientation(rotated), 6);
  const [page] = (await prepareReceiptDocument(rotated)).pages;
  assert.equal(page.mimeType, "image/jpeg");
  assert.equal(jpegOrientation(page.bytes), 1);
  const image = await loadImage(page.bytes);
  assert.deepEqual([image.width, image.height], [20, 40]);

  const upright = jpegWithOrientation(1);
  const document = await prepareReceiptDocument(upright);
  assert.equal(document.kind, "jpeg");
  assert.equal(document.pages[0].bytes, upright, "düz fotoğraf yeniden sıkıştırılmaz");
});

test("PDF: sayfalar görsele çevrilir, gömülü e-Arşiv karekodu okunur, sayfa sayısı sınırlıdır", async () => {
  const text = "BT /F1 18 Tf 72 760 Td (E-ARSIV FATURA) Tj ET";
  const qr = await qrImage(qrInvoice);
  const invoice = await prepareReceiptDocument(buildPdf([`${text} q 120 0 0 120 420 680 cm /Im1 Do Q`], qr));
  assert.equal(invoice.kind, "pdf");
  assert.equal(invoice.pages.length, 1);
  assert.equal(invoice.pages[0].mimeType, "image/jpeg");
  const page = await loadImage(invoice.pages[0].bytes);
  assert.equal(Math.max(page.width, page.height), 2000);
  assert.equal(invoice.qrPayloads.length, 1);
  assert.equal(invoice.pagesNeedingAi, 0);
  assert.equal(parseEArchiveQr(invoice.qrPayloads[0])?.receipt.receiptNo, "ABC2026000000001");

  const long = await prepareReceiptDocument(buildPdf(Array.from({ length: MAX_PDF_PAGES + 2 }, () => text), qr));
  assert.equal(long.pages.length, MAX_PDF_PAGES);
  assert.deepEqual(long.qrPayloads, []);
  assert.equal(long.pagesNeedingAi, 0, "kısa metinli karekodsuz sayfalar ayrı belge sayılmaz");
});

test("PDF: çok veri taşıyan yoğun e-Arşiv karekodu (modül başına bir piksel, kenar boşluksuz) okunur", async () => {
  // Sağlayıcıların eklediği uzun alanlar karekodu yüksek sürüme çıkarır; jsQR bu kodları çözemiyordu.
  const dense = JSON.stringify({ ...JSON.parse(qrInvoice), aciklama: "Sentetik açıklama ".repeat(40) });
  const qr = await qrImage(dense);
  assert.ok(qr.width > 100, `karekod yoğun olmalı (${qr.width} modül)`);
  const invoice = await prepareReceiptDocument(buildPdf(["q 90 0 0 90 460 720 cm /Im1 Do Q"], qr));
  assert.equal(parseEArchiveQr(invoice.qrPayloads[0] ?? "")?.receipt.receiptNo, "ABC2026000000001");
  assert.equal(invoice.pagesNeedingAi, 0);
});

test("PDF: faturanın devam sayfası ayrı belge sayılmaz; başka fatura numarası veya uzun metin içeren sayfa sayılır", async () => {
  const qr = await qrImage(qrInvoice);
  const first = "BT /F1 12 Tf 72 760 Td (Fatura No: ABC2026000000001) Tj ET q 120 0 0 120 420 680 cm /Im1 Do Q";
  // Kalem listesi: her satır ayrı (sayfa dışına taşan metin PDF'ten okunmaz).
  const items = `BT /F1 8 Tf 10 TL 20 800 Td ${Array.from({ length: 40 }, (_, line) => `(Kalem ${line + 1} adet 10,00 TL) Tj T*`).join(" ")} ET`;
  const secondPages = {
    "iade bölümü": ["BT /F1 12 Tf 72 760 Td (Iade Edenin Adi Soyadi: Imzasi:) Tj ET", 0],
    "aynı fatura no": [`BT /F1 8 Tf 300 810 Td (Fatura No: ABC2026000000001) Tj ET ${items}`, 0],
    "başka fatura no": ["BT /F1 12 Tf 72 760 Td (Fatura No: XYZ2026000000099) Tj ET", 1],
    "uzun metin": [items, 1],
  } as const;
  for (const [name, [second, expected]] of Object.entries(secondPages)) {
    const document = await prepareReceiptDocument(buildPdf([first, second], qr));
    assert.equal(document.qrPayloads.length, 1, name);
    assert.equal(document.pagesNeedingAi, expected, name);
  }
});

test("PDF metni: aynı yükseklikteki parçalar soldan sağa hücreli tek satır olur, sayfalar sırayla gelir", async () => {
  const cell = (x: number, y: number, text: string) => `BT /F1 8 Tf ${x} ${y} Td (${text}) Tj ET`;
  // Akış sırası bilerek karışık: satırlar yukarıdan aşağıya, hücreler soldan sağa sıralanmalı.
  const first = [cell(400, 700, "1.250,00"), cell(40, 700, "16 Temmuz 2026"), cell(160, 701, "ORNEK MAGAZA"), cell(40, 760, "Islem Tarihi")].join(" ");
  const lines = await extractPdfTextLines(buildPdf([first, cell(40, 780, "TOPLAM")]));
  assert.deepEqual(lines.map((line) => [line.page, line.text]), [
    [1, "Islem Tarihi"],
    [1, "16 Temmuz 2026 ORNEK MAGAZA 1.250,00"],
    [2, "TOPLAM"],
  ]);
  assert.deepEqual(lines[1].cells.map((c) => [Math.round(c.x), c.text]), [[40, "16 Temmuz 2026"], [160, "ORNEK MAGAZA"], [400, "1.250,00"]]);

  // Taranmış (yalnız görsel) PDF'te metin yoktur; PDF olmayan dosya reddedilir.
  assert.deepEqual(await extractPdfTextLines(buildPdf(["q 10 0 0 10 0 0 cm Q"])), []);
  await assert.rejects(extractPdfTextLines(Buffer.from("merhaba")), UnsupportedDocumentError);
});

test("desteklenmeyen veya bozuk dosya anlaşılır hatayla reddedilir", async () => {
  await assert.rejects(prepareReceiptDocument(Buffer.from("merhaba")), UnsupportedDocumentError);
  await assert.rejects(prepareReceiptDocument(Buffer.from("%PDF-1.7\nbozuk")), UnsupportedDocumentError);
  await assert.rejects(prepareReceiptDocument(Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01])), UnsupportedDocumentError);
});

test("e-Arşiv karekodu: virgülü eksik veya değerinde satır sonu olan sağlayıcı biçimleri okunur", () => {
  const missingCommas = qrInvoice.replace(/,"/g, '\n"').replace("kdvmatrah(20)", "kdvmatrahi(20.00)").replace("vergidahil", "vergilerdahil");
  const brokenValue = qrInvoice.replace('"malhizmettoplam":"100.00"', '"malhizmettoplam":"100.00\n "');
  for (const payload of [missingCommas, brokenValue]) {
    const parsed = parseEArchiveQr(payload);
    assert.equal(parsed?.receipt.grandTotal, 120, payload);
    assert.equal(parsed?.receipt.vatTotal, 20);
  }

  // Alanların arasında anahtarsız boş metin ve Türkçe binlik ayırıcılı tutarlar.
  const strayValue = qrInvoice.replace('"avkntckn":"11111111111",', '"avkntckn":"11111111111 ", ",  ",');
  assert.equal(parseEArchiveQr(strayValue)?.receipt.grandTotal, 120);
  const thousands = {
    ...JSON.parse(qrInvoice), malhizmettoplam: "2.000,00", "kdvmatrah(20)": "2.000,00", "hesaplanankdv(20)": "400,00",
    vergidahil: "2.400,00", odenecek: "2,400.00",
  };
  const parsedThousands = parseEArchiveQr(JSON.stringify(thousands));
  assert.deepEqual([parsedThousands?.receipt.subtotal, parsedThousands?.receipt.vatTotal, parsedThousands?.receipt.grandTotal], [2000, 400, 2400]);
  assert.equal(parseEArchiveQr(JSON.stringify({ ...thousands, odenecek: "2.40.00" })), null, "bozuk tutar kabul edilmez");

  // KDV hariç toplam matrahtan alınır; malhizmettoplam indirim öncesi tutardır.
  const discounted = JSON.parse(qrInvoice);
  Object.assign(discounted, { malhizmettoplam: "150.00" });
  assert.equal(parseEArchiveQr(JSON.stringify(discounted))?.receipt.subtotal, 100);
  assert.equal(parseEArchiveQr("{bozuk"), null);
});
