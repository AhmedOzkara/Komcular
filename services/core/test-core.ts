import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { CoreAnalyzeInput, ReceiptAnalysisResult } from "./index.ts";
import { extractReceiptWithMuseGlimmer, normalizeReceiptDate, type MuseUsage } from "./museGlimmerClient.ts";
import { isValidTckn, isValidVkn, vknFromMersis } from "./taxId.ts";

const input: CoreAnalyzeInput = {
  imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+/sAAAAASUVORK5CYII=",
  mimeType: "image/png",
  imageHash: "normal-fixture-hash",
  company: {
    id: "cmp_test",
    name: "Örnek Yazılım",
    vkn: "8360123456",
    naceCode: "62.01",
    naceDescription: "Bilgisayar programlama",
    ledgerType: "bilanco",
    companyCardLast4: ["4821"],
    vehicles: [
      { plate: "34 TKN 01", vehicleType: "binek" },
      { plate: "34 LOJ 99", vehicleType: "ticari" },
    ],
  },
  existingFingerprints: [],
};

const normal = {
  documentType: "okc_fisi",
  hasNonFiscalNotice: false,
  merchantName: "Örnek Satıcı",
  merchantVkn: "6440012348",
  receiptNo: "0042",
  // Tarih kontrolü bir yıldan eski belgeleri incelemeye gönderdiği için fikstür bugüne göre hesaplanır.
  receiptDate: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10),
  plateDetected: null as string | null,
  paymentMethod: "cash",
  cardLast4: null as string | null,
  readabilityScore: 94,
  subtotal: 100 as number | null,
  vatTotal: 20,
  grandTotal: 120,
  lineItems: [line("Dosya", 120, 20, "office_supply")],
  naceFit: "fit",
  shortTurkishExplanation: "Harcama şirket faaliyetiyle uyumlu.",
};

function line(description: string, grossAmount: number, vatRate: number, category: string, isAlcoholOrPersonal = false) {
  return { description, quantity: 1, grossAmount, vatRate, category, isAlcoholOrPersonal };
}

function stubMuse(context: TestContext, receipt: unknown, retry = false) {
  const testEnv = { MUSE_GLIMMER_API_KEY: "local-test-token", MUSE_GLIMMER_API_URL: "", MUSE_GLIMMER_MODEL: "" };
  for (const [name, value] of Object.entries(testEnv)) {
    const previous = process.env[name];
    process.env[name] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  let calls = 0;
  const requests = context.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, _options?: RequestInit) => {
    const call = calls++;
    if (typeof receipt === "function") return receipt(call);
    if (receipt instanceof Response) return receipt;
    const content = retry && call === 0 ? "{invalid JSON" : `\`\`\`json\n${JSON.stringify(receipt)}\n\`\`\``;
    return Response.json({ choices: [{ message: { content } }] });
  });
  return requests;
}

async function analyze(receiptInput: CoreAnalyzeInput = input) {
  const { analyzeReceiptWithCore } = await import("./index.ts");
  return analyzeReceiptWithCore(receiptInput);
}

function assertJournal(result: ReceiptAnalysisResult, expected: Array<[string, number, number]>) {
  assert.deepEqual(result.journalEntries.map(({ accountCode, debit, credit }) => [accountCode, debit, credit]), expected);
  const cents = (amount: number) => Math.round(amount * 100);
  assert.equal(result.journalEntries.reduce((balance, row) => balance + cents(row.debit) - cents(row.credit), 0), 0);
}

