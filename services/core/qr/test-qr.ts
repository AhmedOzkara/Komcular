import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import encodeWebP, { init as initializeWebPEncoder } from "@jsquash/webp/encode.js";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import QRCode from "qrcode";
import { simd } from "wasm-feature-detect";
import { analyzeReceiptWithCore } from "../index.ts";
import { evaluateReceipt } from "../taxEngine.ts";
import type { CoreAnalyzeInput, ExtractedReceipt } from "../types.ts";

// GİB Karekod Standardı Kılavuzu §2.2 biçiminde, sentetik kimlik bilgileriyle.
const invoice = {
  vkntckn: "1111111111",
  avkntckn: "2222222222",
  senaryo: "EARSIVFATURA",
  tip: "SATIS",
  tarih: "2026-12-03",
  no: "QRX2026000000001",
  ETTN: "04e26a62-7c00-45d0-968c-6f7c60834525",
  parabirimi: "TRY",
  malhizmettoplam: "200.01",
  "kdvmatrah(20.00)": "100.01",
  "hesaplanankdv (20)": "20.01",
  "kdvmatrah(10)": 100,
  "hesaplanankdv(10.00)": 9.99,
  vergidahil: "230,01",
  odenecek: "230.01",
  entegratorbilgisi: { surum: 1 },
};

const input: CoreAnalyzeInput = {
  imageBase64: "",
  mimeType: "image/png",
  imageHash: "qr-fixture",
  company: {
    id: "test", name: "Örnek İşletme", vkn: "2222222222", naceCode: "62.01",
    naceDescription: "Bilgisayar programlama", ledgerType: "bilanco", companyCardLast4: [], vehicles: [],
  },
  existingFingerprints: [],
};

const okc: ExtractedReceipt = {
  documentType: "okc_fisi", hasNonFiscalNotice: false, merchantName: "Örnek Market", merchantVkn: "1234567890",
  receiptNo: "0042", receiptDate: "2026-12-03", plateDetected: null, paymentMethod: "cash", cardLast4: null,
  readabilityScore: 100, lineItems: [{ description: "Dosya", quantity: 1, grossAmount: 120, vatRate: 20,
    category: "office_supply", isAlcoholOrPersonal: false }], subtotal: 100, vatTotal: 20, grandTotal: 120,
  naceFit: "fit", shortTurkishExplanation: "Ofis gideri.",
};

function stubMuse(context: TestContext) {
  const env = { MUSE_GLIMMER_API_KEY: "qr-local-test", MUSE_GLIMMER_API_URL: "", MUSE_GLIMMER_MODEL: "" };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  return context.mock.method(globalThis, "fetch", async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(okc) } }] }));
}

async function qrImage(payload: string) {
  return QRCode.toBuffer(payload, { scale: 6 });
}

function analyzeImage(bytes: Uint8Array, mimeType = input.mimeType, overrides: Partial<CoreAnalyzeInput> = {}) {
  return analyzeReceiptWithCore({ ...input, imageBase64: Buffer.from(bytes).toString("base64"), mimeType, ...overrides });
}

test("e-Arşiv QR: Muse çağrısı olmadan basılı KDV grupları ve inceleme", async (context) => {
  const fetch = stubMuse(context);
  const result = await analyzeImage(await qrImage(JSON.stringify(invoice)));

  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(result.documentType, "e_arsiv");
  assert.equal(result.readabilityScore, 100);
  assert.equal(result.receiptNo, invoice.no);
  assert.deepEqual([result.subtotal, result.vatTotal, result.grandTotal], [200.01, 30, 230.01]);
  assert.deepEqual(result.lineItems.map(({ vatRate, netAmount, vatAmount }) => [vatRate, netAmount, vatAmount]),
    [[10, 100, 9.99], [20, 100.01, 20.01]]);
  assert.ok(result.lineItems.every((line) => line.category === "other"));
  assert.equal(result.status, "needs_review");
  assert.equal(result.paymentMethod, "unknown");
  assert.ok(result.flags.some(({ code }) => code === "NACE_MISMATCH"));
  assert.ok(result.flags.some(({ code }) => code === "UNKNOWN_PAYMENT_METHOD"));
  assert.deepEqual(result.journalEntries, []);
});

