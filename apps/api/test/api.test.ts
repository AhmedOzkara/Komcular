// Uçtan uca API testi: geçici SQLite + geçici uploads klasörü, gerçek HTTP istekleri, mock core,
// WhatsApp Cloud API yerine yerel sahte Graph sunucusu (gerçek mesaj ASLA gönderilmez).
// Çalıştırma: npm test
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "komcular-api-test-"));
process.env.SQLITE_PATH = path.join(tmpDir, "test.db");
process.env.UPLOADS_DIR = path.join(tmpDir, "uploads");
process.env.CORE_MODE = "mock";
process.env.MOCK_LATENCY_MS = "0";

// Kök .env'deki gerçek WhatsApp ayarları testlere sızmasın: hepsi burada açıkça tanımlanır
// (dotenv zaten tanımlı değişkenleri ezmez). WHATSAPP_GRAPH_BASE_URL sahte sunucu açılınca atanır.
const WA_TOKEN = "test_access_token";
const WA_PHONE_ID = "1234567890";
const WA_APP_SECRET = "test_app_secret";
Object.assign(process.env, {
  WHATSAPP_ACCESS_TOKEN: WA_TOKEN,
  WHATSAPP_PHONE_NUMBER_ID: WA_PHONE_ID,
  WHATSAPP_VERIFY_TOKEN: "test_verify_token",
  WHATSAPP_APP_SECRET: WA_APP_SECRET,
  WHATSAPP_GRAPH_VERSION: "v99.0",
  WHATSAPP_GRAPH_BASE_URL: "http://127.0.0.1:9", // sahte sunucu açılana kadar erişilemez adres
  WHATSAPP_TEST_RECIPIENT: "",
  WHATSAPP_DEFAULT_COMPANY_ID: "",
});

/** Sahte Meta Graph API: gönderilen mesajları kaydeder, medya indirmeyi taklit eder. */
const graph = {
  server: null as Server | null,
  base: "",
  calls: [] as Array<{ method: string; path: string; auth: string; body: any }>,
  media: new Map<string, Buffer>(),
  failNext: false,
  sent: () => graph.calls.filter((c) => c.method === "POST" && c.path.endsWith("/messages")).map((c) => c.body),
};

async function startFakeGraph() {
  graph.server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const call = { method: req.method!, path: req.url!, auth: req.headers.authorization ?? "", body: raw ? JSON.parse(raw) : null };
      graph.calls.push(call);
      const send = (status: number, body: unknown, type = "application/json") => {
        res.writeHead(status, { "Content-Type": type });
        res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
      };
      if (call.auth !== `Bearer ${WA_TOKEN}`) return send(401, { error: { message: "Invalid OAuth access token" } });
      if (req.method === "POST" && req.url === `/v99.0/${WA_PHONE_ID}/messages`) {
        if (graph.failNext) {
          graph.failNext = false;
          return send(400, { error: { message: "Recipient phone number not in allowed list" } });
        }
        return send(200, { messages: [{ id: `wamid.TEST${graph.calls.length}` }] });
      }
      const mediaInfo = req.url!.match(/^\/v99\.0\/(\w+)$/);
      if (req.method === "GET" && mediaInfo) {
        return send(200, { url: `${graph.base}/media/${mediaInfo[1]}`, mime_type: "image/png", file_size: 200 });
      }
      const mediaFile = req.url!.match(/^\/media\/(\w+)$/);
      if (req.method === "GET" && mediaFile && graph.media.has(mediaFile[1])) {
        return send(200, graph.media.get(mediaFile[1]), "image/png");
      }
      send(404, { error: { message: "not found" } });
    });
  });
  graph.server.listen(0, "127.0.0.1");
  await once(graph.server, "listening");
  graph.base = `http://127.0.0.1:${(graph.server.address() as AddressInfo).port}`;
  process.env.WHATSAPP_GRAPH_BASE_URL = graph.base;
}

let server: Server;
let baseUrl = "";
let closeDatabase: () => void;