test("normal fiş: satır okuma, JSON yeniden denemesi, nakit ve ön onay", async (context) => {
  const requests = stubMuse(context, { ...normal, subtotal: null }, true);
  const result = await analyze();
  assert.equal(requests.mock.callCount(), 2);
  const [url, options] = requests.mock.calls[0].arguments;
  assert.ok(options);
  assert.equal(String(url), "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(new Headers(options.headers).get("Authorization"), "Bearer local-test-token");
  assert.ok(options.signal);
  assert.equal(requests.mock.calls[1].arguments[1]?.signal, options.signal, "yeniden deneme aynı zaman sınırını paylaşır");
  const payload = JSON.parse(String(options.body));
  assert.equal(payload.model, "meta/muse-glimmer-30b");
  assert.equal(payload.temperature, 0);
  assert.equal(payload.messages[1].content[1].image_url.url, `data:image/png;base64,${input.imageBase64}`);
  assert.equal(result.status, "pre_approved");
  assert.equal(result.hasNonFiscalNotice, false);
  assert.equal(result.merchantVkn, "6440012348");
  assert.equal(result.subtotal, 100);
  assert.equal(result.lineItems[0].vatAmount, 20);
  assertJournal(result, [["770.03", 100, 0], ["191.20", 20, 0], ["100", 0, 120]]);
});

test("binek: plaka eşleşmesi, matrah ve KDV %70/%30, ticari kart", async (context) => {
  const receipt = {
    ...normal, plateDetected: "34tkn01", paymentMethod: "unknown", cardLast4: "4821",
    subtotal: 2000, vatTotal: 400, grandTotal: 2400, lineItems: [line("Motorin", 2400, 20, "fuel")],
  };
  stubMuse(context, receipt);
  const result = await analyze();
  assert.equal(result.status, "pre_approved");
  assert.equal(result.paymentMethod, "company_card");
  assert.equal(result.lineItems[0].kkegRatio, 0.30);
  assert.equal(result.lineItems[0].isKkeg, false);
  assert.deepEqual([result.deductibleExpense, result.deductibleVat, result.kkegTotal], [1400, 280, 720]);
  assertJournal(result, [["770.01", 1400, 0], ["191.20", 280, 0], ["689.01", 720, 0], ["309.01", 0, 2400]]);

  Object.assign(receipt, {
    subtotal: 300, vatTotal: 60, grandTotal: 360,
    lineItems: [line("Periyodik araç bakımı", 240, 20, "transport"), line("Dosya", 120, 20, "office_supply")],
  });
  const mixed = await analyze();
  assert.deepEqual(mixed.lineItems.map(({ kkegRatio }) => kkegRatio), [0.30, 0]);
  assert.deepEqual([mixed.deductibleExpense, mixed.deductibleVat, mixed.kkegTotal], [240, 48, 72]);
});

test("ticari: %100 gider/KDV, banka ve kayıtsız plaka incelemesi", async (context) => {
  stubMuse(context, {
    ...normal, plateDetected: "34 LOJ 99", paymentMethod: "bank_transfer",
    subtotal: 1000, vatTotal: 200, grandTotal: 1200, lineItems: [line("Motorin", 1200, 20, "fuel")],
  });
  const result = await analyze();
  assert.equal(result.status, "pre_approved");
  assert.deepEqual([result.deductibleExpense, result.deductibleVat, result.kkegTotal], [1000, 200, 0]);
  assertJournal(result, [["770.01", 1000, 0], ["191.20", 200, 0], ["102", 0, 1200]]);
  const unregistered = await analyze({ ...input, company: { ...input.company, vehicles: [] } });
  assert.equal(unregistered.status, "needs_review");
  assert.ok(unregistered.flags.some((flag) => flag.code === "UNREGISTERED_PLATE"));
  assert.deepEqual(unregistered.journalEntries, []);
});

test("alkollü restoran: satır bazlı KKEG, şahsi kart ve Defter-Beyan", async (context) => {
  const receipt = {
    ...normal, paymentMethod: "unknown", cardLast4: "1234", subtotal: 150, vatTotal: 20, grandTotal: 170,
    lineItems: [line("Yemek", 110, 10, "food"), line("Bira", 60, 20, "alcohol", true)],
  };
  stubMuse(context, receipt);
  const result = await analyze();
  assert.equal(result.status, "pre_approved");
  assert.equal(result.paymentMethod, "personal_card");
  assert.deepEqual(result.lineItems.map(({ isKkeg, kkegRatio, vatAmount }) => [isKkeg, kkegRatio, vatAmount]), [
    [false, 0, 10], [true, 1, 10],
  ]);
  assert.ok(result.flags.some((flag) => flag.code === "LINE_ITEM_KKEG_SPLIT"));
  assertJournal(result, [["770.02", 100, 0], ["191.10", 10, 0], ["689.02", 60, 0], ["331", 0, 170]]);
  const isletme = await analyze({ ...input, company: { ...input.company, ledgerType: "isletme" } });
  assert.deepEqual(isletme.journalEntries, []);
  assert.deepEqual(isletme.defterBeyanEntries, [
    { description: "Yemek", category: "food", deductibleExpense: 100, deductibleVat: 10, kkegTotal: 0 },
    { description: "Bira", category: "alcohol", deductibleExpense: 0, deductibleVat: 0, kkegTotal: 60 },
  ]);

  Object.assign(receipt, {
    subtotal: 150.83, vatTotal: 30.17, grandTotal: 181,
    lineItems: [line("Yemek", 60, 20, "food"), line("Bira", 120, 20, "alcohol", true)],
  });
  const ambiguous = await analyze();
  assert.equal(ambiguous.status, "needs_review");
  assert.deepEqual(ambiguous.lineItems.map(({ grossAmount }) => grossAmount), [60, 120]);
  assert.deepEqual(ambiguous.journalEntries, []);
});

test("VUK: 12.000 TL sınırı, fatura istisnası, demirbaş ve tutar doğrulaması", async (context) => {
  const overLimit = {
    ...normal, subtotal: 10000.01, vatTotal: 2000, grandTotal: 12000.01,
    lineItems: [line("Malzeme", 12000.01, 20, "office_supply")],
  };
  const receipt = { ...overLimit };
  stubMuse(context, receipt);
  const invalid = await analyze();
  assert.equal(invalid.status, "invalid");
  assert.equal(invalid.flags[0].code, "VUK_2026_LIMIT_EXCEEDED");
  assert.match(invalid.whatsappAutoReply, /fatura/i);
  assert.deepEqual(invalid.journalEntries, []);

  Object.assign(receipt, { documentType: "e_arsiv" });
  assert.equal((await analyze()).status, "pre_approved");
  Object.assign(receipt, {
    documentType: "okc_fisi", subtotal: 10000, grandTotal: 12000,
    lineItems: [line("Malzeme", 12000, 20, "office_supply")],
  });
  assert.equal((await analyze()).status, "pre_approved");
  receipt.lineItems = [line("Bilgisayar", 12000, 20, "electronics")];
  assert.equal((await analyze()).flags[0].code, "INVOICE_RECOMMENDED_FOR_ASSET");
  receipt.lineItems = [line("Malzeme", 11999, 20, "office_supply")];
  const tolerated = await analyze();
  assert.equal(tolerated.status, "pre_approved");
  assertJournal(tolerated, [["770.03", 10000, 0], ["191.20", 2000, 0], ["100", 0, 12000]]);
  receipt.lineItems = [line("Malzeme", 11998.99, 20, "office_supply")];
  const mismatch = await analyze();
  assert.equal(mismatch.status, "needs_review");
  assert.equal(mismatch.flags[0].code, "MATH_MISMATCH");
  assert.deepEqual(mismatch.journalEntries, []);
});

test("KDV farkı: oran gruplarıyla açıklanamayan fark veya belirsiz KKEG dağılımı incelemeye gider", async (context) => {
  const receipt = {
    ...normal, subtotal: 199.99, vatTotal: 30.01, grandTotal: 230,
    lineItems: [line("Yemek", 110, 10, "food"), line("Bira", 120, 20, "alcohol", true)],
  };
  stubMuse(context, receipt);

  const unexplained = await analyze();
  assert.equal(unexplained.status, "needs_review");
  assert.ok(unexplained.flags.some(({ code }) => code === "MATH_MISMATCH"));
  assert.deepEqual(unexplained.journalEntries, []);

  Object.assign(receipt, {
    subtotal: 0.05, vatTotal: 0.01, grandTotal: 0.06,
    lineItems: [line("Yemek", 0.03, 20, "food"), line("Bira", 0.03, 20, "alcohol", true)],
  });
  const ambiguous = await analyze();
  assert.equal(ambiguous.status, "needs_review");
  assert.ok(ambiguous.flags.some(({ code }) => code === "MATH_MISMATCH"));
  assert.deepEqual(ambiguous.journalEntries, []);
});

test("KDV yuvarlaması: doğrulanan bir kuruş fark ilgili oran grubunda kalır", async (context) => {
  stubMuse(context, {
    ...normal, subtotal: 100.05, vatTotal: 10.01, grandTotal: 110.06,
    lineItems: [line("Yemek", 110, 10, "food"),
      line("Dosya", 0.03, 20, "office_supply"), line("Kalem", 0.03, 20, "office_supply")],
  });
  const result = await analyze();
  assert.equal(result.status, "pre_approved");
  assert.ok(result.flags.some(({ code }) => code === "ROUNDING_ADJUSTMENT"));
  assert.deepEqual(result.lineItems.map(({ vatAmount }) => vatAmount), [10, 0.01, 0]);
  assertJournal(result, [
    ["770.02", 100, 0], ["770.03", 0.05, 0], ["191.10", 10, 0], ["191.20", 0.01, 0], ["100", 0, 110.06],
  ]);
});

test("mükerrer: görüntü özeti veya VKN, tarih, fiş no ve toplam eşleşmesi", async (context) => {
  const requests = stubMuse(context, normal);
  const fingerprint = { receiptId: "rcp_existing", imageHash: "old-hash", merchantVkn: "6440012348",
    receiptDate: normal.receiptDate, receiptNo: "0042", grandTotal: 120 };
  const byHash = await analyze({ ...input, existingFingerprints: [{ ...fingerprint, imageHash: input.imageHash, receiptNo: "0050" }] });
  assert.equal(requests.mock.callCount(), 0);
  const byFields = await analyze({ ...input, existingFingerprints: [fingerprint] });
  for (const result of [byHash, byFields]) {
    assert.equal(result.status, "invalid");
    assert.equal(result.flags[0].code, "DUPLICATE_RECEIPT");
    assert.deepEqual(result.journalEntries, []);
  }
  assert.equal(requests.mock.callCount(), 1);
});

test("mali değeri olmayan belge: hata, WhatsApp düzeltmesi ve boş muhasebe taslağı", async (context) => {
  const receipt = { ...normal, hasNonFiscalNotice: true, receiptDate: null };
  stubMuse(context, receipt);

  const result = await analyze();
  assert.equal(result.hasNonFiscalNotice, true);
  assert.equal(result.status, "invalid");
  assert.deepEqual(result.flags.map(({ code, severity }) => [code, severity]), [["NON_FISCAL_DOCUMENT", "error"]]);
  assert.match(result.whatsappAutoReply, /mali değeri yoktur/i);
  assert.match(result.whatsappAutoReply, /fatura/i);
  assert.deepEqual(result.journalEntries, []);
  assert.deepEqual([result.deductibleExpense, result.deductibleVat, result.kkegTotal], [0, 0, 0]);

  const operatingLedger = await analyze({ ...input, company: { ...input.company, ledgerType: "isletme" } });
  assert.deepEqual(operatingLedger.defterBeyanEntries, []);
});

test("Bilanço: gider satırları kategoriye göre TDHP alt hesaplarında toplanır", async (context) => {
  stubMuse(context, {
    ...normal, documentType: "fatura", subtotal: 700, vatTotal: 140, grandTotal: 840,
    lineItems: [
      line("Çeşitli malzeme", 120, 20, "other"), line("Elektronik ekipman", 120, 20, "electronics"),
      line("Bilet", 120, 20, "transport"), line("Dosya", 120, 20, "office_supply"),
      line("Yemek", 120, 20, "food"), line("Yakıt", 120, 20, "fuel"), line("Kalem", 120, 20, "office_supply"),
    ],
  });
  const result = await analyze();
  assert.equal(result.status, "pre_approved");
  assertJournal(result, [
    ["770.01", 100, 0], ["770.02", 100, 0], ["770.03", 200, 0], ["770.04", 100, 0],
    ["770.05", 100, 0], ["770.99", 100, 0], ["191.20", 140, 0], ["100", 0, 840],
  ]);
  assert.deepEqual(result.journalEntries.slice(0, 6).map(({ accountName }) => accountName), [
    "Akaryakıt", "Yemek ve Temsil", "Kırtasiye ve Ofis", "Ulaşım", "Demirbaş ve Ekipman", "Diğer Giderler",
  ]);
});

test("şahıs işletmesi: 11 haneli satıcı TCKN'si mükerrer kontrolde kullanılır", async (context) => {
  const receipt = { ...normal, merchantVkn: "12345678950" };
  stubMuse(context, receipt);
  assert.equal((await analyze()).merchantVkn, "12345678950");
  const duplicate = await analyze({ ...input, existingFingerprints: [{
    receiptId: "rcp_existing", imageHash: "old-hash", merchantVkn: receipt.merchantVkn,
    receiptNo: receipt.receiptNo, receiptDate: receipt.receiptDate, grandTotal: receipt.grandTotal,
  }] });
  assert.equal(duplicate.flags[0].code, "DUPLICATE_RECEIPT");

  receipt.merchantVkn = "123456789012";
  assert.equal((await analyze()).merchantVkn, "");
});

test("VKN/TCKN sağlaması: yanlış okunan numara incelemeye gider, MERSİS'ten doğrulanan VKN kullanılır", async (context) => {
  assert.ok(isValidVkn("6440012348"));
  assert.ok(!isValidVkn("6440012345"));
  assert.ok(isValidTckn("12345678950"));
  assert.ok(!isValidTckn("02121234567"), "fişteki telefon numarası TCKN sayılmaz");
  assert.equal(vknFromMersis("0644001234800001"), "6440012348");
  assert.equal(vknFromMersis("644001234800001"), "6440012348", "baştaki sıfırı basılmamış MERSİS");
  assert.equal(vknFromMersis("0644001234500001"), null);

  const receipt = { ...normal, merchantVkn: "6440012345" as string | null, merchantMersisNo: null as string | null };
  stubMuse(context, receipt);
  const misread = await analyze();
  assert.equal(misread.status, "needs_review");
  assert.equal(misread.merchantVkn, "6440012345");
  assert.ok(misread.flags.some(({ code, severity }) => code === "INVALID_TAX_ID" && severity === "warning"));

  receipt.merchantMersisNo = "0644-0012-3480-0001";
  const recovered = await analyze();
  assert.equal(recovered.status, "pre_approved");
  assert.equal(recovered.merchantVkn, "6440012348");
  assert.ok(recovered.flags.some(({ code, severity }) => code === "TAX_ID_FROM_MERSIS" && severity === "info"));

  Object.assign(receipt, { merchantVkn: null, merchantMersisNo: null });
  const missing = await analyze();
  assert.equal(missing.status, "needs_review");
  assert.ok(missing.flags.some(({ code }) => code === "MISSING_TAX_ID"));
});

test("tarih: basılı gün/ay/yıl kodla çevrilir; ileri veya bir yıldan eski tarih incelemeye gider", async (context) => {
  assert.equal(normalizeReceiptDate("01/10/2026"), "2026-10-01");
  assert.equal(normalizeReceiptDate("1.10.2026 19:11"), "2026-10-01");
  assert.equal(normalizeReceiptDate("03-10-26"), "2026-10-03");
  assert.equal(normalizeReceiptDate("2026-10-03"), "2026-10-03");
  assert.equal(normalizeReceiptDate("31/02/2026"), null);
  assert.equal(normalizeReceiptDate("26..2026"), null);

  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000);
  const printed = (date: Date) =>
    `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/${date.getUTCFullYear()}`;
  const receipt = { ...normal, receiptDate: printed(day(-2)) };
  stubMuse(context, receipt);
  const recent = await analyze();
  assert.equal(recent.receiptDate, day(-2).toISOString().slice(0, 10));
  assert.equal(recent.status, "pre_approved");
  for (const offset of [5, -400]) {
    receipt.receiptDate = printed(day(offset));
    const result = await analyze();
    assert.equal(result.status, "needs_review");
    assert.ok(result.flags.some(({ code }) => code === "DATE_OUT_OF_RANGE"));
  }
});