test("QR ayrıştırıcı: alıcı, ETTN ve sayı biçimleri faturadan okunur", async () => {
  const { parseEArchiveQr } = await import("./parseEArchiveQr.ts");
  const parsed = parseEArchiveQr(JSON.stringify(invoice));
  assert.ok(parsed);
  assert.equal(parsed.buyerTaxId, invoice.avkntckn);
  assert.equal(parsed.ettn, invoice.ETTN);
  assert.equal(parsed.receipt.merchantVkn, invoice.vkntckn);
  assert.equal(parsed.receipt.receiptDate, invoice.tarih);
});

test("e-Arşiv QR: nakit ayrıca doğrulandığında TDHP borç ve alacak dengelenir", async () => {
  const { parseEArchiveQr } = await import("./parseEArchiveQr.ts");
  const parsed = parseEArchiveQr(JSON.stringify(invoice));
  assert.ok(parsed);
  const result = evaluateReceipt(input, { ...parsed.receipt, paymentMethod: "cash" }, undefined, parsed);

  assert.deepEqual(result.journalEntries.map(({ accountCode, debit, credit }) => [accountCode, debit, credit]), [
    ["770.99", 200.01, 0], ["191.10", 9.99, 0], ["191.20", 20.01, 0], ["100", 0, 230.01],
  ]);
  assert.equal(result.journalEntries.reduce((balance, row) => balance + Math.round(row.debit * 100) - Math.round(row.credit * 100), 0), 0);
});

