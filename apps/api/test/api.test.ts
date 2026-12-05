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
process.env.MUSE_GLIMMER_MODEL = "muse-glimmer";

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
  /** true ise bir sonraki serbest metin / butonlu mesaj "24 saat penceresi kapalı" (131047) hatası alır; şablon geçer. */
  windowClosedNext: false,
  /** >0 ise bir sonraki mesaj gönderimi bu kadar ms geç yanıtlanır (yavaş ağ / yavaş makine). */
  delayNextMs: 0,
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
        if (graph.windowClosedNext && call.body?.type !== "template") {
          graph.windowClosedNext = false;
          return send(400, { error: { code: 131047, message: "Re-engagement message" } });
        }
        const delay = graph.delayNextMs;
        graph.delayNextMs = 0;
        const id = `wamid.TEST${graph.calls.length}`;
        return void setTimeout(() => send(200, { messages: [{ id }] }), delay);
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

/** Kayıtlı büro varken POST /api/demo/reset 409 döner; testler veritabanını doğrudan sıfırlar. */
async function resetDatabase() {
  (await import("../src/db.js")).resetDemoData();
}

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
    assert.match(json.imageUrl, new RegExp(`^/uploads/${json.id}_[0-9a-f]{32}\\.png$`), "ad tahmin edilemez");
    assert.equal((await fetch(`${baseUrl}/uploads/${json.id}.png`)).status, 404, "sıralı kimlikle görsel bulunamaz");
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

  test("hatalı fiş normal onay veya KKEG ile onaylanamaz ve reddedilince de engel kalkmaz", async () => {
    const decisionUrl = "/api/receipts/rcp_1005/decision";
    const { getReceipt } = await import("../src/repo.js");
    const original = getReceipt("rcp_1005")!;
    assert.equal(original.status, "invalid");
    for (const overrideKkeg of [false, true]) {
      const denied = await api("PATCH", decisionUrl, { decision: "approved", overrideKkeg });
      assert.equal(denied.status, 409);
      assert.equal(denied.json.error, true);
      assert.match(denied.json.message, /hatalı fiş/i);
    }

    const rejected = await api("PATCH", decisionUrl, { decision: "rejected", overrideKkeg: true });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.json.status, "rejected");
    assert.deepEqual(rejected.json.journalEntries, original.journalEntries);
    assert.ok(!flagCodes(rejected.json).includes("ACCOUNTANT_KKEG_OVERRIDE"));
    assert.equal((await api("PATCH", decisionUrl, { decision: "approved", overrideKkeg: true })).status, 409);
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
      noReceiptNeeded: 0,
    });
    assert.ok(json.transactions.every((t: any) => /^tx_\d+$/.test(t.id)));
    assert.ok(json.transactions.every((t: any) => t.transactionKind === "purchase"));
    assert.equal(json.statement.format, "csv");

    const opet = txBy(json, "OPET");
    assert.equal(opet.reconciliationStatus, "matched");
    assert.equal(opet.matchedReceiptId, "rcp_1001");
    assert.equal(opet.matchScore, 100, "tutar + provizyon kayması + satıcı + aynı kart");
    assert.ok(opet.matchReason.includes("kart ****4821 aynı"), opet.matchReason);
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
    const today = todayInIstanbul();
    // Tohum fiş tutarlarıyla (1840, 3600, 6000, 14250) çakışmayan bir PNG seçilir.
    let png = uniquePng();
    let gross = scenarioDraft("fuel", company, createHash("sha256").update(png).digest("hex"), today).lineItems[0].grossAmount;
    while ([1840, 3600, 6000, 14250].includes(gross)) {
      png = uniquePng();
      gross = scenarioDraft("fuel", company, createHash("sha256").update(png).digest("hex"), today).lineItems[0].grossAmount;
    }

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
      "\uFEFFTarih;Açıklama;Tutar;Kart No;Taksit;Ödeme Tipi\r\n" +
      '05.12.2026;"OPET; ISTANBUL 142";2.400,00;**** **** **** 4821;;\r\n' +
      "04.12.2026;TEKNOSA A.S. 1/3 TAKSIT;3.000,00;4821;;\r\n" +
      "06.12.2026;IADE ZARA;-4.850,00;4821;;\r\n" +
      "31.02.2026;HATALI TARIH;100,00;4821;;\r\n" +
      "07.12.2026;HAVALE TR12 0006 1005 1978 6457 8413 26 KIRA;15.000,00;;;Havale\r\n";
    const { status, json } = await uploadCsv("cmp_teknoyildiz", csv);
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.imported, 4, "iade satırı da tutulur (belge aranmaz)");
    assert.equal(json.summary.totalTransactions, 4, "yeni ekstre öncekinin yerine geçer");
    assert.equal(json.skipped.length, 1);
    const iade = txBy(json, "IADE ZARA");
    assert.deepEqual([iade.transactionKind, iade.amount, iade.reconciliationStatus], ["refund", 4850, "no_receipt_needed"]);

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

  test("banka CSV'si: üstte özet, altta adres; kart özetten, faiz ve BSMV 'belge gerekmez', taksit (02/03)", async () => {
    const csv =
      "Kart Türü / No:;Örnek Platinum / **** **** **** 4821;\r\n" +
      "Hesap Kesim Tarihi;08.12.2026;\r\n" +
      "Ekstre Borcu;3.026,53 TL;\r\n" +
      "Tarih;Açıklama;Tutar;Puan;\r\n" +
      "03.12.2026;IYZICO/ORNEK KIRTASIYE      ISTANBUL      TR;2.400,00 TL;0;\r\n" +
      "04.12.2026;ÖRNEK MAĞAZA                 (02/03);500,00 TL;0;\r\n" +
      "05.12.2026;İNTERNET Şb-Ödemeniz için Teşekkürler;-1.000,00 TL;0;\r\n" +
      "08.12.2026;TOPLAM DÖNEM FAİZİ;120,50 TL;0;\r\n" +
      "08.12.2026;NAKİT AVANS BSMV;6,03 TL;0;\r\n" +
      "\r\nAkbank T.A.Ş.\r\nGenel Müdürlük: Örnek Mah. Örnek Cad. No:1\r\n";
    const { status, json } = await uploadCsv("cmp_teknoyildiz", csv);
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.imported, 4);
    assert.deepEqual(json.skipped.map((s: any) => s.reason), ["Alacak / kart ödemesi satırı (harcama değil)."], "adres satırları atlanan satır sayılmaz");
    assert.deepEqual(
      [json.statement.format, json.statement.bank, json.statement.cards, json.statement.periodEnd],
      ["csv", "Akbank", ["4821"], "2026-12-08"],
    );
    assert.ok(json.transactions.every((t: any) => t.cardLast4 === "4821" && t.paymentType === "company_card"));
    for (const text of ["FAİZİ", "BSMV"]) {
      const fee = txBy(json, text);
      assert.equal(fee.transactionKind, "bank_fee", text);
      assert.equal(fee.reconciliationStatus, "no_receipt_needed", text);
      assert.match(fee.matchReason, /780/);
    }
    assert.equal(json.summary.noReceiptNeeded, 2);
    assert.equal(txBy(json, "ÖRNEK MAĞAZA").installmentInfo, "2/3");
    assert.equal(txBy(json, "ÖRNEK MAĞAZA").transactionKind, "purchase");

    // Belge gerekmeyen satır için mükellefe soru gönderilmez.
    const ask = await api("POST", `/api/reconciliation/${txBy(json, "FAİZİ").id}/request-via-whatsapp`);
    assert.equal(ask.status, 409);
  });

  // test/fixtures/ekstre-ornek.xlsx / .xls: UYDURMA ekstre, okuyucudan bağımsız bir kütüphaneyle (SheetJS) üretildi.
  // Kapak sayfası + Borç/Alacak sütunları + ~300 benzersiz metin (xls'te metin tablosu CONTINUE kayıtlarına bölünür).
  for (const file of ["ekstre-ornek.xlsx", "ekstre-ornek.xls"]) {
    test(`Excel (${file.split(".").pop()}): kapak sayfası atlanır, borç/alacak sütunları, tarih hücreleri, iade eşleşir`, async () => {
      const buf = fs.readFileSync(path.join(__dirname, "fixtures", file));
      const { status, json } = await uploadCsv("cmp_teknoyildiz", buf, file);
      assert.equal(status, 200, JSON.stringify(json));
      assert.deepEqual(
        [json.statement.format, json.statement.bank, json.statement.cards, json.statement.periodEnd, json.statement.fileName],
        ["excel", "Garanti BBVA", ["4821"], "2026-12-02", file],
      );
      assert.equal(json.imported, 304, "4 satır + 300 market; ödeme atlanır");
      assert.deepEqual(json.skipped.map((s: any) => s.reason), ["Alacak / kart ödemesi satırı (harcama değil)."]);

      const flowers = txBy(json, "ÇİÇEKÇİ ŞÜKRÜ İSTANBUL");
      const refund = txBy(json, "İADE ÇİÇEKÇİ");
      assert.deepEqual([flowers.date, flowers.amount, flowers.transactionKind], ["2026-11-05", 245.5, "purchase"]);
      assert.equal(flowers.reconciliationStatus, "no_receipt_needed", flowers.matchReason);
      assert.match(flowers.matchReason, /iade edilmiş/);
      assert.deepEqual([refund.transactionKind, refund.amount, refund.reconciliationStatus], ["refund", 245.5, "no_receipt_needed"]);
      assert.ok(refund.matchReason.includes(flowers.id), refund.matchReason);
      assert.equal(txBy(json, "ÖRNEK ELEKTRONİK").installmentInfo, "2/3");
      assert.equal(txBy(json, "DÖNEM FAİZİ").transactionKind, "bank_fee");
      assert.equal(txBy(json, "MARKET 299").amount, Math.round((10 + 299 / 7) * 100) / 100);
    });
  }

  test("CSV: '+' işaretli satır ve işaretsiz yazılmış kart ödemesi harcama sayılmaz", async () => {
    const csv = [
      "date,description,amount,cardLast4,installmentInfo,paymentType",
      "2026-12-01,MIGROS KADIKOY,100.00,4821,,company_card",
      "2026-12-02,A101 MAGAZA,250.00,4821,,company_card",
      "2026-12-05,ODEME - TESEKKURLER,+5000.00,4821,,company_card",
      "2026-12-06,KART BORC ODEME,5000.00,4821,,company_card",
    ].join("\n");
    const { status, json } = await uploadCsv("cmp_teknoyildiz", csv);
    assert.equal(status, 200, JSON.stringify(json));
    assert.deepEqual(json.transactions.map((t: any) => t.description), ["MIGROS KADIKOY", "A101 MAGAZA"]);
    assert.equal(json.skipped.length, 2);
    // Yalnız ödeme satırı olan dosyada işlenecek harcama yoktur.
    const onlyPayment = await uploadCsv("cmp_teknoyildiz", ["date,description,amount", "2026-12-05,ODEME - TESEKKURLER,+5000.00"].join("\n"));
    assert.equal(onlyPayment.status, 400, JSON.stringify(onlyPayment.json));
  });

  test("Excel: bankaların .xls adıyla verdiği HTML tablo ve Excel 2003 XML okunur; bozuk Excel anlaşılır 415", async () => {
    const html =
      "<html><head><meta charset='utf-8'><style>td{color:red}</style></head><body><table>" +
      "<tr><td colspan='3'>Hesap Hareketleri</td></tr>" +
      "<tr><th>Tarih</th><th>Açıklama</th><th>Tutar</th></tr>" +
      "<tr><td>05.12.2026</td><td>OPET &amp; ISTANBUL 142</td><td>-2.400,00</td></tr>" +
      "<tr><td>06.12.2026</td><td>ORNEK KIRTASIYE</td><td>-150,00</td></tr>" +
      "<tr><td>07.12.2026</td><td>MAAS ODEMESI</td><td>5.000,00</td></tr>" +
      "</table></body></html>";
    const fromHtml = await uploadCsv("cmp_teknoyildiz", Buffer.from(html), "hareketler.xls");
    assert.equal(fromHtml.status, 200, JSON.stringify(fromHtml.json));
    assert.equal(fromHtml.json.statement.format, "excel");
    assert.deepEqual(
      fromHtml.json.transactions.map((t: any) => [t.date, t.description, t.amount]),
      [["2026-12-05", "OPET & ISTANBUL 142", 2400], ["2026-12-06", "ORNEK KIRTASIYE", 150]],
      "eksi harcama, artı gelen para (harcama değil)",
    );

    const xml =
      '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
      'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Ekstre"><Table>' +
      '<Row><Cell><Data ss:Type="String">Tarih</Data></Cell><Cell><Data ss:Type="String">Açıklama</Data></Cell>' +
      '<Cell><Data ss:Type="String">Tutar</Data></Cell></Row>' +
      '<Row><Cell><Data ss:Type="DateTime">2026-12-05T00:00:00.000</Data></Cell><Cell><Data ss:Type="String">OPET ISTANBUL 142</Data></Cell>' +
      '<Cell><Data ss:Type="Number">2400</Data></Cell></Row>' +
      "</Table></Worksheet></Workbook>";
    const fromXml = await uploadCsv("cmp_teknoyildiz", Buffer.from(xml), "ekstre.xls");
    assert.equal(fromXml.status, 200, JSON.stringify(fromXml.json));
    assert.deepEqual(fromXml.json.transactions.map((t: any) => [t.date, t.amount]), [["2026-12-05", 2400]]);

    const broken = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]);
    const bad = await uploadCsv("cmp_teknoyildiz", broken, "ekstre.xlsx");
    assert.equal(bad.status, 415);
    assert.match(bad.json.message, /Excel/);
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600)]);
    assert.equal((await uploadCsv("cmp_teknoyildiz", ole, "ekstre.xls")).status, 415);
  });

  test("tarih düzeni: ay/gün/yıl sütunu tanınır, iki haneli yıl, Excel seri günü", async () => {
    const { parseDate, detectMonthFirst } = await import("../src/statementParser.js");
    const { excelSerialToDate, isDateFormat } = await import("../src/spreadsheet.js");
    assert.equal(detectMonthFirst(["11/23/2026", "12/01/2026"]), true);
    assert.equal(detectMonthFirst(["23/11/2026", "01/12/2026"]), false);
    assert.equal(detectMonthFirst(["01/02/2026"]), false, "belirsizse Türkiye düzeni (gün önce)");
    assert.equal(parseDate("11/23/2026", true), "2026-11-23");
    assert.equal(parseDate("05.12.26"), "2026-12-05");
    assert.equal(excelSerialToDate(46361), "05.12.2026");
    assert.equal(excelSerialToDate(59), "28.02.1900");
    assert.equal(excelSerialToDate(61), "01.03.1900");
    assert.ok(isDateFormat(14, undefined) && isDateFormat(164, "dd/mm/yyyy;@") && isDateFormat(165, '[$-41F]d mmmm yyyy'));
    assert.ok(!isDateFormat(4, undefined) && !isDateFormat(166, '#,##0.00\\ "TL"') && !isDateFormat(167, "General"));

    // Tarih biçimi verilmemiş Excel tarihleri düz sayıdır: yalnız tarih sütununda / "Tarihi" etiketinin yanında çevrilir.
    const { parseStatementSheets } = await import("../src/statementParser.js");
    const parsed = parseStatementSheets(
      [{ name: "Ekstre", rows: [["Hesap Kesim Tarihi", "46358"], [], ["Tarih", "Açıklama", "Tutar"], ["46356", "ORNEK INSAAT", "45000"]] }],
      [],
    );
    assert.equal(parsed.source.periodEnd, "2026-12-02");
    assert.deepEqual(parsed.rows.map((r) => [r.date, r.amount]), [["2026-11-30", 45000]], "45.000 TL tutar tarihe çevrilmez");
  });

  test("ekstre saklama: yeni ekstre gelince eskisi 48 saat arşivde kalır, geri alınır, süresi dolunca silinir", async () => {
    await api("POST", "/api/demo/reset");
    const first = await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    assert.equal(first.status, 200);
    assert.equal(first.json.previousStatement, null);
    const zara = txBy(first.json, "ZARA");
    const kkeg = await api("POST", "/api/whatsapp/simulate-button", { companyId: "cmp_teknoyildiz", transactionId: zara.id, action: "mark_kkeg" });
    assert.equal(kkeg.status, 200, JSON.stringify(kkeg.json));

    // Aynı ekstre yeniden: mükellefin WhatsApp kararı aynı harcamaya taşınır.
    const second = await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    assert.equal(second.json.previousStatement.id, first.json.statement.id);
    assert.match(second.json.message, /48 saat/);
    const hours = (Date.parse(second.json.previousStatement.expiresAt) - Date.parse(second.json.previousStatement.archivedAt)) / 3_600_000;
    assert.equal(hours, 48);
    assert.notEqual(txBy(second.json, "ZARA").id, zara.id);
    assert.equal(txBy(second.json, "ZARA").reconciliationStatus, "resolved_kkeg", "karar yeni ekstreye taşındı");

    // Farklı bir ekstre: eskisi arşivde; dashboard sayacı yalnız geçerli ekstreden.
    const csv = "date,description,amount,cardLast4,installmentInfo,paymentType\n2026-12-01,ORNEK KIRTASIYE,99.90,4821,,company_card\n";
    const third = await uploadCsv("cmp_teknoyildiz", csv, "aralik.csv");
    assert.equal(third.status, 200);
    assert.equal(third.json.summary.totalTransactions, 1);
    const list = await api("GET", "/api/statements?companyId=cmp_teknoyildiz");
    assert.equal(list.json.retentionHours, 48);
    assert.equal(list.json.statement.fileName, "aralik.csv");
    assert.deepEqual(list.json.archivedStatements.map((s: any) => s.id), [second.json.statement.id, first.json.statement.id]);
    const company = (await api("GET", "/api/companies")).json.companies.find((c: any) => c.id === "cmp_teknoyildiz");
    assert.equal(company.counts.missingStatements, 1);

    // Eski mesajdaki butona basılırsa: geçerli ekstrede o harcama yok → işlem yapılmaz.
    const stale = await api("POST", "/api/whatsapp/simulate-button", { companyId: "cmp_teknoyildiz", transactionId: zara.id, action: "mark_lost" });
    assert.equal(stale.status, 409);
    assert.match(stale.json.message, /arşiv/);

    // Geri alma: arşivdeki ekstre geçerli olur, şu anki arşive geçer; karar korunur.
    const restored = await api("POST", `/api/statements/${second.json.statement.id}/restore`, { companyId: "cmp_teknoyildiz" });
    assert.equal(restored.status, 200, JSON.stringify(restored.json));
    assert.equal(restored.json.statement.id, second.json.statement.id);
    assert.equal(txBy(restored.json, "ZARA").reconciliationStatus, "resolved_kkeg");
    assert.ok(restored.json.archivedStatements.some((s: any) => s.id === third.json.statement.id));
    // Eski ekstrenin butonu, geçerli ekstredeki aynı harcamaya uygulanır.
    const viaOld = await api("POST", "/api/whatsapp/simulate-button", { companyId: "cmp_teknoyildiz", transactionId: zara.id, action: "mark_lost" });
    assert.equal(viaOld.status, 200, JSON.stringify(viaOld.json));
    assert.equal(viaOld.json.transaction.id, txBy(restored.json, "ZARA").id);
    assert.equal(viaOld.json.transaction.reconciliationStatus, "resolved_lost");

    assert.equal((await api("POST", `/api/statements/${second.json.statement.id}/restore`, { companyId: "cmp_teknoyildiz" })).status, 409);
    assert.equal((await api("POST", "/api/statements/stm_yok/restore", { companyId: "cmp_teknoyildiz" })).status, 404);
    assert.equal((await api("POST", `/api/statements/${third.json.statement.id}/restore`, { companyId: "cmp_marmara" })).status, 404);

    // 48 saat sonra arşiv satırlarıyla birlikte silinir; geçerli ekstre kalır.
    const { purgeExpiredStatements, listStatements } = await import("../src/reconcile.js");
    assert.equal(purgeExpiredStatements(new Date(Date.now() + 47 * 3_600_000)), 0);
    assert.equal(purgeExpiredStatements(new Date(Date.now() + 49 * 3_600_000)), 2);
    const after = listStatements("cmp_teknoyildiz");
    assert.equal(after.statement!.id, second.json.statement.id);
    assert.deepEqual(after.archivedStatements, []);
    assert.equal((await api("POST", `/api/statements/${third.json.statement.id}/restore`, { companyId: "cmp_teknoyildiz" })).status, 404);
    assert.equal((await api("GET", "/api/reconciliation?companyId=cmp_teknoyildiz")).json.summary.totalTransactions, second.json.imported);
  });

  test("eşleştirme: en iyi toplam atama, farklı kart, iade, ekstrede olmayan kartlı fiş", async () => {
    const { matchTransactions, matchWithDetails } = await import("../src/reconcile.js");
    const receipt = (id: string, grandTotal: number, receiptDate: string, merchantName: string, cardLast4: string | null = null) =>
      ({ id, status: "pre_approved", receiptDate, grandTotal, flags: [], paymentMethod: "company_card", merchantName, cardLast4 }) as any;
    const tx = (id: string, date: string, description: string, amount: number, extra: Record<string, unknown> = {}) => ({
      id, date, description, amount, cardLast4: "1111", installmentInfo: null, installmentTotal: null,
      paymentType: "company_card" as const, kind: "purchase" as const, resolution: null, ...extra,
    });
    const cards = ["1111", "2222"];

    // Açgözlü seçim tx_2'ye en yüksek puanlı R1'i verir ve tx_1 fişsiz kalırdı; en iyi atama ikisini de eşleştirir.
    const best = matchTransactions(
      [tx("tx_1", "2026-07-12", "ALFA MARKET", 100), tx("tx_2", "2026-07-10", "ALFA MARKET", 100, { cardLast4: "2222" })],
      [receipt("R1", 100, "2026-07-10", "ALFA MARKET"), receipt("R2", 100, "2026-07-07", "GAMMA", "2222")],
      cards,
    );
    assert.deepEqual(best.map((t) => [t.id, t.matchedReceiptId, t.reconciliationStatus]), [
      ["tx_1", "R1", "matched"],
      ["tx_2", "R2", "matched"],
    ]);

    // Fişteki kart ekstredekinden farklı: tutar, tarih ve satıcı tutsa da yalnız olası eşleşme.
    const [otherCard] = matchTransactions([tx("tx_1", "2026-07-10", "ALFA MARKET", 100)], [receipt("R1", 100, "2026-07-10", "ALFA MARKET", "9999")], cards);
    assert.equal(otherCard.reconciliationStatus, "possible_match");
    assert.match(otherCard.matchReason, /\*\*\*\*9999\) ekstredekinden \(\*\*\*\*1111\) farklı/);

    // İade: fişi olmayan iade edilmiş harcama belge istemez; fişi olan uyarı alır. Kartlı fiş ekstrede yoksa listelenir.
    const { transactions, receiptsWithoutTransaction } = matchWithDetails(
      [
        tx("tx_1", "2026-07-10", "BETA SPOR ISTANBUL", 250),
        tx("tx_2", "2026-07-11", "ALFA MARKET", 100),
        tx("tx_3", "2026-07-15", "IADE BETA SPOR", 250, { kind: "refund" }),
        tx("tx_4", "2026-07-16", "ALFA MARKET IADE", 100, { kind: "refund" }),
      ],
      [receipt("R1", 100, "2026-07-11", "ALFA MARKET"), receipt("R9", 777, "2026-07-11", "DELTA YAPI"), receipt("R8", 50, "2026-06-01", "ESKI")],
      cards,
    );
    const by = (id: string) => transactions.find((t) => t.id === id)!;
    assert.equal(by("tx_1").reconciliationStatus, "no_receipt_needed");
    assert.match(by("tx_1").matchReason, /iade edilmiş \(tx_3\)/);
    assert.equal(by("tx_2").reconciliationStatus, "matched");
    assert.match(by("tx_2").matchReason, /Dikkat: bu harcama .* iade edilmiş \(tx_4\)/);
    assert.match(by("tx_3").matchReason, /tx_1/);
    assert.deepEqual(receiptsWithoutTransaction.map((r) => r.receiptId), ["R9"], "dönem dışındaki fiş listelenmez");
  });

  test("eşleştirme: ödeme aracısı öneki ve il adı; ekstredeki taksit toplamı ve işlem tarihi; masraf fişe bağlanmaz", async () => {
    const { matchTransactions, merchantMatches } = await import("../src/reconcile.js");
    assert.ok(merchantMatches("IYZICO/ornekpazar.com.tr (01/03)", "ORNEKPAZAR TURKEY PERAKENDE HIZMETLERI LTD"));
    assert.ok(merchantMatches("PAYTR ÖD/ORNEKDUKKAN (03/03)", "Ornekdukkan Elektronik"));
    assert.ok(!merchantMatches("ORNEK KISI CANKIRI TR", "CANKIRI ET LOKANTASI"), "il adı satıcı sayılmaz");
    assert.ok(!merchantMatches("PAYCELL/GETIR PERAKENDE", "PAYCELL ILETISIM"), "ödeme aracısı satıcı sayılmaz");

    const receipt = (id: string, grandTotal: number, receiptDate: string, merchantName: string) =>
      ({ id, status: "pre_approved", receiptDate, grandTotal, flags: [], paymentMethod: "company_card", merchantName }) as any;
    const tx = (id: string, description: string, amount: number, extra: Record<string, unknown> = {}) => ({
      id, date: "2026-07-16", description, amount, cardLast4: "4821", installmentInfo: null, installmentTotal: null,
      paymentType: "company_card" as const, kind: "purchase" as const, resolution: null, ...extra,
    });
    const result = matchTransactions(
      [
        // Banka taksidi işlem tarihiyle ve toplam tutarla yazar ("3.750,00 TL'lik işlemin 3/3 taksidi").
        tx("tx_1", "IYZICO *ORNEKPAZAR.COM.TISTANBUL TR", 1250, { installmentInfo: "3/3", installmentTotal: 3750 }),
        tx("tx_2", "DÖNEM FAİZİ", 210.5, { kind: "bank_fee" }),
      ],
      [receipt("rcp_a", 3750, "2026-07-16", "ORNEKPAZAR TURKEY PERAKENDE"), receipt("rcp_b", 210.5, "2026-07-16", "ORNEK")],
      ["4821"],
    );
    assert.equal(result[0].reconciliationStatus, "matched");
    assert.equal(result[0].matchedReceiptId, "rcp_a");
    assert.equal(result[0].matchScore, 100);
    assert.match(result[0].matchReason, /işlem toplamı/);
    assert.equal(result[1].reconciliationStatus, "no_receipt_needed");
    assert.equal(result[1].matchedReceiptId, null);
  });
});