test("indirim ve ürün iptali satırları ilgili ürünün tutarından düşülür", async (context) => {
  const receipt = {
    ...normal, subtotal: null as number | null, vatTotal: 25, grandTotal: 150,
    lineItems: [
      line("CLEAR MEN ŞAMP.", 249, 20, "personal", true), line("Poşet", 1, 20, "other"),
      line("%40 Makyaj, Yüz Bakım, Şampuan indirimi", -100, 20, "personal", true),
    ],
  };
  stubMuse(context, receipt);
  const personal = await analyze();
  assert.equal(personal.status, "pre_approved");
  assert.ok(personal.flags.some(({ code }) => code === "DISCOUNT_LINES_MERGED"));
  assert.deepEqual(personal.lineItems.map(({ description, grossAmount }) => [description, grossAmount]),
    [["CLEAR MEN ŞAMP.", 149], ["Poşet", 1]]);
  // Fişteki ürünlerin hepsi şahsi olduğu için poşet bedeli de KKEG'dir.
  assertJournal(personal, [["689.02", 150, 0], ["100", 0, 150]]);

  // Ara toplamdan sonra listelenen ürün indirimi, adı geçen ürüne düşülür; iptal edilen ürün satırı kalkar.
  Object.assign(receipt, {
    vatTotal: 0.66, grandTotal: 50,
    lineItems: [
      line("NESTLE BİTTER ÇİK.", 77, 1, "food"), line("ROKA DEMET", 19.95, 1, "food"), line("ÇUBUK KRAKER", 9.5, 1, "food"),
      line("ÜRÜN İPTAL ROKA DEMET", -19.95, 1, "food"), line("ALIŞVERİŞ POŞETİ", 1, 20, "other"),
      line("NESTLE BİTTER ÇİK. indirim", -37.5, 1, "food"),
    ],
  });
  const market = await analyze();
  assert.equal(market.status, "pre_approved");
  assert.deepEqual(market.lineItems.map(({ grossAmount }) => grossAmount), [39.5, 9.5, 1]);
  assert.equal(market.vatTotal, 0.66);

  // Aynı KDV oranında düşülecek ürün yoksa tutarlar doğrulanmaz.
  Object.assign(receipt, { vatTotal: 0.1, grandTotal: 5, lineItems: [line("Ekmek", 10, 1, "food"), line("İndirim", -5, 20, "other")] });
  const unmatched = await analyze();
  assert.equal(unmatched.status, "needs_review");
  assert.ok(unmatched.flags.some(({ code }) => code === "MATH_MISMATCH"));
});