test("e-Arşiv QR: farklı veya genel alıcı numarası muhasebe taslağına girmez", async (context) => {
  const fetch = stubMuse(context);
  for (const avkntckn of ["3333333333", "11111111111"]) {
    const result = await analyzeImage(await qrImage(JSON.stringify({ ...invoice, avkntckn })), "image/png", {
      company: { ...input.company, ledgerType: "isletme" },
    });
    assert.equal(result.status, "needs_review");
    assert.ok(result.flags.some(({ code }) => code === "INVOICE_BUYER_UNVERIFIED"));
    assert.equal(result.deductibleExpense, 0);
    assert.equal(result.deductibleVat, 0);
    assert.deepEqual(result.defterBeyanEntries, []);
    assert.ok(!JSON.stringify(result).includes(avkntckn));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("e-Arşiv QR: iade ve tevkifat satırları incelemeye gider, gider taslağı oluşmaz", async (context) => {
  const fetch = stubMuse(context);
  for (const tip of ["IADE", "TEVKIFAT"]) {
    const result = await analyzeImage(await qrImage(JSON.stringify({ ...invoice, tip })), "image/png", {
      company: { ...input.company, ledgerType: "isletme" },
    });
    assert.equal(result.status, "needs_review");
    assert.ok(result.flags.some(({ code }) => code === "INVOICE_TYPE_REQUIRES_REVIEW"));
    assert.equal(result.lineItems[1]?.vatAmount, 20.01);
    assert.equal(result.deductibleExpense, 0);
    assert.deepEqual(result.defterBeyanEntries, []);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("e-Arşiv QR: tutar farkı basılı KDV gruplarını değiştirmeden incelemeye gider", async (context) => {
  const fetch = stubMuse(context);
  const result = await analyzeImage(await qrImage(JSON.stringify({ ...invoice, odenecek: "230.00" })));

  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(result.grandTotal, 230);
  assert.equal(result.vatTotal, 30);
  assert.deepEqual(result.lineItems.map(({ netAmount, vatAmount }) => [netAmount, vatAmount]), [[100, 9.99], [100.01, 20.01]]);
  assert.ok(result.flags.some(({ code }) => code === "MATH_MISMATCH"));
});

test("e-Arşiv QR: yüzde sıfır grupta pozitif KDV muhasebe taslağına girmez", async (context) => {
  const fetch = stubMuse(context);
  const payload = {
    ...invoice, malhizmettoplam: "100.00", vergidahil: "110.00", odenecek: "110.00",
    "kdvmatrah(20.00)": 0, "hesaplanankdv (20)": 0, "kdvmatrah(10)": 0, "hesaplanankdv(10.00)": 0,
    "kdvmatrah(0)": "100.00", "hesaplanankdv(0)": "10.00",
  };
  const result = await analyzeImage(await qrImage(JSON.stringify(payload)), "image/png", {
    company: { ...input.company, ledgerType: "isletme" },
  });

  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(result.status, "needs_review");
  assert.ok(result.flags.some(({ code }) => code === "MATH_MISMATCH"));
  assert.ok(result.lineItems.some(({ vatRate, vatAmount }) => vatRate === 0 && vatAmount === 10));
  assert.deepEqual([result.deductibleExpense, result.deductibleVat, result.kkegTotal], [0, 0, 0]);
  assert.deepEqual(result.defterBeyanEntries, []);
  assert.deepEqual(result.journalEntries, []);
});

test("e-Arşiv QR: fatura parmak izi tekrar yüklemeyi engeller", async (context) => {
  const fetch = stubMuse(context);
  const result = await analyzeImage(await qrImage(JSON.stringify(invoice)), "image/png", {
    existingFingerprints: [{ receiptId: "existing", imageHash: "different", merchantVkn: invoice.vkntckn,
      receiptDate: invoice.tarih, receiptNo: invoice.no, grandTotal: 230.01 }],
  });

  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(result.status, "invalid");
  assert.equal(result.flags[0]?.code, "DUPLICATE_RECEIPT");
});

test("JPEG ve WebP karekodları aynı e-Arşiv verilerini sağlar", async (context) => {
  const pixels = PNG.sync.read(await qrImage(JSON.stringify(invoice)));
  const encoder = await simd() ? "webp_enc_simd" : "webp_enc";
  const wasm = new URL(import.meta.resolve(`@jsquash/webp/codec/enc/${encoder}.wasm`));
  await initializeWebPEncoder({ wasmBinary: Uint8Array.from(await readFile(wasm)).buffer });
  const webp = await encodeWebP({ ...pixels, data: new Uint8ClampedArray(pixels.data), colorSpace: "srgb" });
  const photos: Array<[string, Uint8Array]> = [
    [" IMAGE/JPG ", jpeg.encode(pixels, 75).data], ["image/webp", new Uint8Array(webp)],
  ];
  const fetch = stubMuse(context);

  for (const [mimeType, bytes] of photos) {
    const result = await analyzeImage(bytes, mimeType);
    assert.equal(result.documentType, "e_arsiv", mimeType);
    assert.equal(result.grandTotal, 230.01, mimeType);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("karekodsuz ÖKC görseli tek Muse çağrısıyla okunur", async (context) => {
  const fetch = stubMuse(context);
  const whitePng = PNG.sync.write({ width: 32, height: 32, data: Buffer.alloc(32 * 32 * 4, 255) } as PNG);
  const result = await analyzeImage(whitePng);

  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(result.documentType, "okc_fisi");
  assert.equal(result.grandTotal, 120);
});

test("ilgisiz ve bozuk karekodlar Muse akışına düşer", async (context) => {
  const fetch = stubMuse(context);
  const payloads = ["https://example.invalid", "{geçersiz JSON", JSON.stringify({ ...invoice, senaryo: "TEMELFATURA" }),
    JSON.stringify({ ...invoice, tarih: "2026-02-30" }), JSON.stringify({ ...invoice, parabirimi: "USD" })];
  for (const payload of payloads) {
    assert.equal((await analyzeImage(await qrImage(payload))).documentType, "okc_fisi");
  }
  assert.equal((await analyzeImage(Buffer.from("bozuk görsel"))).documentType, "okc_fisi");
  assert.equal(fetch.mock.callCount(), payloads.length + 1);
});

test("QR modülü yüklenemese de Core Muse ile analiz eder", async (context) => {
  const fetch = stubMuse(context);
  const moduleUrl = new URL("../index.ts?optional-qr-unavailable", import.meta.url);
  const hooks = registerHooks({
    resolve(specifier, resolutionContext, nextResolve) {
      if (specifier === "./qr/extractEArchiveQr.ts" && resolutionContext.parentURL === moduleUrl.href) {
        throw Object.assign(new Error("QR bağımlılığı kurulu değil."), { code: "ERR_MODULE_NOT_FOUND" });
      }
      return nextResolve(specifier, resolutionContext);
    },
  });
  context.after(() => hooks.deregister());

  const core = await import(moduleUrl.href) as typeof import("../index.ts");
  const qr = await qrImage(JSON.stringify(invoice));
  const result = await core.analyzeReceiptWithCore({ ...input, imageBase64: qr.toString("base64") });

  assert.equal(result.documentType, "okc_fisi");
  assert.equal(fetch.mock.callCount(), 1);
});

/** Büyük beyaz bir fotoğrafın köşesine basılmış karekod: aynı karede başka fişler de olabilir. */
async function photoWithQr(payload: string) {
  const qr = PNG.sync.read(await QRCode.toBuffer(payload, { scale: 3 }));
  const photo = new PNG({ width: 1000, height: 1000 });
  photo.data.fill(255);
  PNG.bitblt(qr, photo, 0, 0, qr.width, qr.height, 40, 40);
  return PNG.sync.write(photo);
}

test("aynı fotoğrafta karekodlu fatura ve karekodsuz fiş: ikisi de döner, fatura karekodla birleşir", async (context) => {
  const fetch = stubMuse(context);
  const fromPhoto: ExtractedReceipt = {
    ...okc, documentType: "e_arsiv", merchantName: "Örnek Yayınevi", merchantVkn: invoice.vkntckn, receiptNo: "QRX2O26OOOOOOOO1",
    receiptDate: invoice.tarih, grandTotal: 230, subtotal: 200, vatTotal: 30, paymentMethod: "cash",
    lineItems: [{ description: "Kitap", quantity: 1, grossAmount: 230, vatRate: 10, category: "other", isAlcoholOrPersonal: false }],
  };
  fetch.mock.mockImplementation(async () => Response.json({ choices: [{ message: { content: JSON.stringify({ receipts: [okc, fromPhoto] }) } }] }));
  const { analyzeReceiptsWithCore } = await import("../index.ts");
  const results = await analyzeReceiptsWithCore({ ...input, imageBase64: (await photoWithQr(JSON.stringify(invoice))).toString("base64") });

  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(results.map((result) => result.extractionMethod), ["ai", "qr+ai"]);
  const [market, qrInvoice] = results;
  assert.equal(market.receiptNo, "0042");
  assert.equal(market.grandTotal, 120);
  // Tutarlar ve numara karekoddan, ödeme ve satıcı adı fotoğraftan.
  assert.equal(qrInvoice.receiptNo, invoice.no);
  assert.deepEqual([qrInvoice.subtotal, qrInvoice.vatTotal, qrInvoice.grandTotal], [200.01, 30, 230.01]);
  assert.equal(qrInvoice.merchantName, "Örnek Yayınevi");
  assert.equal(qrInvoice.paymentMethod, "cash");
  assert.ok(!qrInvoice.flags.some(({ code }) => code === "UNKNOWN_PAYMENT_METHOD"));
});

test("karekodlu fotoğrafta yapay zekâ karekodlu faturayı bulamazsa fatura yine karekoddan eklenir", async (context) => {
  const fetch = stubMuse(context);
  fetch.mock.mockImplementation(async () => Response.json({ choices: [{ message: { content: JSON.stringify({ receipts: [okc] }) } }] }));
  const { analyzeReceiptsWithCore } = await import("../index.ts");
  const results = await analyzeReceiptsWithCore({ ...input, imageBase64: (await photoWithQr(JSON.stringify(invoice))).toString("base64") });

  assert.deepEqual(results.map((result) => [result.extractionMethod, result.receiptNo]), [["ai", "0042"], ["qr", invoice.no]]);
  assert.equal(results[1].aiUsage, null);
});

test("karekodlu fotoğrafta yapay zekâ hata verirse karekoddan okunan fatura kaybolmaz", async (context) => {
  const fetch = stubMuse(context);
  fetch.mock.mockImplementation(async () => new Response("geçersiz istek", { status: 400 }));
  const { analyzeReceiptsWithCore } = await import("../index.ts");
  const results = await analyzeReceiptsWithCore({ ...input, imageBase64: (await photoWithQr(JSON.stringify(invoice))).toString("base64") });

  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(results.map((result) => [result.extractionMethod, result.receiptNo, result.grandTotal]), [["qr", invoice.no, 230.01]]);
});