// WhatsApp testlerinin ortak yardımcıları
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

describe("whatsapp", () => {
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

  test("POST webhook: yanlış imza 401; WhatsApp bağlıyken App Secret boşsa imzasız istek de 401", async () => {
    assert.equal((await postWebhook({ object: "whatsapp_business_account", entry: [] }, "yanlis_secret")).status, 401);
    const { config } = await import("../src/config.js");
    config.whatsapp.appSecret = "";
    try {
      const res = await fetch(`${baseUrl}/api/webhook/whatsapp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ object: "whatsapp_business_account", entry: [] }),
      });
      assert.equal(res.status, 401);
    } finally {
      config.whatsapp.appSecret = WA_APP_SECRET;
    }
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

    // Yalnızca bu webhook'tan sonra gelen mesajlara bakılır (önceki testlerden kalanlar karışmasın).
    const seenIds = new Set((await messagesOf("cmp_bogazici")).map((m) => m.id));
    const newMessages = async () => (await messagesOf("cmp_bogazici")).filter((m) => !seenIds.has(m.id));
    await postWebhook(waPayload("905553334455", { id: "wamid.IN.TEXT1", type: "text", text: { body: "Merhaba" } }));
    const help = await waitFor(async () =>
      (await newMessages()).find((m) => m.direction === "outbound" && /fotoğrafını/.test(m.text)),
    );
    // Gerçek gönderilen mesaj, gönderim sürerken bile hiçbir an "simulated" görünmez.
    assert.equal(help.delivery, "sent");
    const inbound = (await newMessages()).find((m) => m.text === "Merhaba");
    assert.equal(inbound.direction, "inbound");

    assert.equal((await api("GET", "/api/health")).status, 200);
  });

  test("Cloud API hatası → delivery failed; token yoksa → simulated (sunucu çökmez)", async () => {
    // Önceki testlerin WhatsApp kararları yeniden yüklenen ekstreye taşınır; temiz başlangıç için sıfırlanır.
    await api("POST", "/api/demo/reset");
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

  test("24 saat penceresi kapalı (131047): şablon tanımlıysa onaylı şablonla yeniden gönderilir, değilse anlaşılır hata", async () => {
    const zara = await txId("cmp_teknoyildiz", "ZARA");
    const { config } = await import("../src/config.js");

    graph.windowClosedNext = true;
    const noTemplate = await api("POST", `/api/reconciliation/${zara}/request-via-whatsapp`);
    assert.equal(noTemplate.json.message.delivery, "failed");
    assert.match(noTemplate.json.message.deliveryError, /WHATSAPP_TEMPLATE_NAME/);

    config.whatsapp.templateName = "belge_hatirlatma";
    try {
      graph.windowClosedNext = true;
      const before = graph.sent().length;
      const sent = await api("POST", `/api/reconciliation/${zara}/request-via-whatsapp`);
      assert.equal(sent.json.message.delivery, "sent");
      const [first, retry] = graph.sent().slice(before);
      assert.equal(first.type, "interactive");
      assert.equal(retry.type, "template");
      assert.equal(retry.template.name, "belge_hatirlatma");
      assert.equal(retry.template.language.code, "tr");
      const param = retry.template.components[0].parameters[0].text as string;
      assert.ok(param.length > 0 && !/[\n\t]| {5}/.test(param), "şablon değişkeni tek satır olmalı");
      assert.match(param, /ZARA/);
    } finally {
      config.whatsapp.templateName = "";
    }
  });

  test("yavaş Cloud API: gönderim sürerken mesaj 'simulated' görünmez, yanıt gelince 'sent' yazılır", async () => {
    const zara = await txId("cmp_teknoyildiz", "ZARA");
    const before = new Set((await messagesOf("cmp_teknoyildiz")).map((m) => m.id));
    graph.delayNextMs = 400;
    const pending = api("POST", `/api/reconciliation/${zara}/request-via-whatsapp`);

    // Gönderim sürerken simülatörün yapacağı gibi sohbeti yokla.
    const deadline = Date.now() + 250;
    while (Date.now() < deadline) {
      const fresh = (await messagesOf("cmp_teknoyildiz")).filter((m) => !before.has(m.id));
      assert.ok(fresh.every((m) => m.delivery !== "simulated"), "gerçek mesaj ara durumda 'simulated' görünmemeli");
      await new Promise((r) => setTimeout(r, 20));
    }

    const done = await pending;
    assert.equal(done.status, 200);
    assert.equal(done.json.message.delivery, "sent");
    assert.match(done.json.message.id, /^msg_\d+$/);
    const stored = (await messagesOf("cmp_teknoyildiz")).find((m) => m.id === done.json.message.id);
    assert.equal(stored.delivery, "sent");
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

// ---------------------------------------------------------------- muhasebe aktarımı

async function download(url: string) {
  const res = await fetch(baseUrl + url);
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, buf, text: buf.toString("utf8") };
}

/** Aktarım CSV'sini başlık → değer nesnelerine çevirir (seed değerlerinde ';' ve tırnak yok). */
function parseExportCsv(text: string): Array<Record<string, string>> {
  const [header, ...rows] = text.replace(/^\uFEFF/, "").trimEnd().split("\r\n").map((l) => l.split(";"));
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}
const trMoneyK = (s: string) => Math.round(Number(s.replace(",", ".")) * 100);

/** Fiş numarası başına Borç = Alacak; fiş sayısını döner. */
function assertCsvVouchersBalanced(rows: Array<Record<string, string>>): number {
  const totals = new Map<string, { d: number; c: number }>();
  for (const r of rows) {
    const t = totals.get(r["Fiş No"]) ?? { d: 0, c: 0 };
    t.d += trMoneyK(r["Borç"]);
    t.c += trMoneyK(r["Alacak"]);
    totals.set(r["Fiş No"], t);
  }
  for (const [no, t] of totals) {
    assert.ok(t.d > 0, `fiş ${no} boş olmamalı`);
    assert.equal(t.d, t.c, `fiş ${no}: Borç = Alacak olmalı`);
  }
  return totals.size;
}

describe("muhasebe aktarımı", () => {
  const receiptsOf = async (companyId: string, status: string) =>
    (await api("GET", `/api/receipts?companyId=${companyId}&status=${status}`)).json.receipts as any[];

  test("hazırlık: demo sıfırla", async () => {
    assert.equal((await api("POST", "/api/demo/reset")).status, 200);
  });

  test("luca_csv: yalnızca onaylı fişler, UTF-8 BOM, ';' ayraç, ondalık virgül, fiş bazında Borç = Alacak", async () => {
    const { status, headers, buf, text } = await download("/api/export?companyId=cmp_teknoyildiz&format=luca_csv");
    assert.equal(status, 200);
    assert.equal(headers.get("content-type"), "text/csv; charset=utf-8");
    assert.match(headers.get("content-disposition")!, /^attachment; filename="luca_cmp_teknoyildiz_\d{4}-\d{2}-\d{2}\.csv"$/);
    assert.equal(headers.get("cache-control"), "no-store");
    assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM");

    const rows = parseExportCsv(text);
    assert.deepEqual(Object.keys(rows[0]), [
      "Fiş No", "Fiş Tarihi", "Fiş Açıklama", "Hesap Kodu", "Evrak No", "Evrak Tarihi", "Detay Açıklama", "Borç", "Alacak", "Belge Türü",
    ]);
    const approved = await receiptsOf("cmp_teknoyildiz", "approved");
    assert.ok(approved.length > 0);
    assert.equal(rows.length, approved.reduce((s, r) => s + r.journalEntries.length, 0));
    assert.equal(assertCsvVouchersBalanced(rows), approved.length);
    for (const r of approved) assert.ok(rows.some((x) => x["Fiş Açıklama"].endsWith(`(${r.id})`)), r.id);
    assert.ok(!text.includes("(rcp_1001)"), "ön onaylı fiş varsayılan olarak aktarılmaz");
    assert.ok(rows.every((r) => /^\d{2}\.\d{2}\.\d{4}$/.test(r["Fiş Tarihi"]) && /^\d+,\d{2}$/.test(r["Borç"])));
  });

  test("includePreApproved=true: sözleşmedeki OPET fişi (rcp_1001) 770/191/689/309 satırlarıyla gelir", async () => {
    const { status, text } = await download("/api/export?companyId=cmp_teknoyildiz&format=luca_csv&includePreApproved=true");
    assert.equal(status, 200);
    const rows = parseExportCsv(text);
    const expected = [...(await receiptsOf("cmp_teknoyildiz", "approved")), ...(await receiptsOf("cmp_teknoyildiz", "pre_approved"))];
    assert.equal(assertCsvVouchersBalanced(rows), expected.length);

    const opet = rows.filter((r) => r["Fiş Açıklama"].endsWith("(rcp_1001)"));
    assert.deepEqual(
      opet.map((r) => [r["Hesap Kodu"], r["Borç"], r["Alacak"]]),
      [["770.01", "1400,00", "0,00"], ["191.20", "280,00", "0,00"], ["689.01", "720,00", "0,00"], ["309.01", "0,00", "2400,00"]],
    );
    assert.equal(opet[0]["Fiş Açıklama"], "OPET PETROLCULUK A.S. - ÖKC Fişi No 0042 (rcp_1001)");
    assert.equal(opet[0]["Fiş Tarihi"], "03.12.2026");
    assert.equal(opet[0]["Evrak No"], "0042");
    assert.equal(opet[0]["Belge Türü"], "ÖKC Fişi");
    assert.equal(opet[2]["Detay Açıklama"], "KKEG (Binek Araç %30 Matrah + KDV)");

    const dates = [...new Map(rows.map((r) => [r["Fiş No"], r["Fiş Tarihi"]])).values()].map((d) => d.split(".").reverse().join("-"));
    assert.deepEqual(dates, [...dates].sort(), "fişler tarih sırasında");
  });

  test("mikro_csv ve zirve_csv kendi sütun düzenleriyle, Borç = Alacak dengeli", async () => {
    const mikro = await download("/api/export?companyId=cmp_marmara&format=mikro_csv&includePreApproved=1");
    assert.equal(mikro.status, 200);
    assert.match(mikro.headers.get("content-disposition")!, /filename="mikro_cmp_marmara_[\d-]+\.csv"/);
    const mRows = parseExportCsv(mikro.text);
    assert.deepEqual(Object.keys(mRows[0]), [
      "Fiş Tarihi", "Fiş No", "Fiş Tipi", "Satır No", "Hesap Kodu", "Hesap Adı", "Açıklama", "Borç", "Alacak", "Belge No", "Belge Tarihi",
    ]);
    assert.ok(mRows.every((r) => r["Fiş Tipi"] === "Mahsup"));
    assert.ok(assertCsvVouchersBalanced(mRows) > 0);

    const zirve = await download("/api/export?companyId=cmp_marmara&format=zirve_csv");
    assert.equal(zirve.status, 200);
    const zRows = parseExportCsv(zirve.text);
    assert.deepEqual(Object.keys(zRows[0]), [
      "Tarih", "Fiş No", "Fiş Türü", "Hesap Kodu", "Hesap Adı", "Açıklama", "Borç", "Alacak", "Evrak No", "Evrak Tarihi", "Belge Türü",
    ]);
    assert.equal(assertCsvVouchersBalanced(zRows), (await receiptsOf("cmp_marmara", "approved")).length);
  });

  test("logo_xml: GL_VOUCHERS mahsup fişleri, TOTAL_DEBIT = TOTAL_CREDIT = satır toplamları", async () => {
    const { status, headers, text } = await download("/api/export?companyId=cmp_teknoyildiz&format=logo_xml&includePreApproved=true");
    assert.equal(status, 200);
    assert.equal(headers.get("content-type"), "application/xml; charset=utf-8");
    assert.match(headers.get("content-disposition")!, /filename="logo_cmp_teknoyildiz_[\d-]+\.xml"/);
    assert.match(text, /^<\?xml version="1\.0" encoding="UTF-8"\?>\r\n<GL_VOUCHERS>\r\n/);
    assert.match(text, /<\/GL_VOUCHERS>\r\n$/);

    const vouchers = [...text.matchAll(/<GL_VOUCHER DBOP="INS">([\s\S]*?)<\/GL_VOUCHER>/g)].map((m) => m[1]);
    const expected = (await receiptsOf("cmp_teknoyildiz", "approved")).length + (await receiptsOf("cmp_teknoyildiz", "pre_approved")).length;
    assert.equal(vouchers.length, expected);
    const sumTag = (xml: string, tag: string) =>
      [...xml.matchAll(new RegExp(`<${tag}>([\\d.]+)</${tag}>`, "g"))].reduce((s, m) => s + Math.round(Number(m[1]) * 100), 0);
    for (const v of vouchers) {
      assert.match(v, /<TYPE>4<\/TYPE>/);
      const totalDebit = sumTag(v, "TOTAL_DEBIT");
      assert.equal(totalDebit, sumTag(v, "TOTAL_CREDIT"));
      assert.equal(sumTag(v, "DEBIT"), totalDebit);
      assert.equal(sumTag(v, "CREDIT"), totalDebit);
    }

    const opet = vouchers.find((v) => v.includes("(rcp_1001)"))!;
    assert.match(opet, /<DATE>03\.12\.2026<\/DATE>/);
    assert.match(opet, /<TOTAL_DEBIT>2400\.00<\/TOTAL_DEBIT>/);
    assert.match(opet, /<GLACCODE>689\.01<\/GLACCODE>\r\n\s+<SIGN>0<\/SIGN>\r\n\s+<DEBIT>720\.00<\/DEBIT>/);
    assert.match(opet, /<GLACCODE>309\.01<\/GLACCODE>\r\n\s+<SIGN>1<\/SIGN>\r\n\s+<CREDIT>2400\.00<\/CREDIT>/);
  });

  test("işletme defteri: CSV'de Defter-Beyan kodları; Logo yevmiye XML'i 422", async () => {
    const csv = await download("/api/export?companyId=cmp_bogazici&format=luca_csv&includePreApproved=true");
    assert.equal(csv.status, 200);
    const rows = parseExportCsv(csv.text);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r["Hesap Kodu"].startsWith("DB.")), "işletme defterinde TDHP kodu olmamalı");
    assertCsvVouchersBalanced(rows);

    const xml = await download("/api/export?companyId=cmp_bogazici&format=logo_xml");
    assert.equal(xml.status, 422);
    const body = JSON.parse(xml.text);
    assert.equal(body.error, true);
    assert.match(body.message, /bilanço/);
  });

  test("müşavir onayı aktarıma yansır: onaylanan ön onaylı fiş varsayılan dosyaya girer", async () => {
    const before = await download("/api/export?companyId=cmp_teknoyildiz&format=zirve_csv");
    assert.ok(!before.text.includes("(rcp_1001)"));
    const approve = await api("POST", "/api/receipts/bulk-approve", { companyId: "cmp_teknoyildiz", receiptIds: ["rcp_1001"] });
    assert.equal(approve.json.approvedCount, 1);
    const after = await download("/api/export?companyId=cmp_teknoyildiz&format=zirve_csv");
    assert.ok(after.text.includes("(rcp_1001)"));
    assertCsvVouchersBalanced(parseExportCsv(after.text));
  });

  test("eski hatalı fiş durum değişmiş olsa da toplu onaya ve aktarıma girmez", async () => {
    const { db } = await import("../src/db.js");
    const { getReceipt } = await import("../src/repo.js");
    const invalidId = "rcp_1005";
    const changeState = db.prepare("UPDATE receipts SET status = ?, data = ? WHERE id = ?");
    const { status, data } = db.prepare("SELECT status, data FROM receipts WHERE id = ?").get(invalidId) as {
      status: string; data: string;
    };
    const balancedDraft = getReceipt("rcp_1001")!;

    try {
      changeState.run("approved", JSON.stringify(balancedDraft), invalidId);
      const approved = await download("/api/export?companyId=cmp_teknoyildiz&format=luca_csv");
      assert.equal(approved.status, 200);
      assert.ok(approved.text.includes("(rcp_1001)"));
      assert.ok(!approved.text.includes(`(${invalidId})`));

      changeState.run("pre_approved", JSON.stringify(balancedDraft), invalidId);
      const bulk = await api("POST", "/api/receipts/bulk-approve", {
        companyId: "cmp_teknoyildiz", receiptIds: [invalidId],
      });
      assert.equal(bulk.status, 200);
      assert.equal(bulk.json.approvedCount, 0);
      assert.equal(bulk.json.skipped[0]?.id, invalidId);
      const withPreApproved = await download("/api/export?companyId=cmp_teknoyildiz&format=luca_csv&includePreApproved=true");
      assert.equal(withPreApproved.status, 200);
      assert.ok(!withPreApproved.text.includes(`(${invalidId})`));
    } finally {
      changeState.run(status, data, invalidId);
    }
  });

  test("Borç ≠ Alacak, iki taraflı satır, boş liste, defter türü uyuşmazlığı → 422 (dosya üretilmez)", async () => {
    const { renderExport } = await import("../src/export.js");
    const { getCompanyProfile, getReceipt } = await import("../src/repo.js");
    const company = getCompanyProfile("cmp_teknoyildiz")!;
    const good = getReceipt("rcp_1001")!;
    const is422 = (pattern: RegExp) => (err: any) => err.status === 422 && pattern.test(err.message);

    const unbalanced = {
      ...good,
      id: "rcp_x1",
      journalEntries: good.journalEntries.map((e, i) => (i === 0 ? { ...e, debit: 1400.01 } : e)),
    };
    assert.throws(() => renderExport(company, "luca_csv", [good, unbalanced]), is422(/rcp_x1 \(Borç \(2400,01\) ≠ Alacak \(2400,00\)\)/));

    const bothSides = { ...good, id: "rcp_x2", journalEntries: [...good.journalEntries, { accountCode: "770.99", accountName: "x", debit: 5, credit: 5 }] };
    assert.throws(() => renderExport(company, "logo_xml", [bothSides]), is422(/rcp_x2 \(770\.99 satırı/));

    assert.throws(() => renderExport(company, "mikro_csv", []), is422(/onaylı fiş yok/));
    assert.throws(() => renderExport({ ...company, ledgerType: "isletme" }, "luca_csv", [good]), is422(/TDHP kodlarıyla analiz edilmiş/));
  });

  test("skipUnbalanced: sorunlu fiş atlanır, kalanlarla dosya üretilir; varsayılan yine 422 (EXPORT_UNBALANCED)", async () => {
    const { renderExport, EXPORT_UNBALANCED } = await import("../src/export.js");
    const { getCompanyProfile, getReceipt } = await import("../src/repo.js");
    const company = getCompanyProfile("cmp_teknoyildiz")!;
    const good = getReceipt("rcp_1001")!;
    const empty = { ...good, id: "rcp_x3", journalEntries: [] }; // ör. kayıtsız plaka: core yevmiye üretmedi
    const unbalanced = {
      ...good,
      id: "rcp_x4",
      journalEntries: good.journalEntries.map((e, i) => (i === 0 ? { ...e, debit: e.debit + 1 } : e)),
    };

    // Varsayılan: onaylı fiş habersizce düşmesin diye dosya üretilmez; hata kodu istemciye "atlayarak indir" önerdirir.
    assert.throws(
      () => renderExport(company, "luca_csv", [good, empty]),
      (err: any) => err.status === 422 && err.code === EXPORT_UNBALANCED && /rcp_x3 \(yevmiye satırı yok\)/.test(err.message),
    );

    for (const format of ["luca_csv", "logo_xml", "mikro_csv", "zirve_csv"] as const) {
      const file = renderExport(company, format, [good, empty, unbalanced], new Date(), { skipUnbalanced: true });
      const body = file.body.toString("utf8");
      assert.equal(file.voucherCount, 1, format);
      assert.deepEqual(file.skipped.map((s) => s.id), ["rcp_x3", "rcp_x4"], format);
      assert.ok(body.includes("rcp_1001"), format);
      assert.ok(!body.includes("rcp_x3") && !body.includes("rcp_x4"), format);
    }

    // Hiç geçerli fiş kalmıyorsa atlama seçeneğiyle de dosya üretilmez.
    assert.throws(
      () => renderExport(company, "luca_csv", [empty], new Date(), { skipUnbalanced: true }),
      (err: any) => err.status === 422 && err.code === EXPORT_UNBALANCED,
    );
    // Sorun yoksa hiçbir şey atlanmaz.
    assert.deepEqual(renderExport(company, "luca_csv", [good], new Date(), { skipUnbalanced: true }).skipped, []);
  });

  test("güvenlik: satıcı adı Excel'de formül olarak çalışmaz, XML kaçışı bozulmaz", async () => {
    const { renderExport } = await import("../src/export.js");
    const { getCompanyProfile, getReceipt } = await import("../src/repo.js");
    const company = getCompanyProfile("cmp_teknoyildiz")!;
    const evil = { ...getReceipt("rcp_1001")!, merchantName: '=HYPERLINK("http://x";"tikla")', receiptNo: "A&B <01>\r\nX" };

    const csv = renderExport(company, "luca_csv", [evil]).body.toString("utf8");
    assert.ok(csv.includes(`"'=HYPERLINK(""http://x"";""tikla"") - ÖKC Fişi No A&B <01> X (rcp_1001)"`));
    const cells = csv.split("\r\n").flatMap((line) => line.split(";"));
    assert.ok(cells.every((c) => !/^[=+\-@]/.test(c)), "hiçbir hücre formül karakteriyle başlamamalı");
    assert.equal(csv.trimEnd().split("\r\n").length, 1 + evil.journalEntries.length, "satır sonu enjeksiyonu yeni satır açmamalı");

    const xml = renderExport(company, "logo_xml", [evil]).body.toString("utf8");
    assert.ok(xml.includes("<DOC_NUMBER>A&amp;B &lt;01&gt; X</DOC_NUMBER>"));
    assert.ok(!xml.includes("<01>"));
    assert.ok(xml.includes("=HYPERLINK(&quot;http://x&quot;;&quot;tikla&quot;)"));
  });

  test("doğrulama: companyId yok 400, bilinmeyen şirket 404, geçersiz format 400", async () => {
    const cases: Array<[string, number]> = [
      ["/api/export?format=luca_csv", 400],
      ["/api/export?companyId=cmp_yok&format=luca_csv", 404],
      ["/api/export?companyId=cmp_teknoyildiz", 400],
      ["/api/export?companyId=cmp_teknoyildiz&format=excel", 400],
    ];
    for (const [url, code] of cases) {
      const res = await download(url);
      assert.equal(res.status, code, url);
      assert.equal(JSON.parse(res.text).error, true);
    }
  });

  test("period=YYYY-AA: yalnız o ayın belgeleri aktarılır; geçersiz dönem 400, belgesiz dönem 422", async () => {
    const all = await download("/api/export?companyId=cmp_teknoyildiz&format=luca_csv");
    const december = await download("/api/export?companyId=cmp_teknoyildiz&format=luca_csv&period=2026-12");
    assert.equal(december.status, 200);
    assert.equal(parseExportCsv(december.text).length, parseExportCsv(all.text).length, "seed fişlerinin hepsi Aralık 2026");
    const november = await download("/api/export?companyId=cmp_teknoyildiz&format=luca_csv&period=2026-11");
    assert.equal(november.status, 422);
    for (const bad of ["2026-13", "2026-1", "aralik"]) {
      assert.equal((await download(`/api/export?companyId=cmp_teknoyildiz&format=luca_csv&period=${bad}`)).status, 400, bad);
    }
  });
});

// ---------------------------------------------------------------- Muse eşzamanlılık sınırlayıcısı (#18)

describe("Muse eşzamanlılık sınırlayıcısı", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  test("aynı anda en fazla max görev; fazlası FIFO sırasıyla başlar", async () => {
    const { ConcurrencyLimiter } = await import("../src/core/limiter.js");
    const limiter = new ConcurrencyLimiter(2, 5000);
    let running = 0;
    let peak = 0;
    const started: number[] = [];
    const task = (i: number) => async () => {
      started.push(i);
      running++;
      peak = Math.max(peak, running);
      await sleep(30);
      running--;
      return i;
    };
    const results = await Promise.all([0, 1, 2, 3, 4].map((i) => limiter.run(task(i))));
    assert.deepEqual(results, [0, 1, 2, 3, 4]);
    assert.equal(peak, 2);
    assert.deepEqual(started, [0, 1, 2, 3, 4], "bekleyenler geliş sırasıyla başlamalı");
    assert.deepEqual(limiter.stats, { active: 0, waiting: 0 });
  });

  test("sırada süre aşılırsa 503 + Türkçe mesaj; hata veren görev slotu bırakır", async () => {
    const { ConcurrencyLimiter } = await import("../src/core/limiter.js");
    const limiter = new ConcurrencyLimiter(1, 50);
    const long = limiter.run(() => sleep(200));
    await assert.rejects(limiter.run(async () => "geç"), (err: any) => err.status === 503 && /sırada/.test(err.message));
    assert.deepEqual(limiter.stats, { active: 1, waiting: 0 }, "süresi dolan istek sıradan çıkarılmalı");
    await long;

    await assert.rejects(limiter.run(async () => { throw new Error("Muse hatası"); }), /Muse hatası/);
    assert.equal(await limiter.run(async () => "devam"), "devam");
    assert.deepEqual(limiter.stats, { active: 0, waiting: 0 });
  });
});

// ---------------------------------------------------------------- karar geri alma (#23)

describe("karar geri alma (#23)", () => {
  const receipt = async (id: string) => {
    const { json } = await api("GET", "/api/receipts?status=all");
    return json.receipts.find((r: any) => r.id === id);
  };
  const undo = (id: string) => api("POST", `/api/receipts/${id}/undo-decision`);
  const company = async (id: string) => (await api("GET", "/api/companies")).json.companies.find((c: any) => c.id === id);

  test("hazırlık: demo sıfırla", async () => {
    assert.equal((await api("POST", "/api/demo/reset")).status, 200);
  });

  test("ön onaylı fiş → onayla → geri al → pre_approved, not ve tarih boş; sayaçlar eski haline döner", async () => {
    const before = await receipt("rcp_1001");
    const countsBefore = await company("cmp_teknoyildiz");
    await api("PATCH", "/api/receipts/rcp_1001/decision", { decision: "approved", accountantNote: "kontrol edildi" });
    assert.equal((await company("cmp_teknoyildiz")).counts.approved, countsBefore.counts.approved + 1);

    const { status, json } = await undo("rcp_1001");
    assert.equal(status, 200);
    assert.equal(json.id, "rcp_1001");
    assert.equal(json.status, "pre_approved");
    assert.equal(json.accountantNote, null);
    assert.equal(json.decidedAt, null);
    assert.deepEqual(json.journalEntries, before.journalEntries);

    const after = await company("cmp_teknoyildiz");
    assert.deepEqual(after.counts, countsBefore.counts);
    assert.equal(after.kdvClosingPercent, countsBefore.kdvClosingPercent);
  });

  test("binek araç fişi → KKEG Yap → geri al → yevmiye %70/%30 ilk haline döner, Borç = Alacak", async () => {
    const before = await receipt("rcp_1001");
    const kkeg = await api("PATCH", "/api/receipts/rcp_1001/decision", { decision: "approved", overrideKkeg: true });
    assert.equal(kkeg.json.kkegTotal, 2400);
    assert.ok(kkeg.json.journalEntries.every((e: any) => e.debit === 0 || e.accountCode.startsWith("689")));

    const { json } = await undo("rcp_1001");
    assert.equal(json.status, "pre_approved");
    assert.equal(json.kkegTotal, 720);
    assert.equal(json.deductibleExpense, 1400);
    assert.deepEqual(json.journalEntries, before.journalEntries);
    assert.deepEqual(json.lineItems, before.lineItems);
    assert.ok(!json.flags.some((f: any) => f.code === "ACCOUNTANT_KKEG_OVERRIDE"));
    assertBalanced(json.journalEntries);
  });

  test("reddet → geri al → önceki durum (needs_review ve invalid)", async () => {
    await api("PATCH", "/api/receipts/rcp_1007/decision", { decision: "rejected" });
    assert.equal((await undo("rcp_1007")).json.status, "needs_review");

    const rej = await api("PATCH", "/api/receipts/rcp_1005/decision", { decision: "rejected" });
    assert.equal(rej.status, 200);
    assert.equal((await undo("rcp_1005")).json.status, "invalid");
  });

  test("ardışık kararlarda (onay → ret) geri alma ilk karardan önceki hale döner; ikinci geri alma 409", async () => {
    await api("PATCH", "/api/receipts/rcp_1002/decision", { decision: "approved" });
    await api("PATCH", "/api/receipts/rcp_1002/decision", { decision: "rejected" });
    assert.equal((await undo("rcp_1002")).json.status, "pre_approved");
    assert.equal((await undo("rcp_1002")).status, 409);
  });

  test("karar verilmemiş fiş → 409; olmayan fiş → 404 (mevcut hata biçimi)", async () => {
    const none = await undo("rcp_1004");
    assert.equal(none.status, 409);
    assert.deepEqual(none.json, { error: true, message: "Bu fişte geri alınacak bir karar yok." });

    const missing = await undo("rcp_9999");
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error, true);
  });

  test("toplu onay → tek fişi geri al → yalnızca o fiş döner", async () => {
    const bulk = await api("POST", "/api/receipts/bulk-approve", { companyId: "cmp_teknoyildiz", receiptIds: ["rcp_1001", "rcp_1002", "rcp_1004"] });
    assert.equal(bulk.json.approvedCount, 3);

    assert.equal((await undo("rcp_1002")).json.status, "pre_approved");
    assert.equal((await receipt("rcp_1001")).status, "approved");
    assert.equal((await receipt("rcp_1004")).status, "approved");
    assert.equal((await receipt("rcp_1002")).decidedAt, null);
  });

  test("bu özellikten önce verilmiş karar (seed, anlık görüntü yok) motorun ilk analizine döner", async () => {
    const seeded = await receipt("rcp_1003");
    assert.equal(seeded.status, "approved");
    const { json } = await undo("rcp_1003");
    assert.equal(json.status, "pre_approved");
    assert.equal(json.decidedAt, null);
    assert.deepEqual(json.journalEntries, seeded.journalEntries);
  });

  test("geri alınan ret mutabakata yansır: fiş ekstre satırıyla yeniden eşleşir", async () => {
    await api("POST", "/api/demo/reset");
    await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    const opet = async () =>
      (await api("GET", "/api/reconciliation?companyId=cmp_teknoyildiz")).json.transactions.find((t: any) => t.description.includes("OPET"));
    assert.equal((await opet()).reconciliationStatus, "matched");

    await api("PATCH", "/api/receipts/rcp_1001/decision", { decision: "rejected" });
    assert.equal((await opet()).reconciliationStatus, "missing_receipt");
    await undo("rcp_1001");
    assert.equal((await opet()).reconciliationStatus, "matched");
  });
});

describe("KKEG Yap: tutarı okunamayan satır / satırsız belge", () => {
  const load = async () => {
    const { applyFullKkeg } = await import("../src/core/journal.js");
    const { json } = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz");
    return { applyFullKkeg, base: { ...json.receipts[0], paymentMethod: "cash", cardLast4: null, journalEntries: [] } };
  };
  // Core, KDV oranını okuyamadığı ve toplamları doğrulayamadığı satırı net = KDV = 0 ile döner.
  const unreadLine = {
    description: "OKUNAMAYAN KALEM",
    quantity: 1,
    netAmount: 0,
    vatRate: null as unknown as number,
    vatAmount: 0,
    grossAmount: 850.5,
    category: "other" as const,
    isKkeg: false,
    kkegRatio: 0,
    reason: "",
  };
  const rows = (entries: Array<{ accountCode: string; debit: number; credit: number }>) =>
    entries.map((e) => [e.accountCode, e.debit, e.credit]);

  test("bilanço: net = KDV = 0 satırda 689'a brüt tutar gider, kayıt dengeli; satır verisi değişmez", async () => {
    const { applyFullKkeg, base } = await load();
    const r = applyFullKkeg({ ...base, lineItems: [unreadLine] }, "bilanco", []);
    assert.deepEqual(rows(r.journalEntries), [
      ["689.02", 850.5, 0],
      ["100.01", 0, 850.5],
    ]);
    assertBalanced(r.journalEntries);
    assert.equal(r.kkegTotal, 850.5);
    assert.equal(r.lineItems[0].netAmount, 0);
    assert.equal(r.lineItems[0].kkegRatio, 1);
  });

  test("işletme: satırı olmayan belgede belge toplamı DB.KKEG'ye gider", async () => {
    const { applyFullKkeg, base } = await load();
    const r = applyFullKkeg({ ...base, lineItems: [], grandTotal: 120 }, "isletme", []);
    assert.deepEqual(rows(r.journalEntries), [
      ["DB.KKEG", 120, 0],
      ["DB.ODEME", 0, 120],
    ]);
    assert.equal(r.lineItems.length, 0);
  });

  test("ne satır tutarı ne belge toplamı varsa yevmiye boş kalır (tutar uydurulmaz)", async () => {
    const { applyFullKkeg, base } = await load();
    const r = applyFullKkeg({ ...base, lineItems: [{ ...unreadLine, grossAmount: 0 }], grandTotal: 0 }, "bilanco", []);
    assert.deepEqual(r.journalEntries, []);
    assert.equal(r.kkegTotal, 0);
  });
});

describe("seed: #15 alanları ve okunamayan belge", () => {
  test("rcp_1003 (e-Arşiv) karekoddan okunmuş görünür: extractionMethod qr, aiUsage null", async () => {
    const { json } = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz");
    const r = json.receipts.find((x: any) => x.id === "rcp_1003");
    assert.equal(r.documentType, "e_arsiv");
    assert.equal(r.extractionMethod, "qr");
    assert.equal(r.aiUsage, null);
    // Diğer seed fişleri bu alanları taşımaz (isteğe bağlı alan; eski istemciler kırılmaz).
    assert.ok(json.receipts.filter((x: any) => x.id !== "rcp_1003").every((x: any) => !("extractionMethod" in x)));
  });

  test("rcp_1022 (bulanık fiş) satıcı adı boş kalmaz, yine Hatalı", async () => {
    const { json } = await api("GET", "/api/receipts?companyId=cmp_bogazici");
    const r = json.receipts.find((x: any) => x.id === "rcp_1022");
    assert.equal(r.merchantName, "Okunamayan belge");
    assert.equal(r.status, "invalid");
  });
});

// ---------------------------------------------------------------- e-Fatura XML ve WhatsApp'tan gelen belgeler (yol haritası 1.1 + 1.3)

/** Sentetik UBL-TR e-Fatura (uydurma VKN'ler; alıcı Teknoyıldız'ın seed VKN'si). */
function ublInvoice(no: string, lines: Array<[name: string, net: string, vat: string, rate: string]>, opts: { profile?: string; buyer?: string } = {}) {
  const sum = (i: 1 | 2) => lines.reduce((t, l) => t + Number(l[i]), 0);
  const total = (sum(1) + sum(2)).toFixed(2);
  const sub = (net: string, vat: string, rate: string) =>
    `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">${net}</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">${vat}</cbc:TaxAmount><cbc:Percent>${rate}</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:ProfileID>${opts.profile ?? "TICARIFATURA"}</cbc:ProfileID><cbc:ID>${no}</cbc:ID><cbc:UUID>0b7c6f1e-2a3b-4c5d-8e9f-${no.slice(-12).padStart(12, "0")}</cbc:UUID>
<cbc:IssueDate>2026-11-18</cbc:IssueDate><cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1111111111</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Örnek Kırtasiye Ltd.</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">${opts.buyer ?? "8360123456"}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingCustomerParty>
<cac:PaymentMeans><cbc:PaymentMeansCode>42</cbc:PaymentMeansCode></cac:PaymentMeans>
<cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${sum(2).toFixed(2)}</cbc:TaxAmount>${lines.map((l) => sub(l[1], l[2], l[3])).join("")}</cac:TaxTotal>
<cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="TRY">${sum(1).toFixed(2)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="TRY">${total}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="TRY">${total}</cbc:PayableAmount></cac:LegalMonetaryTotal>
${lines.map((l, i) => `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="TRY">${l[1]}</cbc:LineExtensionAmount><cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${l[2]}</cbc:TaxAmount>${sub(l[1], l[2], l[3])}</cac:TaxTotal><cac:Item><cbc:Name>${l[0]}</cbc:Name></cac:Item></cac:InvoiceLine>`).join("")}
</Invoice>`;
}

async function simulateDocument(companyId: string, data: Buffer | string, name: string) {
  const form = new FormData();
  form.append("companyId", companyId);
  form.append("file", new Blob([typeof data === "string" ? data : new Uint8Array(data)]), name);
  const res = await fetch(`${baseUrl}/api/whatsapp/simulate-document`, { method: "POST", body: form });
  return { status: res.status, json: (await res.json()) as any };
}

describe("e-Fatura XML ve WhatsApp belge yönlendirme", () => {
  test("web yüklemesi: e-Fatura XML yapay zekâsız okunur, SVG önizleme üretilir, aynı dosya ikinci kez mükerrer", async () => {
    const xml = ublInvoice("KRT2026000000101", [["A4 Fotokopi Kağıdı", "1000.00", "200.00", "20"], ["Toner kartuş", "500.00", "100.00", "20"]]);
    const { status, json } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: Buffer.from(xml), name: "fatura.xml", type: "application/xml" });
    assert.equal(status, 200);
    assert.equal(json.extractionMethod, "xml");
    assert.equal(json.aiUsage, null);
    assert.equal(json.documentType, "fatura");
    assert.equal(json.merchantName, "Örnek Kırtasiye Ltd.");
    assert.equal(json.grandTotal, 1800);
    assert.equal(json.deductibleVat, 300);
    assert.deepEqual(json.lineItems.map((l: any) => l.category), ["office_supply", "office_supply"]);
    assert.ok(json.journalEntries.some((e: any) => e.accountCode === "102"), "PaymentMeansCode 42 → 102 Bankalar");
    assert.match(json.imageUrl, /\.svg$/);
    const svg = await fetch(baseUrl + json.imageUrl);
    assert.equal(svg.headers.get("content-type"), "image/svg+xml");
    assert.match(svg.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    const svgText = await svg.text();
    assert.match(svgText, /Örnek Kırtasiye Ltd\./);
    assert.doesNotMatch(svgText, /<script/i);

    const again = await analyze({ companyId: "cmp_teknoyildiz" }, { data: Buffer.from(xml), name: "fatura.xml", type: "application/xml" });
    assert.equal(again.json.status, "invalid");
    assert.ok(again.json.flags.some((f: any) => f.code === "DUPLICATE_RECEIPT"));
  });

  test("web yüklemesi: ZIP paketindeki e-Faturalar ayrı kayıt olur; okunamayan dosya uyarı olarak listelenir", async () => {
    const { createZip } = await import("../src/zipWriter.js");
    const zip = createZip([
      { name: "faturalar/KRT2026000000201.xml", data: ublInvoice("KRT2026000000201", [["Klasör", "100.00", "20.00", "20"]]) },
      { name: "faturalar/KRT2026000000202.xml", data: ublInvoice("KRT2026000000202", [["Kalem", "50.00", "10.00", "20"]], { profile: "EARSIVFATURA" }) },
      { name: "faturalar/bozuk.xml", data: '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><cbc:ID>1</Invoice>' },
      { name: "faturalar/general.xslt", data: "<xsl:stylesheet/>" },
    ]);
    const { status, json } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: zip, name: "paket.zip", type: "application/zip" });
    assert.equal(status, 200);
    const all = [json, ...(json.additionalReceipts ?? [])];
    assert.equal(all.length, 2);
    assert.deepEqual(all.map((r: any) => r.documentType).sort(), ["e_arsiv", "fatura"]);
    assert.ok(json.flags.some((f: any) => f.code === "EINVOICE_FILES_SKIPPED" && /bozuk\.xml/.test(f.message)));
  });

  test("web yüklemesi: e-Fatura olmayan XML ve dövizli fatura → 415 anlaşılır mesaj", async () => {
    const other = await analyze({ companyId: "cmp_teknoyildiz" }, { data: Buffer.from("<root><a>1</a></root>"), name: "x.xml", type: "application/xml" });
    assert.equal(other.status, 415);
    const usd = ublInvoice("KRT2026000000301", [["Lisans", "10.00", "2.00", "20"]]).replace("<cbc:DocumentCurrencyCode>TRY", "<cbc:DocumentCurrencyCode>USD");
    const res = await analyze({ companyId: "cmp_teknoyildiz" }, { data: Buffer.from(usd), name: "usd.xml", type: "application/xml" });
    assert.equal(res.status, 415);
    assert.match(res.json.message, /Dövizli fatura/);
  });

  test("simülatör: Excel ekstre WhatsApp'tan gelince ekstre olarak işlenir ve mükellefe özet gider", async () => {
    await api("POST", "/api/demo/reset");
    const xlsx = fs.readFileSync(path.join(__dirname, "fixtures", "ekstre-ornek.xlsx"));
    const { status, json } = await simulateDocument("cmp_teknoyildiz", xlsx, "Hesap Özeti.xlsx");
    assert.equal(status, 200);
    assert.equal(json.kind, "statement");
    assert.match(json.statementId, /^stm_/);
    assert.match(json.replies.at(-1).text, /Ekstreniz alındı: \d+ hareket okundu/);
    const rec = await reconciliation("cmp_teknoyildiz");
    assert.equal(rec.statement.id, json.statementId);
    assert.equal(rec.statement.format, "excel");
    const inbound = (await messagesOf("cmp_teknoyildiz")).filter((m: any) => m.direction === "inbound").at(-1);
    assert.deepEqual([inbound.text, inbound.delivery], ["📊 Ekstre: Hesap Özeti.xlsx", "simulated"]);
    await api("POST", "/api/demo/reset");
  });

  test("simülatör: CSV ekstre, e-Fatura ve desteklenmeyen dosya içeriğe göre ayrılır", async () => {
    await api("POST", "/api/demo/reset");
    const csv = "Tarih;Açıklama;Tutar\n03.11.2026;ORNEK MARKET;150,00\n05.11.2026;ORNEK KAFE;80,00\n";
    const st = await simulateDocument("cmp_teknoyildiz", csv, "ekstre.txt");
    assert.equal(st.json.kind, "statement");

    const inv = await simulateDocument("cmp_teknoyildiz", ublInvoice("KRT2026000000401", [["Zımba", "40.00", "8.00", "20"]]), "fatura.xml");
    assert.equal(inv.json.kind, "einvoice");
    assert.equal(inv.json.receipts[0].source, "whatsapp_simulator");
    const msg = (await messagesOf("cmp_teknoyildiz")).find((m: any) => m.receiptId === inv.json.receipts[0].id && m.direction === "inbound");
    assert.equal(msg.text, "🧾 e-Fatura: fatura.xml");

    const bad = await simulateDocument("cmp_teknoyildiz", Buffer.from([1, 2, 3, 4, 5]), "x.bin");
    assert.equal(bad.status, 200);
    assert.deepEqual([bad.json.ok, bad.json.kind], [false, "unsupported"]);
    assert.match(bad.json.replies[0].text, /dosya türü okunamadı/);
    await api("POST", "/api/demo/reset");
  });

  test("webhook: WhatsApp'tan 'document' olarak gelen e-Fatura indirilip işlenir", async () => {
    graph.media.set("MEDIAXML1", Buffer.from(ublInvoice("KRT2026000000501", [["Kırtasiye seti", "300.00", "60.00", "20"]], { buyer: "6120987654" })));
    const res = await postWebhook(
      waPayload("905552223344", {
        id: "wamid.IN.DOC1",
        type: "document",
        document: { id: "MEDIAXML1", mime_type: "application/xml", filename: "KRT2026000000501.xml" },
      }),
    );
    assert.equal(res.status, 200);
    const inbound = await waitFor(async () =>
      (await messagesOf("cmp_marmara")).find((m: any) => m.direction === "inbound" && m.text === "🧾 e-Fatura: KRT2026000000501.xml" && m.receiptId),
    );
    const receipt = (await api("GET", "/api/receipts?companyId=cmp_marmara")).json.receipts.find((r: any) => r.id === inbound.receiptId);
    assert.deepEqual([receipt.source, receipt.extractionMethod, receipt.grandTotal], ["whatsapp", "xml", 360]);
  });
});

// ---------------------------------------------------------------- birden çok WhatsApp numarası (yol haritası 1.2)

describe("mükellefe birden çok WhatsApp numarası", () => {
  test("whatsappPhones listesi kaydedilir; ilk numara ana numara olur, whatsappPhone yalnız ana numarayı değiştirir", async () => {
    const created = await api("POST", "/api/companies", {
      name: "Numara Deneme Ltd.",
      vkn: "5556667778",
      naceCode: "46.90",
      ledgerType: "bilanco",
      whatsappPhones: [{ phone: "0532 111 22 33", label: "Kurucu" }, "05321112244", { phone: "+905321112233", label: "tekrar" }],
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.company.whatsappPhone, "+905321112233");
    assert.deepEqual(created.json.company.whatsappPhones, [
      { phone: "+905321112233", label: "Kurucu" },
      { phone: "+905321112244", label: null },
    ]);

    const updated = await api("POST", "/api/companies", { vkn: "5556667778", whatsappPhone: "05321112299" });
    assert.equal(updated.json.company.whatsappPhone, "+905321112299");
    assert.deepEqual(updated.json.company.whatsappPhones.map((p: any) => p.phone), ["+905321112299", "+905321112244"]);

    const bad = await api("POST", "/api/companies", { vkn: "5556667778", whatsappPhones: [{ phone: "abc" }] });
    assert.equal(bad.status, 400);
    const tooMany = await api("POST", "/api/companies", {
      vkn: "5556667778",
      whatsappPhones: Array.from({ length: 11 }, (_, i) => `+90532111${1000 + i}`),
    });
    assert.equal(tooMany.status, 400);
  });

  test("webhook: ikinci numaradan (Şoför) gelen fiş mükellefe işlenir, yanıt gönderen numaraya gider", async () => {
    await api("POST", "/api/demo/reset");
    const company = (await api("GET", "/api/companies")).json.companies.find((c: any) => c.id === "cmp_teknoyildiz");
    assert.deepEqual(company.whatsappPhones.map((p: any) => p.label), ["Kurucu ortak", "Şoför"]);

    graph.media.set("MEDIASOFOR1", uniquePng());
    const res = await postWebhook(
      waPayload("905551119988", { id: "wamid.IN.SOFOR1", type: "image", image: { id: "MEDIASOFOR1", mime_type: "image/png", caption: "akaryakıt" } }),
    );
    assert.equal(res.status, 200);
    const inbound = await waitFor(async () =>
      (await messagesOf("cmp_teknoyildiz")).find((m: any) => m.direction === "inbound" && m.receiptId && m.senderLabel === "Şoför"),
    );
    assert.equal(inbound.text, "📷 akaryakıt");
    await waitFor(async () => graph.sent().some((b: any) => b.to === "905551119988"));
    assert.ok(!graph.sent().slice(-1).some((b: any) => b.to === "905551112233"), "yanıt ana numaraya değil şoföre gitti");
    await api("POST", "/api/demo/reset");
  });
});

// ---------------------------------------------------------------- büroya özel Excel çıktısı (yol haritası 1.4)

describe("Excel (.xlsx) çıktısı", () => {
  test("format=excel_xlsx: Özet, Belgeler, Satırlar, Yevmiye sayfaları; yevmiye dengeli; metin hücreleri formül olmaz", async () => {
    await api("POST", "/api/demo/reset");
    const res = await fetch(`${baseUrl}/api/export?companyId=cmp_teknoyildiz&format=excel_xlsx&includePreApproved=true`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.match(res.headers.get("content-disposition") ?? "", /belgeler_cmp_teknoyildiz_\d{4}-\d{2}-\d{2}\.xlsx/);
    const buf = Buffer.from(await res.arrayBuffer());

    const { readSpreadsheet } = await import("../src/spreadsheet.js");
    const sheets = readSpreadsheet(buf);
    assert.deepEqual(sheets.map((s) => s.name), ["Özet", "Belgeler", "Satırlar", "Yevmiye"]);
    const [summary, documents, lines, journal] = sheets;
    assert.equal(summary.rows.find((r) => r[0] === "Mükellef")?.[1], "TeknoYıldız Yazılım Ltd. Şti.");
    assert.ok(summary.rows.some((r) => r[0] === "KDV oranı"));
    assert.equal(documents.rows[0][0], "Tarih");
    assert.equal(documents.rows.at(-1)?.[0], "TOPLAM");
    assert.match(documents.rows[1][0], /^\d{2}\.\d{2}\.\d{4}$/, "tarih hücresi gerçek Excel tarihi");
    assert.ok(lines.rows.length > documents.rows.length - 2, "her belgenin satırları ayrı");

    const num = (v: string) => Number(v || 0);
    const debit = journal.rows.slice(1).reduce((t, r) => t + Math.round(num(r[5]) * 100), 0);
    const credit = journal.rows.slice(1).reduce((t, r) => t + Math.round(num(r[6]) * 100), 0);
    assert.ok(debit > 0);
    assert.equal(debit, credit);

    // Ham XML: satıcı adları inline string, hiçbir hücrede formül yok.
    const { unzipEntries } = await import("../src/spreadsheet.js");
    const sheetXml = unzipEntries(buf).get("xl/worksheets/sheet2.xml")!().toString("utf8");
    assert.ok(!sheetXml.includes("<f>"));
    assert.ok(sheetXml.includes('t="inlineStr"'));
  });

  test("işletme defterinde de üretilir; aktarılacak belge yoksa 422", async () => {
    const ok = await fetch(`${baseUrl}/api/export?companyId=cmp_bogazici&format=excel_xlsx&includePreApproved=true`);
    assert.equal(ok.status, 200);
    const created = await api("POST", "/api/companies", { name: "Boş Mükellef", vkn: "9998887776", naceCode: "62.01", ledgerType: "bilanco" });
    const empty = await fetch(`${baseUrl}/api/export?companyId=${created.json.company.id}&format=excel_xlsx`);
    assert.equal(empty.status, 422);
  });
});

describe("simülatör: gönderen numara", () => {
  test("senderPhone mükellefin numarasıysa gelen mesajda etiketi görünür; tanımsız numara 400", async () => {
    await api("POST", "/api/demo/reset");
    const form = new FormData();
    form.append("companyId", "cmp_teknoyildiz");
    form.append("senderPhone", "+90 555 111 99 88");
    form.append("file", new Blob([ublInvoice("KRT2026000000601", [["Kalem", "10.00", "2.00", "20"]])]), "f.xml");
    const res = await fetch(`${baseUrl}/api/whatsapp/simulate-document`, { method: "POST", body: form });
    assert.equal(res.status, 200);
    const inbound = (await messagesOf("cmp_teknoyildiz")).filter((m: any) => m.direction === "inbound").at(-1);
    assert.equal(inbound.senderLabel, "Şoför");

    const bad = new FormData();
    bad.append("companyId", "cmp_teknoyildiz");
    bad.append("senderPhone", "+905000000000");
    bad.append("file", new Blob(["x"]), "f.txt");
    assert.equal((await fetch(`${baseUrl}/api/whatsapp/simulate-document`, { method: "POST", body: bad })).status, 400);
    await api("POST", "/api/demo/reset");
  });
});

// ---------------------------------------------------------------- hatırlatma önerileri (yol haritası 2.1)

describe("hatırlatma önerileri", () => {
  const remindersOf = async (companyId: string) => (await api("GET", `/api/reminders?companyId=${companyId}`)).json;
  const kindOf = (json: any, kind: string) => json.suggestions.find((s: any) => s.kind === kind);

  test("ekstre yokken kart ekstresi, ekstre gelince eksik belge önerilir; tek tıkla ana numaraya gider ve tekrar önerilmez", async () => {
    await api("POST", "/api/demo/reset");
    let json = await remindersOf("cmp_teknoyildiz");
    assert.match(json.kdvDueDate, /^\d{4}-\d{2}-28$/);
    const stmt = kindOf(json, "statement_missing");
    assert.ok(stmt, JSON.stringify(json.suggestions));
    assert.equal(stmt.canSend, true);
    assert.match(stmt.message, /…4821/);
    assert.equal(kindOf(json, "missing_receipts"), undefined);

    await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    json = await remindersOf("cmp_teknoyildiz");
    assert.equal(kindOf(json, "statement_missing"), undefined, "ekstre geldi");
    const missing = kindOf(json, "missing_receipts");
    assert.equal(missing.priority, "high");
    assert.equal(missing.transactionIds.length, 2);
    assert.equal(missing.message.split("\n").filter((l: string) => l.startsWith("• ")).length, 2);

    const before = graph.sent().length;
    const sent = await api("POST", "/api/reminders/send", { companyId: "cmp_teknoyildiz", kind: "missing_receipts" });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    assert.equal(sent.json.ok, true);
    assert.equal(sent.json.message.text, missing.message);
    assert.equal(sent.json.message.delivery, "sent");
    const out = graph.sent().slice(before);
    assert.equal(out.length, 1);
    assert.equal(out[0].to, "905551112233", "hatırlatma ana numaraya gider");
    assert.equal(kindOf(sent.json, "missing_receipts"), undefined, "aynı hatırlatma birkaç gün tekrar önerilmez");

    const again = await api("POST", "/api/reminders/send", { companyId: "cmp_teknoyildiz", kind: "missing_receipts" });
    assert.equal(again.status, 409);
  });

  test("tek satır için istenen belge tekrar sorulmaz; müşavir mesajı değiştirebilir; doğrulama", async () => {
    await api("POST", "/api/demo/reset");
    const up = await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    const tx = up.json.transactions.find((t: any) => t.reconciliationStatus === "missing_receipt");
    await api("POST", `/api/reconciliation/${tx.id}/request-via-whatsapp`);
    const missing = kindOf(await remindersOf("cmp_teknoyildiz"), "missing_receipts");
    assert.equal(missing.transactionIds.length, 1);
    assert.ok(!missing.transactionIds.includes(tx.id));
    assert.match(missing.reason, /1 tanesi son 3 günde zaten soruldu/);

    const custom = await api("POST", "/api/reminders/send", { companyId: "cmp_teknoyildiz", kind: "missing_receipts", text: "  Kendi mesajım  " });
    assert.equal(custom.json.message.text, "Kendi mesajım");

    assert.equal((await api("POST", "/api/reminders/send", { companyId: "cmp_teknoyildiz", kind: "bilinmeyen" })).status, 400);
    assert.equal((await api("POST", "/api/reminders/send", { kind: "no_documents" })).status, 400);
    assert.equal((await api("POST", "/api/reminders/send", { companyId: "cmp_yok", kind: "no_documents" })).status, 404);
    assert.equal((await api("GET", "/api/reminders?companyId=cmp_yok")).status, 404);
    assert.equal((await api("POST", "/api/reminders/send", { companyId: "cmp_teknoyildiz", kind: "statement_missing", text: "   " })).status, 409, "öneri artık yok");
  });

  test("numarası olmayan yeni mükellef: öneri görünür ama gönderilemez", async () => {
    await api("POST", "/api/companies", { name: "Numarasız Ltd.", vkn: "7778889990", naceCode: "47.11", ledgerType: "isletme", companyCardLast4: ["1111"] });
    const company = (await api("GET", "/api/companies")).json.companies.find((c: any) => c.vkn === "7778889990");
    const json = await remindersOf(company.id);
    const noDocs = kindOf(json, "no_documents");
    assert.equal(noDocs.title, "Henüz hiç belge gelmedi");
    assert.equal(noDocs.canSend, false);
    assert.match(noDocs.blockedReason, /numarası kayıtlı değil/);
    assert.ok(kindOf(json, "statement_missing"));
    const res = await api("POST", "/api/reminders/send", { companyId: company.id, kind: "no_documents" });
    assert.equal(res.status, 409);
    const all = (await api("GET", "/api/reminders")).json.suggestions;
    assert.ok(all.some((s: any) => s.companyId === company.id), "tüm mükelleflerin önerileri listelenir");
    const ranks = all.map((s: any) => ({ high: 0, medium: 1, low: 2 })[s.priority as "high"]);
    assert.deepEqual(ranks, [...ranks].sort((a: number, b: number) => a - b), "öncelik sırası");
    await api("POST", "/api/demo/reset");
  });
});

// ---------------------------------------------------------------- mükellef özeti (yol haritası 2.2)

describe("mükellef özeti", () => {
  test("GET summary: rakamlar fişlerle tutar; ekstre gelince eşleşme bilgisi eklenir", async () => {
    await api("POST", "/api/demo/reset");
    const receipts = (await api("GET", "/api/receipts?companyId=cmp_teknoyildiz")).json.receipts;
    let { status, json } = await api("GET", "/api/companies/cmp_teknoyildiz/summary");
    assert.equal(status, 200, JSON.stringify(json));
    const s = json.summary;
    assert.equal(s.documents.total, receipts.length);
    const counted = receipts.filter((r: any) => r.status !== "rejected" && r.status !== "invalid");
    assert.equal(kurus(s.amounts.grandTotal), counted.reduce((t: number, r: any) => t + kurus(r.grandTotal), 0));
    assert.equal(kurus(s.amounts.deductibleVat), counted.reduce((t: number, r: any) => t + kurus(r.deductibleVat), 0));
    assert.equal(s.documents.preApproved, receipts.filter((r: any) => r.status === "pre_approved").length);
    assert.equal(s.documents.fromWhatsapp + s.documents.fromWeb, s.documents.total);
    assert.equal(s.statement, null);
    assert.ok(s.highlights.includes("Şirket kartı ekstresi henüz yüklenmedi."));
    assert.ok(["ok", "attention", "urgent"].includes(s.state));
    assert.ok(s.headline.length > 0);
    assert.equal(s.whatsapp.phoneCount, 2);
    assert.ok(s.reminders.some((r: any) => r.kind === "statement_missing"));
    assert.equal(s.aiSummary, null);

    await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    json = (await api("GET", "/api/companies/cmp_teknoyildiz/summary")).json;
    assert.equal(json.summary.statement.totalTransactions, 9);
    assert.equal(json.summary.statement.missingReceipt, 2);
    assert.match(json.summary.headline, /2 harcamanın belgesi eksik/);
    assert.equal((await api("GET", "/api/companies/cmp_yok/summary")).status, 404);
  });

  test("POST summary/ai: deneme modunda şablon özet; rakamlar değişince eskidi olarak işaretlenir", async () => {
    await api("POST", "/api/demo/reset");
    const first = await api("POST", "/api/companies/cmp_marmara/summary/ai");
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.aiSummary.source, "template");
    assert.match(first.json.aiSummary.note, /deneme modu/);
    assert.ok(first.json.aiSummary.summary.length > 0);
    assert.ok(first.json.aiSummary.nextSteps.length <= 3);
    let s = (await api("GET", "/api/companies/cmp_marmara/summary")).json.summary;
    assert.equal(s.aiSummary.stale, false);

    const r = await analyze({ companyId: "cmp_marmara" }, { data: uniquePng(), name: "restoran-alkol.jpg" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    s = (await api("GET", "/api/companies/cmp_marmara/summary")).json.summary;
    assert.equal(s.aiSummary.stale, true, "yeni belge geldi; özet eskidi");
    assert.equal((await api("POST", "/api/companies/cmp_yok/summary/ai")).status, 404);
    await api("POST", "/api/demo/reset");
  });
});

// ---------------------------------------------------------------- büro, kullanıcılar, roller, paketler (yol haritası 3.1 / 3.3)

describe("büro: oturum, roller ve paketler", () => {
  async function as(token: string | null, method: string, url: string, body?: unknown) {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(baseUrl + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as any };
  }
  const demoToken = async (userId: string) => (await api("POST", "/api/auth/demo-login", { userId })).json.token as string;

  test("deneme modu: token yoksa büro sahibi örnek profili; eleman kesin onay veremez, SMMM verir ve adı kaydedilir", async () => {
    await api("POST", "/api/demo/reset");
    const me = (await api("GET", "/api/auth/me")).json;
    assert.equal(me.user.id, "usr_1");
    assert.equal(me.user.role, "owner");
    assert.equal(me.office.plan.id, "baslangic");
    assert.equal("trialEndsAt" in me.office, false, "deneme süresi yok");
    assert.equal(me.office.authMode, "optional");
    assert.deepEqual(me.demoProfiles.map((p: any) => p.role), ["owner", "smmm", "staff"]);
    assert.ok(me.demoProfiles.every((p: any) => !("email" in p)));

    const receipt = (await api("GET", "/api/receipts?companyId=cmp_teknoyildiz&status=pre_approved")).json.receipts[0];
    const staff = await demoToken("usr_3");
    assert.equal((await as(staff, "GET", "/api/receipts?companyId=cmp_teknoyildiz")).status, 200, "eleman belgeleri görür");
    const denied = await as(staff, "PATCH", `/api/receipts/${receipt.id}/decision`, { decision: "approved" });
    assert.equal(denied.status, 403);
    assert.match(denied.json.message, /yalnız mali müşavir/);
    assert.equal((await as(staff, "POST", "/api/receipts/bulk-approve", { companyId: "cmp_teknoyildiz", receiptIds: [receipt.id] })).status, 403);

    const smmm = await demoToken("usr_2");
    const ok = await as(smmm, "PATCH", `/api/receipts/${receipt.id}/decision`, { decision: "approved" });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.decidedBy, "Mehmet Kaya");
    const undone = await as(smmm, "POST", `/api/receipts/${receipt.id}/undo-decision`);
    assert.equal(undone.json.decidedBy, null);

    assert.equal((await as("x".repeat(40), "GET", "/api/companies")).status, 401, "geçersiz token");
    assert.equal((await as(staff, "POST", "/api/auth/logout")).status, 200);
    assert.equal((await as(staff, "GET", "/api/companies")).status, 401, "çıkıştan sonra token geçersiz");
  });

  test("kayıt, giriş, kullanıcı ekleme, atama ve paket sınırları", async () => {
    await api("POST", "/api/demo/reset");
    assert.equal((await api("POST", "/api/auth/register", { officeName: "Deneme Büro", name: "Ali Veli", email: "ali@deneme.test", password: "kisa" })).status, 400);
    const reg = await api("POST", "/api/auth/register", { officeName: "Deneme Büro", name: "Ali Veli", email: "Ali@Deneme.test", password: "guclu-sifre-1" });
    assert.equal(reg.status, 201, JSON.stringify(reg.json));
    assert.equal(reg.json.user.role, "owner");
    assert.equal(reg.json.user.email, "ali@deneme.test");
    assert.equal(reg.json.office.name, "Deneme Büro");
    assert.equal((await api("POST", "/api/auth/register", { officeName: "X", name: "Y", email: "y@deneme.test", password: "guclu-sifre-2" })).status, 409);
    assert.equal((await api("POST", "/api/auth/login", { email: "ali@deneme.test", password: "yanlis-sifre" })).status, 401);
    const owner = (await api("POST", "/api/auth/login", { email: "ali@deneme.test", password: "guclu-sifre-1" })).json.token;
    assert.equal((await as(owner, "GET", "/api/auth/me")).json.user.name, "Ali Veli");
    assert.equal((await api("POST", "/api/auth/demo-login", { userId: reg.json.user.id })).status, 403, "şifreli profil seçilemez");

    // 3 örnek profil deneme turu için kalır ama kayıttan sonra paketin kullanıcı sınırına sayılmaz.
    assert.equal((await as(owner, "GET", "/api/office")).json.office.usage.users, 1);
    const added = await as(owner, "POST", "/api/office/users", { name: "Can Er", email: "can@deneme.test", role: "staff" });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.equal((await as(owner, "POST", "/api/office/users", { name: "Deniz Ak", email: "deniz@deneme.test", role: "smmm" })).status, 201);
    // Kullanıcı sınırı yok: en küçük pakette de istenen kadar kullanıcı eklenir.
    assert.equal(reg.json.office.plan.id, "baslangic");
    const fourth = await as(owner, "POST", "/api/office/users", { name: "Efe Er", email: "efe@deneme.test", role: "staff" });
    assert.equal(fourth.status, 201, JSON.stringify(fourth.json));
    assert.equal((await as(owner, "GET", "/api/office")).json.office.usage.users, 4);
    assert.equal((await as(owner, "POST", "/api/office/plan", { planId: "kurumsal" })).status, 409, "görüşmeyle");
    assert.equal((await as(owner, "POST", "/api/office/plan", { planId: "yok" })).status, 400);
    assert.equal((await as(owner, "POST", "/api/office/plan", { planId: "trial" })).status, 400, "deneme paketi yok");
    const plan = await as(owner, "POST", "/api/office/plan", { planId: "standart" });
    assert.equal(plan.json.office.plan.id, "standart");
    assert.equal(plan.json.office.plan.maxCompanies, 75);

    assert.ok(added.json.temporaryPassword.length >= 10);
    assert.equal((await as(owner, "POST", "/api/office/users", { name: "Can 2", email: "can@deneme.test" })).status, 409, "aynı e-posta");
    const can = (await api("POST", "/api/auth/login", { email: "can@deneme.test", password: added.json.temporaryPassword })).json.token;
    assert.ok(can);
    assert.equal((await as(can, "POST", "/api/office/users", { name: "Z", email: "z@deneme.test" })).status, 403, "yalnız büro sahibi");

    const assigned = await as(owner, "PUT", `/api/office/users/${added.json.user.id}/companies`, { companyIds: ["cmp_marmara", "cmp_marmara"] });
    assert.deepEqual(assigned.json.user.companyIds, ["cmp_marmara"]);
    assert.equal((await as(owner, "PUT", `/api/office/users/${added.json.user.id}/companies`, { companyIds: ["cmp_yok"] })).status, 400);
    const office = (await as(owner, "GET", "/api/office")).json;
    assert.equal(office.users.length, 7);
    assert.equal(office.users[0].role, "owner");
    assert.ok(office.users.every((u: any) => !("password_hash" in u) && !("passwordHash" in u)));
    assert.deepEqual(office.users.find((u: any) => u.id === "usr_2").companyIds, ["cmp_bogazici", "cmp_marmara"]);

    assert.equal((await as(owner, "DELETE", `/api/office/users/${reg.json.user.id}`)).status, 409, "kendini silemez");
    assert.equal((await as(owner, "PATCH", "/api/office/users/usr_3", { role: "smmm" })).json.user.role, "smmm");
    assert.equal((await as(owner, "DELETE", `/api/office/users/${added.json.user.id}`)).status, 200);
    assert.equal((await as(can, "GET", "/api/companies")).status, 401, "silinen kullanıcının oturumu düşer");
    const plans = (await api("GET", "/api/plans")).json;
    assert.deepEqual(plans.plans.map((p: any) => p.id), ["baslangic", "standart", "profesyonel", "buyuk", "kurumsal"]);
    assert.equal(plans.plans[0].monthlyPriceTl, 1499, "en düşük paket 1.499 TL");
    assert.ok(plans.plans.every((p: any) => !("maxUsers" in p) && !("kind" in p)), "kullanıcı sınırı ve solo/büro ayrımı yok");
    assert.match(plans.priceNote, /KDV/);
    assert.doesNotMatch(plans.priceNote, /anket/);

    // Kayıtlı büroda örnek veriler sıfırlanamaz: gerçek mükellefler ve sahibin hesabı silinirdi.
    const reset = await as(owner, "POST", "/api/demo/reset");
    assert.equal(reset.status, 409);
    assert.equal((await api("POST", "/api/auth/login", { email: "ali@deneme.test", password: "guclu-sifre-1" })).status, 200, "hesap duruyor");
    await resetDatabase();
  });

  test("örnekleri sıfırlama: eleman 403; deneme modunda büro sahibi sıfırlayabilir", async () => {
    await resetDatabase();
    const staff = (await api("POST", "/api/auth/demo-login", { userId: "usr_3" })).json.token;
    assert.equal((await as(staff, "POST", "/api/demo/reset")).status, 403);
    assert.equal((await api("POST", "/api/demo/reset")).status, 200, "token yoksa örnek büro sahibi");
  });

  test("AUTH_MODE=required: oturumsuz istek 401; sağlık, paketler ve webhook açık; örnek profiller kapalı", async () => {
    await api("POST", "/api/demo/reset");
    const reg = await api("POST", "/api/auth/register", { officeName: "Zorunlu Büro", name: "Ece Su", email: "ece@deneme.test", password: "guclu-sifre-3" });
    process.env.AUTH_MODE = "required";
    try {
      assert.equal((await api("GET", "/api/companies")).status, 401);
      assert.equal((await api("GET", "/api/health")).status, 200);
      assert.equal((await api("GET", "/api/plans")).status, 200);
      assert.equal((await api("GET", "/api/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=yanlis&hub.challenge=1")).status !== 401, true);
      assert.equal((await api("POST", "/api/auth/demo-login", { userId: "usr_1" })).status, 403);
      assert.equal((await api("POST", "/api/demo/reset")).status, 401);
      const me = (await api("GET", "/api/auth/me")).json;
      assert.equal(me.user, null);
      assert.deepEqual(me.demoProfiles, []);
      assert.equal((await as(reg.json.token, "GET", "/api/companies")).status, 200);
      assert.equal((await as(reg.json.token, "POST", "/api/demo/reset")).status, 409, "kayıtlı büroda sıfırlama yok");
    } finally {
      delete process.env.AUTH_MODE;
    }
    await resetDatabase();
  });
});

// ---------------------------------------------------------------- mükellef listesini içe alma, kart / plaka önerileri (3.5)

describe("kurulum: Excel'den mükellef içe alma ve öneriler", () => {
  async function importFile(data: Buffer, name: string, dryRun: boolean, token?: string) {
    const form = new FormData();
    form.append("dryRun", String(dryRun));
    form.append("file", new Blob([new Uint8Array(data)]), name);
    const res = await fetch(`${baseUrl}/api/companies/import`, {
      method: "POST",
      body: form,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  }

  test("CSV: önizleme hiçbir şey yazmaz; kayıt yeni mükellef ekler, mevcut olanı günceller, hatalı satırları gerekçesiyle atlar", async () => {
    await api("POST", "/api/demo/reset");
    const tekno = (await api("GET", "/api/companies")).json.companies.find((c: any) => c.id === "cmp_teknoyildiz");
    const csv = [
      "Unvan;VKN;NACE;Faaliyet;Defter türü;WhatsApp;Kart",
      "Yeni Gıda Ltd.;1112223334;4711;Market;Bilanço;0532 555 11 22;**** 7788",
      `${tekno.name};${tekno.vkn};;;;0532 555 99 00;`,
      "VKN'siz Ltd.;;47.11;Market;Bilanço;;",
      "Yeni Gıda Ltd.;1112223334;4711;Market;Bilanço;;",
      "Garip Defter;2223334445;47.11;Market;xyz;;",
      "NACE'siz Ltd.;3334445556;;;İşletme;;",
      ";;;;;;",
    ].join("\n");
    const before = (await api("GET", "/api/companies")).json.companies.length;

    const preview = await importFile(Buffer.from(csv, "utf8"), "liste.csv", true);
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    assert.equal(preview.json.dryRun, true);
    assert.deepEqual([preview.json.created, preview.json.updated, preview.json.skipped], [1, 1, 4]);
    assert.equal(preview.json.columns.vkn, "VKN");
    const reasons = preview.json.rows.filter((r: any) => r.action === "skip").map((r: any) => r.reason).join(" | ");
    assert.match(reasons, /VKN \/ TCKN yok/);
    assert.match(reasons, /dosyada daha önce/);
    assert.match(reasons, /ledgerType/);
    assert.match(reasons, /naceCode/);
    assert.equal((await api("GET", "/api/companies")).json.companies.length, before, "önizleme yazmaz");

    const done = await importFile(Buffer.from(csv, "utf8"), "liste.csv", false);
    assert.deepEqual([done.json.created, done.json.updated, done.json.skipped], [1, 1, 4]);
    const companies = (await api("GET", "/api/companies")).json.companies;
    const created = companies.find((c: any) => c.vkn === "1112223334");
    assert.equal(created.naceCode, "47.11");
    assert.equal(created.ledgerType, "bilanco");
    assert.equal(created.whatsappPhone, "+905325551122");
    assert.deepEqual(created.companyCardLast4, ["7788"]);
    const updated = companies.find((c: any) => c.id === "cmp_teknoyildiz");
    assert.deepEqual(updated.whatsappPhones.map((p: any) => p.phone), [...tekno.whatsappPhones.map((p: any) => p.phone), "+905325559900"], "eski numaralar korunur");
  });

  test("Excel (.xlsx) içe alınır; eleman içe alamaz; başlıksız dosya 400", async () => {
    await api("POST", "/api/demo/reset");
    const { writeXlsx } = await import("../src/xlsxWriter.js");
    const xlsx = writeXlsx([
      {
        name: "Mükellefler",
        columns: [{ header: "Mükellef Unvanı", width: 30 }, { header: "Vergi No", width: 12 }, { header: "NACE Kodu", width: 10 }, { header: "Defter", width: 10 }],
        rows: [["Excel Örnek A.Ş.", "4445556667", "62.01", "Bilanço"]],
      },
    ]);
    const res = await importFile(xlsx, "liste.xlsx", false);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.created, 1);
    assert.ok((await api("GET", "/api/companies")).json.companies.some((c: any) => c.vkn === "4445556667"));

    const staff = (await api("POST", "/api/auth/demo-login", { userId: "usr_3" })).json.token;
    assert.equal((await importFile(xlsx, "liste.xlsx", true, staff)).status, 403);
    assert.equal((await importFile(Buffer.from("a;b\n1;2"), "x.csv", true)).status, 400);
    await api("POST", "/api/demo/reset");
  });

  test("öneriler: ekstrede görülen tanımsız kart ve fişte görülen kayıtsız plaka; eklenince listeden düşer", async () => {
    await api("POST", "/api/demo/reset");
    await api("POST", "/api/statements/upload", { companyId: "cmp_teknoyildiz", useDemoStatement: true });
    const s = (await api("GET", "/api/companies/cmp_teknoyildiz/setup-suggestions")).json;
    assert.ok(s.cards.length >= 1, JSON.stringify(s));
    assert.ok(s.plates.length >= 1, JSON.stringify(s));
    const card = s.cards[0].last4;
    const plate = s.plates[0].plate;
    await api("POST", "/api/companies", { id: "cmp_teknoyildiz", companyCardLast4: [card], vehicles: [{ plate, vehicleType: "binek" }] });
    const after = (await api("GET", "/api/companies/cmp_teknoyildiz/setup-suggestions")).json;
    assert.ok(!after.cards.some((c: any) => c.last4 === card));
    assert.ok(!after.plates.some((p: any) => p.plate === plate));
    assert.equal((await api("GET", "/api/companies/cmp_yok/setup-suggestions")).status, 404);
    await api("POST", "/api/demo/reset");
  });
});

// ---------------------------------------------------------------- müşavir düzeltmesi (#33)

describe("müşavir düzeltmesi: PATCH /api/receipts/:id/fields", () => {
  test("kayıtsız plaka düzeltilir: önizleme kaydetmez; kayıt durum, yevmiye ve denetim izini günceller; onay düzeltmeyi korur", async () => {
    const { json: fis } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "kayitsiz-plaka.png" });
    assert.equal(fis.status, "needs_review");
    const wrongPlate = fis.plateDetected;

    const preview = await api("PATCH", `/api/receipts/${fis.id}/fields?preview=true`, { plateDetected: "34 tkn 01" });
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    assert.equal(preview.json.plateDetected, "34 TKN 01");
    assert.ok(!flagCodes(preview.json).includes("UNREGISTERED_PLATE"));
    const stored = (await api("GET", "/api/receipts?companyId=cmp_teknoyildiz")).json.receipts.find((r: any) => r.id === fis.id);
    assert.equal(stored.plateDetected, wrongPlate, "önizleme kaydetmez");

    const saved = await api("PATCH", `/api/receipts/${fis.id}/fields`, { plateDetected: "34 TKN 01", accountantNote: "Plaka yanlış okunmuş." });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.id, fis.id);
    assert.equal(saved.json.imageUrl, fis.imageUrl);
    assert.ok(flagCodes(saved.json).includes("MANUAL_CORRECTION"));
    assert.match(saved.json.flags.find((f: any) => f.code === "MANUAL_CORRECTION").message, /plaka/);
    assert.deepEqual(
      saved.json.corrections.map((c: any) => [c.field, c.from, c.to, c.by, c.note]),
      [["plateDetected", wrongPlate, "34 TKN 01", "Ayşe Demir", "Plaka yanlış okunmuş."]],
    );
    assertBalanced(saved.json.journalEntries);

    // Onay, düzeltilmiş çıktı üzerinden verilir; karar verilmiş fiş düzeltilemez.
    const approved = await api("PATCH", `/api/receipts/${fis.id}/decision`, { decision: "approved" });
    assert.equal(approved.json.status, "approved");
    assert.equal(approved.json.plateDetected, "34 TKN 01");
    assert.equal(approved.json.corrections.length, 1);
    assert.equal((await api("PATCH", `/api/receipts/${fis.id}/fields`, { plateDetected: "34 TKN 02" })).status, 409);
    const undone = await api("POST", `/api/receipts/${fis.id}/undo-decision`);
    assert.equal(undone.json.plateDetected, "34 TKN 01", "geri alma düzeltmeyi silmez");
  });

  test("düzeltilen orijinal fiş, sonradan yüklenen kopyasının mükerreri sayılmaz; kopya mükerrer kalır", async () => {
    const data = uniquePng();
    const original = (await analyze({ companyId: "cmp_teknoyildiz" }, { data, name: "kayitsiz-plaka.png" })).json;
    const copy = (await analyze({ companyId: "cmp_teknoyildiz" }, { data, name: "kayitsiz-plaka.png" })).json;
    assert.ok(flagCodes(copy).includes("DUPLICATE_RECEIPT"), "ikinci yükleme mükerrer");
    assert.ok(!flagCodes(original).includes("DUPLICATE_RECEIPT"));

    const fixed = await api("PATCH", `/api/receipts/${original.id}/fields`, { plateDetected: "34 TKN 01" });
    assert.equal(fixed.status, 200, JSON.stringify(fixed.json));
    assert.notEqual(fixed.json.status, "invalid");
    assert.ok(!flagCodes(fixed.json).includes("DUPLICATE_RECEIPT"), "orijinal kendi kopyasının mükerreri değildir");
    const approved = await api("PATCH", `/api/receipts/${original.id}/decision`, { decision: "approved", overrideKkeg: false, accountantNote: "" });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    await api("POST", `/api/receipts/${original.id}/undo-decision`);

    const copyFixed = await api("PATCH", `/api/receipts/${copy.id}/fields`, { plateDetected: "34 TKN 01" });
    assert.equal(copyFixed.status, 200, JSON.stringify(copyFixed.json));
    assert.ok(flagCodes(copyFixed.json).includes("DUPLICATE_RECEIPT"), "kopya düzeltilse de mükerrer kalır");
  });

  test("okunamayan fiş tarih ve satırlarla düzeltilince geçerli olur; toplamlar satırlardan kodla hesaplanır", async () => {
    const { json: fis } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "bulanik.png" });
    assert.equal(fis.status, "invalid");
    const today = new Date().toISOString().slice(0, 10);
    const r = await api("PATCH", `/api/receipts/${fis.id}/fields`, {
      merchantName: "Örnek Kırtasiye",
      receiptNo: "0815",
      receiptDate: today,
      paymentMethod: "cash",
      lineItems: [
        { description: "Toner", quantity: 1, grossAmount: 600, vatRate: 20, category: "office_supply" },
        { description: "Kağıt", quantity: 2, netAmount: 100, vatRate: 20, category: "office_supply" },
      ],
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.notEqual(r.json.status, "invalid");
    assert.equal(r.json.grandTotal, 720);
    assert.equal(r.json.vatTotal, 120);
    assertBalanced(r.json.journalEntries);
  });

  test("doğrulama: 404, bilinmeyen alan, boş gövde, geçersiz tarih / KDV oranı, değişiklik yok → 400; eleman düzeltebilir", async () => {
    const { json: fis } = await analyze({ companyId: "cmp_teknoyildiz" }, { data: uniquePng(), name: "kirtasiye.png" });
    assert.equal((await api("PATCH", "/api/receipts/rcp_yok/fields", { merchantName: "x" })).status, 404);
    assert.equal((await api("PATCH", `/api/receipts/${fis.id}/fields`, { grandTotal: 5 })).status, 400);
    assert.equal((await api("PATCH", `/api/receipts/${fis.id}/fields`, {})).status, 400);
    assert.equal((await api("PATCH", `/api/receipts/${fis.id}/fields`, { receiptDate: "2026-02-30" })).status, 400);
    const badRate = await api("PATCH", `/api/receipts/${fis.id}/fields`, {
      lineItems: [{ description: "x", grossAmount: 10, vatRate: 7, category: "office_supply" }],
    });
    assert.equal(badRate.status, 400);
    assert.match(JSON.stringify(badRate.json), /KDV oranı/);
    assert.equal((await api("PATCH", `/api/receipts/${fis.id}/fields`, { merchantName: fis.merchantName })).status, 400);

    const staff = (await api("POST", "/api/auth/demo-login", { userId: "usr_3" })).json.token;
    const res = await fetch(`${baseUrl}/api/receipts/${fis.id}/fields`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${staff}` },
      body: JSON.stringify({ merchantName: "Düzeltilmiş Kırtasiye" }),
    });
    const body = (await res.json()) as any;
    assert.equal(res.status, 200);
    assert.equal(body.corrections.at(-1).by, "Zeynep Arslan");
  });
});