test("başlığı bilgi fişi olan belge, model uyarıyı kaçırsa da mali değeri olmayan belge sayılır", async (context) => {
  const receipt = { ...normal, documentTitle: "Earşiv Bilgi Fişi" };
  stubMuse(context, receipt);
  const info = await analyze();
  assert.equal(info.status, "invalid");
  assert.equal(info.hasNonFiscalNotice, true);
  assert.equal(info.flags[0].code, "NON_FISCAL_DOCUMENT");

  receipt.documentTitle = "E-ARŞİV FATURA";
  assert.equal((await analyze()).status, "pre_approved");
});

test("e-Arşiv fatura numarası GİB biçimine ve belge yılına uymuyorsa incelemeye gider", async (context) => {
  const year = normal.receiptDate.slice(0, 4);
  const receipt = { ...normal, documentType: "e_arsiv", receiptNo: `ABC${year}000012345` };
  stubMuse(context, receipt);
  assert.equal((await analyze()).status, "pre_approved");

  // Seri harfi rakam okunup hane kaydığında yıl alanı bozulur; bir hane düştüğünde biçim tutmaz.
  for (const misread of ["1231202600012345", `ABC${year}00012345`]) {
    receipt.receiptNo = misread;
    const result = await analyze();
    assert.equal(result.status, "needs_review", misread);
    assert.ok(result.flags.some(({ code }) => code === "INVALID_RECEIPT_NO"), misread);
  }

  // Uzunluğu GİB numarasından belirgin farklı belge numaraları ve ÖKC fiş numaraları denetlenmez.
  for (const [documentType, receiptNo] of [["e_arsiv", "12345678901234567890"], ["okc_fisi", "0045"]]) {
    Object.assign(receipt, { documentType, receiptNo });
    assert.equal((await analyze()).status, "pre_approved", receiptNo);
  }
});

