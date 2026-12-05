import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateReceipt } from "../taxEngine.ts";
import type { CoreAnalyzeInput, ExtractedReceipt, ReceiptAnalysisResult } from "../types.ts";
import { CorrectionError, correctReceiptWithCore } from "./correctReceipt.ts";

const recent = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);

const input: CoreAnalyzeInput = {
  imageBase64: "",
  mimeType: "image/png",
  imageHash: "correction-hash",
  company: {
    id: "cmp_test",
    name: "Örnek Yazılım",
    vkn: "8360123456",
    naceCode: "62.01",
    naceDescription: "Bilgisayar programlama",
    ledgerType: "bilanco",
    companyCardLast4: ["4821"],
    vehicles: [{ plate: "34 TKN 01", vehicleType: "binek" }],
  },
  existingFingerprints: [],
};

const base: ExtractedReceipt = {
  documentType: "okc_fisi",
  hasNonFiscalNotice: false,
  merchantName: "Örnek Akaryakıt",
  merchantVkn: "6440012348",
  receiptNo: "0042",
  receiptDate: recent,
  plateDetected: null,
  paymentMethod: "company_card",
  cardLast4: "4821",
  readabilityScore: 92,
  lineItems: [{ description: "Motorin", quantity: 1, grossAmount: 1200, vatRate: 20, category: "fuel", isAlcoholOrPersonal: false }],
  subtotal: 1000,
  vatTotal: 200,
  grandTotal: 1200,
  naceFit: "fit",
  shortTurkishExplanation: "Akaryakıt alımı.",
};

function analyzed(extracted: Partial<ExtractedReceipt>, extra: Partial<ReceiptAnalysisResult> = {}): ReceiptAnalysisResult {
  return {
    id: "rcp_1001", source: "whatsapp", imageUrl: "/uploads/rcp_1001.jpg", createdAt: "2026-12-01T10:00:00.000Z",
    ...evaluateReceipt(input, { ...base, ...extracted }), extractionMethod: "ai", aiUsage: { promptTokens: 900, completionTokens: 300, latencyMs: 4000 },
    ...extra,
  };
}

test("plaka düzeltmesi: kayıtlı binek plakası %70/%30 ayrımını ve ön onayı getirir; kimlik ve kaynak korunur", () => {
  const previous = analyzed({ plateDetected: "34 TKN 07" });
  assert.equal(previous.status, "needs_review");
  assert.ok(previous.flags.some((flag) => flag.code === "UNREGISTERED_PLATE"));

  const { result, changes } = correctReceiptWithCore(input, previous, { plateDetected: "34 TKN 01" });
  assert.deepEqual(changes, [{ field: "plateDetected", from: "34 TKN 07", to: "34 TKN 01" }]);
  assert.equal(result.status, "pre_approved");
  assert.ok(result.flags.some((flag) => flag.code === "VEHICLE_70_30_SPLIT"));
  assert.equal(result.kkegTotal, 360); // 1.200 TL'nin %30'u: matrah 300 + KDV 60
  assert.ok(result.journalEntries.some((entry) => entry.accountCode.startsWith("689")));
  const debit = result.journalEntries.reduce((sum, entry) => sum + entry.debit, 0);
  const credit = result.journalEntries.reduce((sum, entry) => sum + entry.credit, 0);
  assert.equal(Math.round(debit * 100), Math.round(credit * 100));
  assert.deepEqual([result.id, result.source, result.imageUrl, result.createdAt, result.extractionMethod],
    [previous.id, previous.source, previous.imageUrl, previous.createdAt, "ai"]);
  assert.deepEqual(result.aiUsage, previous.aiUsage);
  assert.match(result.aiExplanation, /^Akaryakıt alımı\. Belge mali müşavirinizin ön onay havuzuna alındı\.$/);
});