before(async () => {
  await startFakeGraph();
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
  graph.server?.close();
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

describe("whatsapp", () => {
  const messagesOf = async (companyId: string) =>
    (await api("GET", `/api/whatsapp/messages?companyId=${companyId}`)).json.messages as any[];
  const reconciliation = async (companyId: string) =>
    (await api("GET", `/api/reconciliation?companyId=${companyId}`)).json;
  const txId = async (companyId: string, text: string) =>
    (await reconciliation(companyId)).transactions.find((t: any) => t.description.includes(text)).id as string;

  async function waitFor<T>(check: () => Promise<T | undefined | null | false>, timeoutMs = 3000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > deadline) throw new Error("waitFor: süre doldu");
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  const waPayload = (from: string, message: Record<string, unknown>) => ({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: WA_PHONE_ID },
              contacts: [{ wa_id: from, profile: { name: "Test" } }],
              messages: [{ from, timestamp: "1764870000", ...message }],
            },
          },
        ],
      },
    ],
  });

  async function postWebhook(payload: unknown, secret = WA_APP_SECRET) {
    const body = JSON.stringify(payload);
    const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    const res = await fetch(`${baseUrl}/api/webhook/whatsapp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature },
      body,
    });
    return { status: res.status, json: (await res.json()) as any };
  }

  test("hazırlık: demo sıfırla + TeknoYıldız demo ekstresi", async () => {
    await api("POST", "/api/demo/reset");
    const up = await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    assert.equal(up.status, 200);
    const health = await api("GET", "/api/health");
    assert.equal(health.json.whatsappConfigured, true);
  });

  test("GET webhook doğrulaması: doğru token → challenge, yanlış → 403", async () => {
    const ok = await fetch(
      `${baseUrl}/api/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=test_verify_token&hub.challenge=CHALLENGE_123`,
    );
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-type") ?? "", /^text\/plain/);
    assert.equal(await ok.text(), "CHALLENGE_123");

    const bad = await fetch(`${baseUrl}/api/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=yanlis&hub.challenge=1`);
    assert.equal(bad.status, 403);
    assert.equal(((await bad.json()) as any).error, true);
    assert.equal((await fetch(`${baseUrl}/api/webhook/whatsapp?hub.challenge=1`)).status, 403);
  });

  test("GET /api/whatsapp/messages: seed fişlerinin sohbet geçmişi", async () => {
    const messages = await messagesOf("cmp_teknoyildiz");
    assert.equal(messages.length, 6); // WhatsApp'tan gelen 3 seed fişi × (fotoğraf + yanıt)
    for (const m of messages) {
      for (const key of ["id", "direction", "text", "buttons", "createdAt"]) assert.ok(key in m, key);
      assert.match(m.id, /^msg_\d+$/);
    }
    const photo = messages.find((m) => m.receiptId === "rcp_1001" && m.direction === "inbound");
    assert.equal(photo.imageUrl, "/assets/sample-receipt.svg");
    const reply = messages.find((m) => m.receiptId === "rcp_1001" && m.direction === "outbound");
    assert.match(reply.text, /^✅ Fişiniz \(OPET - 2\.400,00 TL\) okundu/);
    assert.deepEqual(
      messages.map((m) => m.createdAt),
      [...messages.map((m) => m.createdAt)].sort(),
      "mesajlar zaman sırasında",
    );

    assert.equal((await api("GET", "/api/whatsapp/messages")).status, 400);
    assert.equal((await api("GET", "/api/whatsapp/messages?companyId=cmp_yok")).status, 404);
  });

  test("request-via-whatsapp: 3 hızlı yanıt butonlu mesaj Cloud API ile gönderilir", async () => {
    const zara = await txId("cmp_teknoyildiz", "ZARA");
    const before = graph.sent().length;
    const { status, json } = await api("POST", `/api/reconciliation/${zara}/request-via-whatsapp`);
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.ok, true);
    assert.equal(json.message.text, "04.12.2026 tarihli ZARA ISTANBUL (4.850,00 TL) harcamanızın belgesi eksik. Lütfen seçiniz:");
    assert.deepEqual(json.message.buttons, [
      { id: `upload_receipt:${zara}`, label: "Fatura Yükle" },
      { id: `mark_kkeg:${zara}`, label: "Şahsi Harcama / KKEG" },
      { id: `mark_lost:${zara}`, label: "Fiş Kayıp" },
    ]);
    assert.equal(json.message.direction, "outbound");
    assert.equal(json.message.transactionId, zara);
    assert.equal(json.message.delivery, "sent");

    const sent = graph.sent();
    assert.equal(sent.length, before + 1);
    const body = sent.at(-1);
    assert.equal(body.to, "905551112233");
    assert.equal(body.type, "interactive");
    assert.equal(body.interactive.type, "button");
    assert.deepEqual(
      body.interactive.action.buttons.map((b: any) => [b.reply.id, b.reply.title]),
      [
        [`upload_receipt:${zara}`, "Fatura Yükle"],
        [`mark_kkeg:${zara}`, "Şahsi Harcama / KKEG"],
        [`mark_lost:${zara}`, "Fiş Kayıp"],
      ],
    );

    const opet = await txId("cmp_teknoyildiz", "OPET");
    assert.equal((await api("POST", `/api/reconciliation/${opet}/request-via-whatsapp`)).status, 409);
    assert.equal((await api("POST", "/api/reconciliation/tx_99999/request-via-whatsapp")).status, 404);
  });

  test("simulate-button: KKEG / Fiş Kayıp / Fatura Yükle kararları mutabakata işlenir", async () => {
    const zara = await txId("cmp_teknoyildiz", "ZARA");
    const migros = await txId("cmp_teknoyildiz", "MIGROS");
    const graphBefore = graph.sent().length;

    const kkeg = await api("POST", "/api/whatsapp/simulate-button", {
      companyId: "cmp_teknoyildiz",
      transactionId: zara,
      action: "mark_kkeg",
    });
    assert.equal(kkeg.status, 200, JSON.stringify(kkeg.json));
    assert.equal(kkeg.json.ok, true);
    assert.equal(kkeg.json.transaction.reconciliationStatus, "resolved_kkeg");
    assert.match(kkeg.json.transaction.matchReason, /Şahsi Harcama \/ KKEG/);
    const [inbound, outbound] = kkeg.json.messages;
    assert.deepEqual([inbound.direction, inbound.text, inbound.delivery], ["inbound", "Şahsi Harcama / KKEG", "simulated"]);
    assert.equal(outbound.direction, "outbound");
    assert.equal(outbound.delivery, "simulated");
    assert.match(outbound.text, /ZARA ISTANBUL \(4\.850,00 TL\).*KKEG/);

    const lost = await api("POST", "/api/whatsapp/simulate-button", {
      companyId: "cmp_teknoyildiz",
      transactionId: migros,
      action: "mark_lost",
    });
    assert.equal(lost.json.transaction.reconciliationStatus, "resolved_lost");

    let summary = (await reconciliation("cmp_teknoyildiz")).summary;
    assert.deepEqual([summary.missingReceipt, summary.resolvedKkeg, summary.resolvedLost], [0, 1, 1]);
    const companies = (await api("GET", "/api/companies")).json.companies;
    assert.equal(companies.find((c: any) => c.id === "cmp_teknoyildiz").counts.missingStatements, 0);

    const upload = await api("POST", "/api/whatsapp/simulate-button", {
      companyId: "cmp_teknoyildiz",
      transactionId: zara,
      action: "upload_receipt",
    });
    assert.equal(upload.json.transaction.reconciliationStatus, "missing_receipt");
    assert.match(upload.json.messages[1].text, /fotoğrafını bu sohbete gönderiniz/);
    summary = (await reconciliation("cmp_teknoyildiz")).summary;
    assert.deepEqual([summary.missingReceipt, summary.resolvedKkeg, summary.resolvedLost], [1, 0, 1]);

    assert.equal(graph.sent().length, graphBefore, "simülatör akışı Cloud API'ye mesaj göndermez");

    const bad = (body: unknown) => api("POST", "/api/whatsapp/simulate-button", body);
    assert.equal((await bad({ companyId: "cmp_teknoyildiz", transactionId: zara, action: "sil" })).status, 400);
    assert.equal((await bad({ companyId: "cmp_teknoyildiz", action: "mark_kkeg" })).status, 400);
    assert.equal((await bad({ companyId: "cmp_marmara", transactionId: zara, action: "mark_kkeg" })).status, 404);
    const opet = await txId("cmp_teknoyildiz", "OPET");
    assert.equal((await bad({ companyId: "cmp_teknoyildiz", transactionId: opet, action: "mark_kkeg" })).status, 409);
  });

  test("simülatörden fiş: fotoğraf + otomatik yanıt günlüğe yazılır, Cloud API'ye gitmez", async () => {
    const graphBefore = graph.sent().length;
    const { json: receipt } = await analyze(
      { companyId: "cmp_teknoyildiz", source: "whatsapp_simulator" },
      { data: uniquePng(), name: "restoran-alkol.png" },
    );
    const [photo, reply] = (await messagesOf("cmp_teknoyildiz")).slice(-2);
    assert.deepEqual(
      [photo.direction, photo.imageUrl, photo.receiptId, photo.delivery],
      ["inbound", receipt.imageUrl, receipt.id, "simulated"],
    );
    assert.deepEqual(
      [reply.direction, reply.text, reply.receiptId, reply.delivery],
      ["outbound", receipt.whatsappAutoReply, receipt.id, "simulated"],
    );
    assert.equal(graph.sent().length, graphBefore);
  });

  test("web yüklemede Hatalı fiş → mükellefe otomatik WhatsApp uyarısı; uygun fişte mesaj yok", async () => {
    const before = (await messagesOf("cmp_teknoyildiz")).length;
    const { json: invalid } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "laptop-limit.png" });
    assert.equal(invalid.status, "invalid");
    const warning = (await messagesOf("cmp_teknoyildiz")).at(-1);
    assert.equal(warning.text, invalid.whatsappAutoReply);
    assert.equal(warning.delivery, "sent");
    const body = graph.sent().at(-1);
    assert.deepEqual([body.to, body.type], ["905551112233", "text"]);
    assert.match(body.text.body, /12\.000,00 TL/);

    await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "kirtasiye.png" });
    assert.equal((await messagesOf("cmp_teknoyildiz")).length, before + 1);
  });

  test("webhook: WhatsApp'tan gelen fotoğraf indirilir, analiz edilir ve yanıtlanır; tekrar gelen webhook işlenmez", async () => {
    graph.media.set("MEDIA001", uniquePng());
    const payload = waPayload("905552223344", {
      id: "wamid.IN.IMAGE1",
      type: "image",
      image: { id: "MEDIA001", mime_type: "image/png", caption: "restoran" },
    });
    const receiptsBefore = (await api("GET", "/api/receipts?companyId=cmp_marmara")).json.receipts.length;

    const res = await postWebhook(payload);
    assert.deepEqual([res.status, res.json], [200, { ok: true }]);

    const reply = await waitFor(async () =>
      (await messagesOf("cmp_marmara")).find((m) => m.direction === "outbound" && m.delivery === "sent" && m.receiptId),
    );
    const receipt = (await api("GET", "/api/receipts?companyId=cmp_marmara")).json.receipts.find(
      (r: any) => r.id === reply.receiptId,
    );
    assert.equal(receipt.source, "whatsapp");
    assert.ok(receipt.lineItems.some((l: any) => l.category === "alcohol"), "açıklama mock senaryo ipucu olarak kullanıldı");
    assert.equal(reply.text, receipt.whatsappAutoReply);
    const photo = (await messagesOf("cmp_marmara")).find((m) => m.receiptId === receipt.id && m.direction === "inbound");
    assert.deepEqual([photo.text, photo.imageUrl, photo.delivery], ["📷 restoran", receipt.imageUrl, "received"]);
    const sent = graph.sent().at(-1);
    assert.deepEqual([sent.to, sent.text.body], ["905552223344", receipt.whatsappAutoReply]);
    assert.ok(graph.calls.some((c) => c.path === "/v99.0/MEDIA001"), "medya Graph API'den indirildi");

    await postWebhook(payload); // Meta aynı webhook'u tekrar gönderir
    await new Promise((r) => setTimeout(r, 150));
    const receiptsAfter = (await api("GET", "/api/receipts?companyId=cmp_marmara")).json.receipts.length;
    assert.equal(receiptsAfter, receiptsBefore + 1);
  });

  test("webhook: gerçek WhatsApp buton yanıtı mutabakata işlenir ve yanıtlanır", async () => {
    const zara = await txId("cmp_teknoyildiz", "ZARA");
    const res = await postWebhook(
      waPayload("905551112233", {
        id: "wamid.IN.BUTTON1",
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: `mark_lost:${zara}`, title: "Fiş Kayıp" } },
      }),
    );
    assert.equal(res.status, 200);
    const tx = await waitFor(async () =>
      (await reconciliation("cmp_teknoyildiz")).transactions.find(
        (t: any) => t.id === zara && t.reconciliationStatus === "resolved_lost",
      ),
    );
    assert.ok(tx);
    const [inbound, outbound] = (await messagesOf("cmp_teknoyildiz")).slice(-2);
    assert.deepEqual([inbound.text, inbound.delivery], ["Fiş Kayıp", "received"]);
    assert.equal(outbound.delivery, "sent");
    assert.match(graph.sent().at(-1).text.body, /kayıp olarak işaretlendi/);
  });

  test("webhook: yanlış imza 401; kayıtsız numara ve metin mesajı sunucuyu çökertmez", async () => {
    const wrong = await postWebhook(waPayload("905551112233", { id: "wamid.X", type: "text", text: { body: "x" } }), "baska_secret");
    assert.equal(wrong.status, 401);

    await postWebhook(waPayload("905559990000", { id: "wamid.IN.UNKNOWN", type: "text", text: { body: "selam" } }));
    const unknownReply = await waitFor(async () => graph.sent().find((b) => b.to === "905559990000"));
    assert.match(unknownReply.text.body, /kayıtlı bir mükellefe ait değil/);

    await postWebhook(waPayload("905553334455", { id: "wamid.IN.TEXT1", type: "text", text: { body: "Merhaba" } }));
    const help = await waitFor(async () =>
      (await messagesOf("cmp_bogazici")).find((m) => m.direction === "outbound" && /fotoğrafını/.test(m.text)),
    );
    assert.equal(help.delivery, "sent");
    const inbound = (await messagesOf("cmp_bogazici")).find((m) => m.text === "Merhaba");
    assert.equal(inbound.direction, "inbound");

    assert.equal((await api("GET", "/api/health")).status, 200);
  });

  test("Cloud API hatası → delivery failed; token yoksa → simulated (sunucu çökmez)", async () => {
    await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    const zara = await txId("cmp_teknoyildiz", "ZARA");

    graph.failNext = true;
    const failed = await api("POST", `/api/reconciliation/${zara}/request-via-whatsapp`);
    assert.equal(failed.status, 200);
    assert.equal(failed.json.message.delivery, "failed");
    assert.match(failed.json.message.deliveryError, /not in allowed list/);

    const { config } = await import("../src/config.js");
    config.whatsapp.accessToken = "";
    try {
      assert.equal((await api("GET", "/api/health")).json.whatsappConfigured, false);
      const graphBefore = graph.calls.length;
      const simulated = await api("POST", `/api/reconciliation/${zara}/request-via-whatsapp`);
      assert.equal(simulated.json.message.delivery, "simulated");
      assert.equal(graph.calls.length, graphBefore);
    } finally {
      config.whatsapp.accessToken = WA_TOKEN;
    }
  });

  test("demo sıfırlama sohbet geçmişini seed haline döndürür", async () => {
    await api("POST", "/api/demo/reset");
    for (const id of ["cmp_teknoyildiz", "cmp_marmara", "cmp_bogazici"]) {
      const messages = await messagesOf(id);
      assert.equal(messages.length, 6, id);
      assert.ok(messages.every((m) => m.delivery === "simulated"));
    }
  });
});