test("geçersiz KDV oranı (%1 → 21) belgedeki KDV toplamı tutarsa düzeltilir, tutmazsa incelemeye gider", async (context) => {
  // "%1" oranı 21 okunmuş; basılı TOPKDV 2,82 = %1 satırlar (2,65) + %20 poşet (0,17).
  const receipt = {
    ...normal, subtotal: null as number | null, vatTotal: 2.82, grandTotal: 269,
    lineItems: [line("KAKAOLU SÜT", 19, 21, "food"), line("DÖNER", 239, 21, "food"), line("ALIŞVERİŞ POŞETİ", 1, 20, "other"),
      line("GOFRET", 10, 21, "food")],
  };
  stubMuse(context, receipt);
  const repaired = await analyze();
  assert.equal(repaired.status, "pre_approved");
  assert.deepEqual(repaired.lineItems.map(({ vatRate }) => vatRate), [1, 1, 20, 1]);
  assert.equal(repaired.vatTotal, 2.82);
  assert.ok(repaired.flags.some(({ code }) => code === "VAT_RATE_CORRECTED"));

  receipt.vatTotal = 5;
  const unverified = await analyze();
  assert.equal(unverified.status, "needs_review");
  assert.ok(unverified.flags.some(({ code }) => code === "MATH_MISMATCH"));
  assert.ok(!unverified.flags.some(({ code }) => code === "VAT_RATE_CORRECTED"));
});

