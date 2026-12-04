// Uçtan uca API testi: geçici SQLite + geçici uploads klasörü, gerçek HTTP istekleri, mock core.
// Çalıştırma: npm test
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "komcular-api-test-"));
process.env.SQLITE_PATH = path.join(tmpDir, "test.db");
process.env.UPLOADS_DIR = path.join(tmpDir, "uploads");
process.env.CORE_MODE = "mock";
process.env.MOCK_LATENCY_MS = "0";

let server: Server;
let baseUrl = "";
let closeDatabase: () => void;

before(async () => {
  // Ortam değişkenleri ayarlandıktan SONRA yüklenmeli (config import anında okunur).
  const { createApp } = await import("../src/app.js");
  const db = await import("../src/db.js");
  const { initCoreAdapter } = await import("../src/core/adapter.js");
  closeDatabase = db.closeDatabase;
  db.ensureSeeded();
  await initCoreAdapter();
  server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  closeDatabase?.();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- yardımcılar

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
/** Her çağrıda farklı hash'e sahip geçerli bir PNG (IEND sonrası benzersiz ek bayt). */
let pngCounter = 0;
const uniquePng = () => Buffer.concat([TINY_PNG, Buffer.from(`uniq-${Date.now()}-${pngCounter++}`)]);

async function api(method: string, url: string, body?: unknown) {
  const res = await fetch(baseUrl + url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
}

async function analyze(fields: Record<string, string>, file?: { data: Buffer; name: string; type?: string }) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append("file", new Blob([new Uint8Array(file.data)], { type: file.type ?? "image/png" }), file.name);
  const res = await fetch(`${baseUrl}/api/receipts/analyze`, { method: "POST", body: form });
  return { status: res.status, json: (await res.json()) as any };
}

async function uploadCsv(companyId: string | undefined, content: string | Buffer, name = "ekstre.csv") {
  const form = new FormData();
  if (companyId) form.append("companyId", companyId);
  const blobPart = typeof content === "string" ? content : new Uint8Array(content);
  form.append("file", new Blob([blobPart], { type: "text/csv" }), name);
  const res = await fetch(`${baseUrl}/api/statements/upload`, { method: "POST", body: form });
  return { status: res.status, json: (await res.json()) as any };
}

const kurus = (n: number) => Math.round(n * 100);
function assertBalanced(entries: Array<{ debit: number; credit: number }>) {
  assert.ok(entries.length > 0, "yevmiye boş olmamalı");
  const debit = entries.reduce((s, e) => s + kurus(e.debit), 0);
  const credit = entries.reduce((s, e) => s + kurus(e.credit), 0);
  assert.equal(debit, credit, `Borç (${debit}) = Alacak (${credit}) olmalı`);
}

const RECEIPT_KEYS = [
  "id", "companyId", "source", "imageUrl", "imageHash", "status", "documentType", "merchantName", "merchantVkn",
  "receiptNo", "receiptDate", "plateDetected", "paymentMethod", "cardLast4", "readabilityScore", "currency",
  "subtotal", "vatTotal", "grandTotal", "deductibleExpense", "deductibleVat", "kkegTotal", "lineItems", "flags",
  "aiExplanation", "journalEntries", "whatsappAutoReply", "createdAt",
];
const flagCodes = (r: any) => r.flags.map((f: any) => f.code);

// ---------------------------------------------------------------- testler

describe("sistem", () => {
  test("GET /api/health", async () => {
    const { status, json } = await api("GET", "/api/health");
    assert.equal(status, 200);
    assert.equal(json.status, "ok");
    assert.equal(json.model, "muse-glimmer");
    assert.equal(typeof json.whatsappConfigured, "boolean");
    assert.equal(json.coreAdapter, "mock");
  });

  test("bilinmeyen endpoint JSON 404 döner", async () => {
    const { status, json } = await api("GET", "/api/yok");
    assert.equal(status, 404);
    assert.equal(json.error, true);
  });

  test("bozuk JSON gövdesi 400 döner, sunucu çökmez", async () => {
    const res = await fetch(`${baseUrl}/api/companies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bozuk",
    });
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as any).error, true);
  });
});

describe("şirketler", () => {
  test("GET /api/companies 3 hazır mükellefi döner", async () => {
    const { status, json } = await api("GET", "/api/companies");
    assert.equal(status, 200);
    assert.deepEqual(
      json.companies.map((c: any) => c.id),
      ["cmp_teknoyildiz", "cmp_marmara", "cmp_bogazici"],
    );
    const tekno = json.companies[0];
    assert.equal(tekno.vkn, "8360123456");
    assert.equal(tekno.ledgerType, "bilanco");
    assert.deepEqual(tekno.companyCardLast4, ["4821"]);
    assert.deepEqual(tekno.vehicles, [{ plate: "34 TKN 01", vehicleType: "binek" }]);
    assert.deepEqual(Object.keys(tekno.counts).sort(), ["approved", "invalid", "missingStatements", "needsReview", "preApproved"]);
    assert.equal(typeof tekno.kdvClosingPercent, "number");
    assert.deepEqual(json.companies[1].vehicles, [{ plate: "34 LOJ 99", vehicleType: "ticari" }]);
    assert.equal(json.companies[2].ledgerType, "isletme");
  });

  test("POST /api/companies yeni mükellef oluşturur", async () => {
    const { status, json } = await api("POST", "/api/companies", {
      name: "Çağlar İnşaat Ltd. Şti.",
      vkn: "1112223334",
      naceCode: "41.20",
      naceDescription: "Bina İnşaatı",
      ledgerType: "bilanco",
      whatsappPhone: "0555 999 88 77",
      companyCardLast4: ["1234"],
      vehicles: [{ plate: "34cgl34", vehicleType: "ticari" }],
    });
    assert.equal(status, 201);
    assert.equal(json.company.id, "cmp_caglar");
    assert.equal(json.company.whatsappPhone, "+905559998877");
    assert.deepEqual(json.company.vehicles, [{ plate: "34 CGL 34", vehicleType: "ticari" }]);
    assert.equal(json.company.counts.preApproved, 0);
  });

  test("POST /api/companies aynı VKN ile plaka ekler (upsert)", async () => {
    const { status, json } = await api("POST", "/api/companies", {
      vkn: "8360123456",
      vehicles: [{ plate: "34 TKN 02", vehicleType: "ticari" }],
    });
    assert.equal(status, 200);
    assert.equal(json.company.id, "cmp_teknoyildiz");
    assert.deepEqual(json.company.vehicles, [
      { plate: "34 TKN 01", vehicleType: "binek" },
      { plate: "34 TKN 02", vehicleType: "ticari" },
    ]);
  });

  test("POST /api/companies doğrulama hataları 400 döner", async () => {
    for (const body of [
      { name: "Eksik Alanlı" },
      { name: "X", vkn: "12", naceCode: "62.01", ledgerType: "bilanco" },
      { name: "X", vkn: "9998887776", naceCode: "62.01", ledgerType: "anonim" },
      { name: "X", vkn: "9998887776", naceCode: "62.01", ledgerType: "bilanco", vehicles: [{ plate: "???", vehicleType: "binek" }] },
      { name: "X", vkn: "9998887776", naceCode: "62.01", ledgerType: "bilanco", companyCardLast4: ["12a4"] },
    ]) {
      const { status, json } = await api("POST", "/api/companies", body);
      assert.equal(status, 400, JSON.stringify(body));
      assert.equal(json.error, true);
    }
  });
});

describe("fiş analizi", () => {
  let binekReceipt: any;
  const binekPng = uniquePng();

  test("binek araç akaryakıt fişi %70/%30 bölünür ve ön onaylı havuza düşer", async () => {
    const { status, json } = await analyze(
      { companyId: "cmp_teknoyildiz", source: "whatsapp" },
      { data: binekPng, name: "opet-akaryakit.png" },
    );
    assert.equal(status, 200, JSON.stringify(json));
    binekReceipt = json;
    assert.deepEqual(Object.keys(json).filter((k) => RECEIPT_KEYS.includes(k)).sort(), [...RECEIPT_KEYS].sort());
    assert.match(json.id, /^rcp_\d+$/);
    assert.equal(json.companyId, "cmp_teknoyildiz");
    assert.equal(json.source, "whatsapp");
    assert.equal(json.imageUrl, `/uploads/${json.id}.png`);
    assert.match(json.imageHash, /^[0-9a-f]{64}$/);
    assert.equal(json.status, "pre_approved");
    assert.equal(json.plateDetected, "34 TKN 01");
    assert.ok(flagCodes(json).includes("VEHICLE_70_30_SPLIT"));
    assert.equal(kurus(json.deductibleExpense), Math.round(kurus(json.subtotal) * 0.7));
    assert.equal(kurus(json.deductibleVat), Math.round(kurus(json.vatTotal) * 0.7));
    assert.equal(kurus(json.deductibleExpense + json.deductibleVat + json.kkegTotal), kurus(json.grandTotal));
    assert.equal(json.lineItems[0].kkegRatio, 0.3);
    assertBalanced(json.journalEntries);
    const codes = json.journalEntries.map((e: any) => e.accountCode);
    assert.deepEqual(codes, ["770.01", "191.20", "689.01", "309.01"]);
    assert.match(json.whatsappAutoReply, /%70 gider \/ %30 KKEG/);
  });

  test("yüklenen görsel /uploads altından servis edilir", async () => {
    const res = await fetch(baseUrl + binekReceipt.imageUrl);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), binekPng);
  });

  test("aynı görsel tekrar gönderilirse mükerrer → invalid", async () => {
    const { json } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: binekPng, name: "tekrar.png" });
    assert.equal(json.status, "invalid");
    assert.ok(flagCodes(json).includes("DUPLICATE_RECEIPT"));
    assert.equal(json.source, "web_upload");
  });

  test("ticari araçta %100 gider + %100 KDV", async () => {
    const { json } = await analyze({ companyId: "cmp_marmara" }, { data: uniquePng(), name: "motorin.png" });
    assert.equal(json.status, "pre_approved");
    assert.equal(json.kkegTotal, 0);
    assert.equal(json.deductibleExpense, json.subtotal);
    assert.equal(json.deductibleVat, json.vatTotal);
    assert.ok(flagCodes(json).includes("COMMERCIAL_VEHICLE_FULL_DEDUCTION"));
    assertBalanced(json.journalEntries);
  });

  test("restoran fişinde alkol satırı tek başına 689 KKEG'ye ayrılır", async () => {
    const { json } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "restoran-alkol.jpg" });
    assert.equal(json.status, "pre_approved");
    const alcohol = json.lineItems.find((l: any) => l.category === "alcohol");
    const food = json.lineItems.filter((l: any) => l.category === "food");
    assert.equal(alcohol.isKkeg, true);
    assert.ok(food.every((l: any) => !l.isKkeg && l.kkegRatio === 0));
    assert.equal(json.kkegTotal, alcohol.grossAmount);
    assert.ok(flagCodes(json).includes("LINE_ITEM_KKEG_SPLIT"));
    assert.ok(json.journalEntries.some((e: any) => e.accountCode === "689.02"));
    assertBalanced(json.journalEntries);
  });

  test("12.000 TL üstü ÖKC fişi → invalid + WhatsApp fatura uyarısı", async () => {
    const { json } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "laptop-limit.png" });
    assert.equal(json.status, "invalid");
    assert.ok(json.grandTotal > 12000);
    assert.ok(flagCodes(json).includes("VUK_2026_LIMIT_EXCEEDED"));
    assert.match(json.whatsappAutoReply, /12\.000,00 TL/);
  });

  test("bulanık fiş → invalid UNREADABLE_RECEIPT", async () => {
    const { json } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "bulanik.png" });
    assert.equal(json.status, "invalid");
    assert.ok(flagCodes(json).includes("UNREADABLE_RECEIPT"));
    assert.deepEqual(json.journalEntries, []);
  });

  test("kayıtsız plaka → needs_review", async () => {
    const { json } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "kayitsiz-plaka.png" });
    assert.equal(json.status, "needs_review");
    assert.ok(flagCodes(json).includes("UNREGISTERED_PLATE"));
  });

  test("işletme defterinde Defter-Beyan gider özeti üretilir", async () => {
    const { json } = await analyze({ companyId: "cmp_bogazici", source: "whatsapp_simulator" }, { data: uniquePng(), name: "kirtasiye.png" });
    assert.equal(json.status, "pre_approved");
    assert.ok(json.journalEntries.every((e: any) => e.accountCode.startsWith("DB.")));
    assertBalanced(json.journalEntries);
  });

  test("doğrulama: companyId eksik / bilinmeyen şirket / dosya yok / görsel değil / geçersiz source", async () => {
    let r = await analyze({}, { data: uniquePng(), name: "a.png" });
    assert.equal(r.status, 400);
    r = await analyze({ companyId: "cmp_yok" }, { data: uniquePng(), name: "a.png" });
    assert.equal(r.status, 404);
    r = await analyze({ companyId: "cmp_teknoyildiz" });
    assert.equal(r.status, 400);
    r = await analyze({ companyId: "cmp_teknoyildiz" }, { data: Buffer.from("%PDF-1.7 sahte"), name: "fis.png" });
    assert.equal(r.status, 415);
    r = await analyze({ companyId: "cmp_teknoyildiz", source: "email" }, { data: uniquePng(), name: "a.png" });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, true);
  });
});

describe("fiş listesi ve müşavir kararları", () => {
  test("GET /api/receipts şirket ve durum filtresi", async () => {
    const all = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz&status=all");
    assert.equal(all.status, 200);
    assert.ok(all.json.receipts.length >= 8);
    assert.ok(all.json.receipts.every((r: any) => r.companyId === "cmp_teknoyildiz"));

    const pre = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz&status=pre_approved");
    assert.ok(pre.json.receipts.length > 0);
    assert.ok(pre.json.receipts.every((r: any) => r.status === "pre_approved"));

    const multi = await api("GET", "/api/receipts?status=invalid,needs_review");
    assert.ok(multi.json.receipts.every((r: any) => ["invalid", "needs_review"].includes(r.status)));

    assert.equal((await api("GET", "/api/receipts?status=onayli")).status, 400);
    assert.equal((await api("GET", "/api/receipts?companyId=cmp_yok")).status, 404);
  });

  test("seed: rcp_1001 sözleşmedeki OPET örneğiyle birebir aynı", async () => {
    const { json } = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz");
    const r = json.receipts.find((x: any) => x.id === "rcp_1001");
    assert.equal(r.status, "pre_approved");
    assert.equal(r.grandTotal, 2400);
    assert.equal(r.subtotal, 2000);
    assert.equal(r.vatTotal, 400);
    assert.equal(r.deductibleExpense, 1400);
    assert.equal(r.deductibleVat, 280);
    assert.equal(r.kkegTotal, 720);
    assert.deepEqual(r.journalEntries, [
      { accountCode: "770.01", accountName: "Genel Yönetim Giderleri - Akaryakıt", debit: 1400, credit: 0 },
      { accountCode: "191.20", accountName: "İndirilecek KDV (%20)", debit: 280, credit: 0 },
      { accountCode: "689.01", accountName: "KKEG (Binek Araç %30 Matrah + KDV)", debit: 720, credit: 0 },
      { accountCode: "309.01", accountName: "Ticari Kredi Kartları (****4821)", debit: 0, credit: 2400 },
    ]);
    assert.equal(
      r.whatsappAutoReply,
      "✅ Fişiniz (OPET - 2.400,00 TL) okundu. Kayıtlı binek aracınız için %70 gider / %30 KKEG ayrılarak mali müşavirinizin ön onay havuzuna iletildi.",
    );
  });

  test("PATCH decision: KKEG Yap → tamamı 689, sonra normal onay → orijinal analiz geri gelir", async () => {
    const kkeg = await api("PATCH", "/api/receipts/rcp_1001/decision", {
      decision: "approved",
      overrideKkeg: true,
      accountantNote: "Şahsi kullanım tespit edildi.",
    });
    assert.equal(kkeg.status, 200);
    assert.equal(kkeg.json.status, "approved");
    assert.equal(kkeg.json.deductibleExpense, 0);
    assert.equal(kkeg.json.deductibleVat, 0);
    assert.equal(kkeg.json.kkegTotal, 2400);
    assert.equal(kkeg.json.accountantNote, "Şahsi kullanım tespit edildi.");
    assert.ok(kkeg.json.decidedAt);
    assert.ok(flagCodes(kkeg.json).includes("ACCOUNTANT_KKEG_OVERRIDE"));
    assertBalanced(kkeg.json.journalEntries);
    assert.deepEqual(kkeg.json.journalEntries.map((e: any) => e.accountCode), ["689.02", "309.01"]);

    const normal = await api("PATCH", "/api/receipts/rcp_1001/decision", { decision: "approved", overrideKkeg: false });
    assert.equal(normal.json.kkegTotal, 720);
    assert.equal(normal.json.deductibleExpense, 1400);
    assert.ok(!flagCodes(normal.json).includes("ACCOUNTANT_KKEG_OVERRIDE"));

    const rejected = await api("PATCH", "/api/receipts/rcp_1005/decision", { decision: "rejected" });
    assert.equal(rejected.json.status, "rejected");
  });

  test("PATCH decision doğrulama", async () => {
    assert.equal((await api("PATCH", "/api/receipts/rcp_1002/decision", { decision: "ok" })).status, 400);
    assert.equal((await api("PATCH", "/api/receipts/rcp_1002/decision", { decision: "approved", overrideKkeg: "evet" })).status, 400);
    assert.equal((await api("PATCH", "/api/receipts/rcp_9999/decision", { decision: "approved" })).status, 404);
  });

  test("POST bulk-approve yalnızca ilgili şirketin ön onaylı fişlerini onaylar", async () => {
    const before = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz&status=pre_approved");
    const preIds: string[] = before.json.receipts.map((r: any) => r.id);
    assert.ok(preIds.length > 0);

    const { status, json } = await api("POST", "/api/receipts/bulk-approve", {
      companyId: "cmp_teknoyildiz",
      receiptIds: [...preIds, "rcp_1006", "rcp_1010", "rcp_9999"],
    });
    assert.equal(status, 200);
    assert.equal(json.ok, true);
    assert.deepEqual([...json.approvedIds].sort(), [...preIds].sort());
    assert.equal(json.approvedCount, preIds.length);
    assert.deepEqual(json.skipped.map((s: any) => s.id).sort(), ["rcp_1006", "rcp_1010", "rcp_9999"]);

    const after = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz&status=pre_approved");
    assert.equal(after.json.receipts.length, 0);

    const companies = await api("GET", "/api/companies");
    const tekno = companies.json.companies.find((c: any) => c.id === "cmp_teknoyildiz");
    assert.equal(tekno.counts.preApproved, 0);
    assert.ok(tekno.kdvClosingPercent > 0);

    assert.equal((await api("POST", "/api/receipts/bulk-approve", { companyId: "cmp_teknoyildiz", receiptIds: [] })).status, 400);
    assert.equal((await api("POST", "/api/receipts/bulk-approve", { receiptIds: ["rcp_1001"] })).status, 400);
  });
});

describe("demo sıfırlama", () => {
  test("POST /api/demo/reset seed verisine döner ve yüklenen görselleri siler", async () => {
    const uploadsBefore = fs.readdirSync(process.env.UPLOADS_DIR!);
    assert.ok(uploadsBefore.length > 0);

    const { status, json } = await api("POST", "/api/demo/reset");
    assert.equal(status, 200);
    assert.deepEqual(json, { ok: true, message: "Demo veritabanı sıfırlandı." });

    const companies = await api("GET", "/api/companies");
    assert.deepEqual(
      companies.json.companies.map((c: any) => c.id),
      ["cmp_teknoyildiz", "cmp_marmara", "cmp_bogazici"],
    );
    const tekno = companies.json.companies[0];
    assert.deepEqual(tekno.vehicles, [{ plate: "34 TKN 01", vehicleType: "binek" }]);
    assert.deepEqual(tekno.counts, { preApproved: 3, needsReview: 2, invalid: 1, approved: 2, missingStatements: 0 });

    const receipts = await api("GET", "/api/receipts");
    assert.ok(receipts.json.receipts.every((r: any) => /^rcp_10[0-2]\d$/.test(r.id)));
    assert.deepEqual(fs.readdirSync(process.env.UPLOADS_DIR!), []);

    const dup = receipts.json.receipts.find((r: any) => r.id === "rcp_1014");
    assert.equal(dup.status, "invalid");
    assert.ok(flagCodes(dup).includes("DUPLICATE_RECEIPT"));

    for (const r of receipts.json.receipts) if (r.journalEntries.length) assertBalanced(r.journalEntries);
  });
});

describe("ekstre mutabakatı", () => {
  const txBy = (json: any, text: string) => json.transactions.find((t: any) => t.description.includes(text));
  const missingCount = async (companyId: string) =>
    (await api("GET", "/api/companies")).json.companies.find((c: any) => c.id === companyId).counts.missingStatements;

  test("demo ekstre (JSON): eşleşme, provizyon kayması, taksit, hatalı fiş, eksik belge, 331, nakit", async () => {
    await api("POST", "/api/demo/reset");
    const { status, json } = await api("POST", "/api/statements/upload", {
      companyId: "cmp_teknoyildiz",
      useDemoStatement: true,
    });
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.ok, true);
    assert.equal(json.imported, 9);
    assert.deepEqual(json.summary, {
      totalTransactions: 9,
      matched: 4,
      possibleMatch: 1,
      missingReceipt: 2,
      personalCard331: 1,
      cash100: 1,
      resolvedKkeg: 0,
      resolvedLost: 0,
    });
    assert.ok(json.transactions.every((t: any) => /^tx_\d+$/.test(t.id)));

    const opet = txBy(json, "OPET");
    assert.equal(opet.reconciliationStatus, "matched");
    assert.equal(opet.matchedReceiptId, "rcp_1001");
    assert.equal(opet.matchScore, 90);
    assert.match(opet.matchReason, /Tutar birebir.*\+2 gün provizyon kayması.*satıcı eşleşti/);

    const teknosa = txBy(json, "TEKNOSA");
    assert.equal(teknosa.reconciliationStatus, "matched");
    assert.equal(teknosa.matchedReceiptId, "rcp_1004");
    assert.equal(teknosa.installmentInfo, "1/3");
    assert.match(teknosa.matchReason, /Taksit 1\/3/);

    const mega = txBy(json, "MEGA ELEKTRONIK");
    assert.equal(mega.reconciliationStatus, "possible_match");
    assert.equal(mega.matchedReceiptId, "rcp_1005");
    assert.match(mega.matchReason, /Hatalı/);

    const zara = txBy(json, "ZARA");
    assert.deepEqual(
      [zara.reconciliationStatus, zara.matchScore, zara.matchedReceiptId, zara.amount, zara.cardLast4, zara.installmentInfo],
      ["missing_receipt", 0, null, 4850, "4821", null],
    );

    const sinema = txBy(json, "SINEMA");
    assert.equal(sinema.reconciliationStatus, "personal_card_331");
    assert.match(sinema.matchReason, /\*\*\*\*1111.*331/);

    const nakit = txBy(json, "KALEM KIRTASIYE");
    assert.equal(nakit.reconciliationStatus, "cash_100");
    assert.equal(nakit.matchedReceiptId, "rcp_1008");

    assert.equal(await missingCount("cmp_teknoyildiz"), 2);
  });

  test("diğer demo ekstreler: mükerrer fiş yerine orijinali eşleşir, işletme defterinde nakit/331 ayrılır", async () => {
    const marmara = (await api("POST", "/api/statements/upload", { companyId: "cmp_marmara", useDemoStatement: "true" })).json;
    assert.equal(txBy(marmara, "OPET HADIMKOY").matchedReceiptId, "rcp_1010");
    assert.equal(txBy(marmara, "ANADOLU AKARYAKIT").reconciliationStatus, "possible_match");
    assert.deepEqual(
      [marmara.summary.matched, marmara.summary.possibleMatch, marmara.summary.missingReceipt],
      [3, 1, 2],
    );

    const bogazici = (await api("POST", "/api/statements/upload", { companyId: "cmp_bogazici", useDemoStatement: true })).json;
    assert.equal(txBy(bogazici, "ANADOLU TOPTAN").reconciliationStatus, "cash_100");
    assert.equal(txBy(bogazici, "ANADOLU TOPTAN").matchedReceiptId, "rcp_1020");
    assert.equal(txBy(bogazici, "MARKET").reconciliationStatus, "personal_card_331");
    assert.equal(txBy(bogazici, "KAHVE CEKIRDEK").reconciliationStatus, "missing_receipt");
    assert.equal(txBy(bogazici, "OPET BESIKTAS").reconciliationStatus, "matched");
  });

  test("fiş reddedilince satır eksik belgeye düşer, tekrar onaylanınca eşleşir", async () => {
    await api("PATCH", "/api/receipts/rcp_1001/decision", { decision: "rejected" });
    assert.equal(await missingCount("cmp_teknoyildiz"), 3);
    let rec = await api("GET", "/api/reconciliation?companyId=cmp_teknoyildiz");
    assert.equal(rec.status, 200);
    assert.equal(txBy(rec.json, "OPET").reconciliationStatus, "missing_receipt");

    await api("PATCH", "/api/receipts/rcp_1001/decision", { decision: "approved" });
    rec = await api("GET", "/api/reconciliation?companyId=cmp_teknoyildiz");
    assert.equal(txBy(rec.json, "OPET").reconciliationStatus, "matched");
    assert.equal(await missingCount("cmp_teknoyildiz"), 2);
  });

  test("yeni yüklenen fiş ekstredeki eksik belge satırını kapatır", async () => {
    const { scenarioDraft, todayInIstanbul } = await import("../src/core/mockCore.js");
    const { createHash } = await import("node:crypto");
    const company = (await api("GET", "/api/companies")).json.companies.find((c: any) => c.id === "cmp_marmara");
    const png = uniquePng();
    const today = todayInIstanbul();
    const expected = scenarioDraft("fuel", company, createHash("sha256").update(png).digest("hex"), today);
    const gross = expected.lineItems[0].grossAmount;

    const csv = `date,description,amount,cardLast4,installmentInfo,paymentType\n${today},OPET TEST ISTASYONU,${gross.toFixed(2)},9014,,company_card\n`;
    const up = await uploadCsv("cmp_marmara", csv);
    assert.equal(up.status, 200, JSON.stringify(up.json));
    assert.equal(up.json.transactions[0].reconciliationStatus, "missing_receipt");
    assert.equal(await missingCount("cmp_marmara"), 1);

    const receipt = (await analyze({ companyId: "cmp_marmara" }, { data: png, name: "opet.png" })).json;
    assert.equal(receipt.grandTotal, gross);
    assert.equal(await missingCount("cmp_marmara"), 0); // analyze sonrası mutabakat kendiliğinden güncellendi
    const rec = await api("GET", "/api/reconciliation?companyId=cmp_marmara");
    assert.equal(rec.json.transactions[0].reconciliationStatus, "matched");
    assert.equal(rec.json.transactions[0].matchedReceiptId, receipt.id);
  });

  test("Türk bankası CSV'si: BOM, ';', Türkçe başlık, ondalık virgül, gg.aa.yyyy, tırnak, iade, IBAN maskeleme", async () => {
    const csv =
      "﻿Tarih;Açıklama;Tutar;Kart No;Taksit;Ödeme Tipi\r\n" +
      '05.12.2026;"OPET; ISTANBUL 142";2.400,00;**** **** **** 4821;;\r\n' +
      "04.12.2026;TEKNOSA A.S. 1/3 TAKSIT;3.000,00;4821;;\r\n" +
      "06.12.2026;IADE ZARA;-4.850,00;4821;;\r\n" +
      "31.02.2026;HATALI TARIH;100,00;4821;;\r\n" +
      "07.12.2026;HAVALE TR12 0006 1005 1978 6457 8413 26 KIRA;15.000,00;;;Havale\r\n";
    const { status, json } = await uploadCsv("cmp_teknoyildiz", csv);
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.imported, 3);
    assert.equal(json.summary.totalTransactions, 3, "yeni ekstre öncekinin yerine geçer");
    assert.equal(json.skipped.length, 2);

    const opet = txBy(json, "OPET; ISTANBUL");
    assert.equal(opet.amount, 2400);
    assert.equal(opet.date, "2026-12-05");
    assert.equal(opet.paymentType, "company_card");
    assert.equal(opet.reconciliationStatus, "matched");

    const teknosa = txBy(json, "TEKNOSA");
    assert.equal(teknosa.installmentInfo, "1/3");
    assert.equal(teknosa.reconciliationStatus, "matched");

    const kira = txBy(json, "KIRA");
    assert.equal(kira.paymentType, "bank_transfer");
    assert.equal(kira.amount, 15000);
    assert.equal(kira.description, "HAVALE TR** **** 1326 KIRA");
  });

  test("Windows-1254 (Türkçe Excel) kodlu CSV okunur", async () => {
    const cp1254 = Buffer.concat([
      Buffer.from("Tarih;A", "latin1"),
      Buffer.from([0xe7, 0xfd]), // "çı" (Windows-1254)
      Buffer.from("klama;Tutar\r\n05.12.2026;OPET ", "latin1"),
      Buffer.from([0xdd, 0x53, 0x54, 0x41, 0x4e, 0x42, 0x55, 0x4c]), // "İSTANBUL"
      Buffer.from(";2400,00\r\n", "latin1"),
    ]);
    const { status, json } = await uploadCsv("cmp_teknoyildiz", cp1254);
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.transactions[0].description, "OPET İSTANBUL");
    assert.equal(json.transactions[0].amount, 2400);
  });

  test("doğrulama hataları", async () => {
    assert.equal((await uploadCsv(undefined, "date,description,amount\n")).status, 400);
    assert.equal((await uploadCsv("cmp_yok", "date,description,amount\n")).status, 404);
    assert.equal((await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz" })).status, 400);

    const noHeader = await uploadCsv("cmp_teknoyildiz", "tarih,tutar\n2026-12-05,100\n");
    assert.equal(noHeader.status, 400);
    assert.match(noHeader.json.message, /zorunlu sütunlar eksik \(description\)/);

    const noRows = await uploadCsv("cmp_teknoyildiz", "date,description,amount\nbozuk,X,abc\n");
    assert.equal(noRows.status, 400);

    assert.equal((await api("GET", "/api/reconciliation")).status, 400);
    assert.equal((await api("GET", "/api/reconciliation?companyId=cmp_yok")).status, 404);

    await api("POST", "/api/companies", { name: "Demo Ekstresiz A.Ş.", vkn: "5554443332", naceCode: "47.11", ledgerType: "bilanco" });
    const noDemo = await api("POST", "/api/statements/upload", { companyId: "cmp_demo", useDemoStatement: true });
    assert.equal(noDemo.status, 404);
    const empty = await api("GET", "/api/reconciliation?companyId=cmp_demo");
    assert.deepEqual(empty.json.transactions, []);
    assert.equal(empty.json.summary.totalTransactions, 0);
  });
});