test("satır düzeltmesi: alkol satırı KKEG'ye ayrılır, toplamlar satırlardan kodla hesaplanır, net tutar da kabul edilir", () => {
  const previous = analyzed({
    merchantName: "Örnek Restoran", plateDetected: null,
    lineItems: [{ description: "Yemek", quantity: 1, grossAmount: 1100, vatRate: 10, category: "food", isAlcoholOrPersonal: false }],
    subtotal: 1000, vatTotal: 100, grandTotal: 1100,
  });
  assert.equal(previous.kkegTotal, 0);

  const { result, changes } = correctReceiptWithCore(input, previous, {
    lineItems: [
      { description: "Yemek", quantity: 1, grossAmount: 880, vatRate: 10, category: "food" },
      { description: "Bira", quantity: 2, netAmount: 200, vatRate: 20, category: "alcohol" },
    ],
  });
  assert.equal(changes[0].field, "lineItems");
  assert.equal(result.grandTotal, 1120); // 880 + (200 + %20 KDV)
  assert.equal(result.vatTotal, 120); // 80 + 40
  assert.equal(result.subtotal, 1000);
  assert.equal(result.kkegTotal, 240);
  assert.equal(result.lineItems[1].isKkeg, true);
  assert.equal(result.status, "pre_approved");
});

test("tarih ve toplamı okunamayan fiş müşavirin girdiği değerlerle geçerli olur; 12.000 TL sınırı yine kodla uygulanır", () => {
  const unreadable = analyzed({ receiptDate: null, readabilityScore: 30 });
  assert.equal(unreadable.status, "invalid");

  const fixed = correctReceiptWithCore(input, unreadable, { receiptDate: recent });
  assert.notEqual(fixed.result.status, "invalid");
  assert.equal(fixed.result.receiptDate, recent);

  const overLimit = correctReceiptWithCore(input, fixed.result, {
    lineItems: [{ description: "Motorin", quantity: 1, grossAmount: 12_500, vatRate: 20, category: "fuel" }],
  });
  assert.equal(overLimit.result.status, "invalid");
  assert.equal(overLimit.result.flags[0].code, "VUK_2026_LIMIT_EXCEEDED");

  // Belge aslında fatura ise sınır uygulanmaz.
  const invoice = correctReceiptWithCore(input, overLimit.result, { documentType: "fatura" });
  assert.notEqual(invoice.result.status, "invalid");
});

test("fiş no düzeltmesi başka bir kayıtla çakışırsa mükerrer yakalanır; fişin kendisi mükerrer sayılmaz", () => {
  const previous = analyzed({});
  const withSelf = { ...input, existingFingerprints: [] };
  assert.notEqual(correctReceiptWithCore(withSelf, previous, { merchantName: "Örnek Akaryakıt A.Ş." }).result.status, "invalid");

  const other = { receiptId: "rcp_999", imageHash: "other", merchantVkn: "6440012348", receiptDate: recent, receiptNo: "0099", grandTotal: 1200 };
  const { result } = correctReceiptWithCore({ ...input, existingFingerprints: [other] }, previous, { receiptNo: "0099" });
  assert.equal(result.status, "invalid");
  assert.equal(result.flags[0].code, "DUPLICATE_RECEIPT");
});

test("geçersiz düzeltmeler anlaşılır hata verir; karekod / XML alanları düzeltilemez ama plaka düzeltilebilir", () => {
  const previous = analyzed({});
  assert.throws(() => correctReceiptWithCore(input, previous, { merchantName: previous.merchantName }), CorrectionError);
  assert.throws(() => correctReceiptWithCore(input, previous, {
    lineItems: [{ description: "x", grossAmount: 10, vatRate: 7, category: "fuel" }],
  }), /KDV oranı/);
  assert.throws(() => correctReceiptWithCore(input, previous, {
    lineItems: [{ description: "x", grossAmount: 10.005, vatRate: 20, category: "fuel" }],
  }), /iki ondalıklı/);

  const xml = analyzed({ documentType: "fatura" }, { extractionMethod: "xml" });
  assert.throws(() => correctReceiptWithCore(input, xml, { receiptDate: "2026-01-01" }), /GİB/);
  const { result } = correctReceiptWithCore(input, xml, { plateDetected: "34 TKN 01" });
  assert.equal(result.status, "pre_approved");
  assert.ok(result.flags.some((flag) => flag.code === "VEHICLE_70_30_SPLIT"));
  assert.equal(result.grandTotal, xml.grandTotal);
});