test("VKN doğrulanamayan belgede aynı tarih, fiş no ve tutar olası mükerrer olarak incelemeye gider", async (context) => {
  const receipt = { ...normal, merchantVkn: null as string | null };
  stubMuse(context, receipt);
  const fingerprint = { receiptId: "rcp_existing", imageHash: "old-hash", merchantVkn: "6440012348",
    receiptDate: normal.receiptDate, receiptNo: "0042", grandTotal: 120 };
  const unreadVkn = await analyze({ ...input, existingFingerprints: [fingerprint] });
  assert.equal(unreadVkn.status, "needs_review");
  assert.ok(unreadVkn.flags.some(({ code }) => code === "POSSIBLE_DUPLICATE"));

  receipt.merchantVkn = "6440012348";
  const earlierUnread = await analyze({ ...input, existingFingerprints: [{ ...fingerprint, merchantVkn: "" }] });
  assert.ok(earlierUnread.flags.some(({ code }) => code === "POSSIBLE_DUPLICATE"));

  // İki VKN de doğrulanmış ve farklıysa belgeler farklı satıcılarındır.
  const otherSeller = await analyze({ ...input, existingFingerprints: [{ ...fingerprint, merchantVkn: "1234567890" }] });
  assert.equal(otherSeller.status, "pre_approved");
});

test("token sınırında kesilen Muse yanıtı aynı istekle tekrar denenmez", async (context) => {
  const calls = stubMuse(context, () =>
    Response.json({ choices: [{ message: { content: '{"documentType":"okc_fisi","lineItems":[' }, finish_reason: "length" }] }));
  await assert.rejects(analyze(), /uzunluk sınırında kesildi/);
  assert.equal(calls.mock.callCount(), 1);
});

test("OpenRouter 400 hatası: kısa sağlayıcı mesajı gösterilir, tekrar denenmez ve anahtar gizlenir", async (context) => {
  const calls = stubMuse(context, Response.json({
    error: { message: `Invalid input for local-test-token.\nCheck the request. ${"x".repeat(300)}` },
  }, { status: 400 }));
  await assert.rejects(analyze(), (error: Error) => {
    assert.match(error.message, /HTTP 400.*Invalid input for \[GİZLİ\]. Check the request\./);
    assert.doesNotMatch(error.message, /local-test-token|\n/);
    assert.ok(error.message.length < 290);
    return true;
  });
  assert.equal(calls.mock.callCount(), 1);
});

test("Sağlayıcı HTTP hatası: hata ayrıntısı HTTP durumuyla gösterilir", async (context) => {
  stubMuse(context, Response.json({ detail: "Function not found" }, { status: 404 }));
  await assert.rejects(analyze(), /HTTP 404.*Function not found/);
});

test("zaman aşımı: aynı istek bir kez az düşünmeyle (reasoning low) yeniden denenir; o da yetişmezse anlaşılır hata", async (context) => {
  for (const [name, value] of [["MUSE_GLIMMER_TIMEOUT_MS", "60"], ["MUSE_GLIMMER_FALLBACK_TIMEOUT_MS", "60"]]) {
    process.env[name] = value;
    context.after(() => delete process.env[name]);
  }
  const hang = (options?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
  });
  const bodies: Array<Record<string, unknown>> = [];
  let slowFallback = false;
  const calls = stubMuse(context, () => Response.json({}));
  calls.mock.mockImplementation(async (_url: RequestInfo | URL, options?: RequestInit) => {
    const body = JSON.parse(String(options?.body));
    bodies.push(body);
    if (!body.reasoning || slowFallback) return hang(options);
    return Response.json({ choices: [{ message: { content: JSON.stringify(normal) } }] });
  });

  const result = await analyze();
  assert.equal(result.status, "pre_approved");
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].reasoning, undefined, "ilk istek varsayılan düşünmeyle gider");
  assert.deepEqual(bodies[1].reasoning, { effort: "low", exclude: true });

  slowFallback = true;
  bodies.length = 0;
  await assert.rejects(analyze(), /zaman aşımına uğradı/);
  assert.equal(bodies.length, 2, "yedek yalnız bir kez denenir");
});

test("Muse 429 sonrasında aynı istek ve zaman sınırıyla başarılı olur", async (context) => {
  const calls = stubMuse(context, (call: number) => call === 0
    ? new Response(null, { status: 429, headers: { "Retry-After": "0" } })
    : Response.json({ choices: [{ message: { content: JSON.stringify(normal) } }] }));
  assert.equal((await analyze()).status, "pre_approved");
  assert.equal(calls.mock.callCount(), 2);
  const options = calls.mock.calls.map(({ arguments: args }) => args[1]);
  assert.equal(options[0]?.body, options[1]?.body);
  assert.ok(options[0]?.signal);
  assert.equal(options[0].signal, options[1]?.signal);
});

test("Muse üç 503 sonrasında sağlayıcı ayrıntısını içeren hata döner", async (context) => {
  const retryAfter = new Date(Date.now() - 1000).toUTCString();
  const calls = stubMuse(context, () => Response.json({ detail: "Service temporarily unavailable" }, {
    status: 503, headers: { "Retry-After": retryAfter },
  }));
  await assert.rejects(analyze(), /HTTP 503.*Service temporarily unavailable/);
  assert.equal(calls.mock.callCount(), 3);
});

test("Retry-After istek süresini aşarsa yeni çağrı yapılmaz", async (context) => {
  const calls = stubMuse(context, () => new Response(null, { status: 502, headers: { "Retry-After": "60" } }));
  await assert.rejects(analyze(), /HTTP 502.*45 saniye/);
  assert.equal(calls.mock.callCount(), 1);
});

test("Muse kullanım bilgisi her tamamlanan yanıtta ölçülür ve fiş JSON'una eklenmez", async (context) => {
  const calls = stubMuse(context, (call: number) => Response.json({
    choices: [{ message: { content: call === 0 ? "{broken" : JSON.stringify(normal) } }],
    usage: call === 0 ? { prompt_tokens: 101, completion_tokens: 15 } : { prompt_tokens: 101, completion_tokens: 89 },
  }));
  const measured: MuseUsage[] = [];
  const receipt = await extractReceiptWithMuseGlimmer(input, (usage) => measured.push(usage));
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(receipt.grandTotal, 120);
  assert.ok(!("usage" in receipt));
  assert.deepEqual(measured.map(({ promptTokens, completionTokens }) => [promptTokens, completionTokens]), [[101, 15], [101, 89]]);
  assert.ok(measured.every(({ latencyMs }) => latencyMs >= 0));
});

test("bir fotoğraftaki birden çok fiş tek Muse çağrısıyla okunur ve ayrı ayrı değerlendirilir", async (context) => {
  const second = { ...normal, receiptNo: "0043", merchantVkn: "1234567890", subtotal: 50, vatTotal: 10, grandTotal: 60,
    lineItems: [line("Kalem", 60, 20, "office_supply")] };
  const payload = { receipts: [normal, second] as unknown[] };
  const requests = stubMuse(context, payload);
  const { analyzeReceiptsWithCore } = await import("./index.ts");
  const results = await analyzeReceiptsWithCore(input);
  assert.equal(requests.mock.callCount(), 1);
  assert.deepEqual(results.map(({ receiptNo, grandTotal, status, extractionMethod }) => [receiptNo, grandTotal, status, extractionMethod]),
    [["0042", 120, "pre_approved", "ai"], ["0043", 60, "pre_approved", "ai"]]);
  assert.notEqual(results[0].id, results[1].id);
  // Sözleşmedeki tek fişlik giriş noktası ilk fişi döner.
  assert.equal((await analyze()).receiptNo, "0042");

  // Görselde fiş yoksa okunamayan belge olarak tek sonuç döner.
  payload.receipts = [];
  const [empty, ...rest] = await analyzeReceiptsWithCore(input);
  assert.equal(rest.length, 0);
  assert.equal(empty.status, "invalid");
  assert.equal(empty.flags[0].code, "UNREADABLE_RECEIPT");
});
