// Gerçek services/core (Muse Glimmer istemcisi + 2026 vergi motoru) ile uçtan uca entegrasyon testi.
// Muse Glimmer yerine yerel sahte bir OpenAI uyumlu sunucu kullanılır: her test, modelin döndüreceği
// fiş JSON'unu kuyruğa koyar. Kota harcanmaz, gerçek AI servisine ve WhatsApp'a hiçbir istek gitmez.
// services/core yoksa (core merge edilmemiş branch) testler atlanır.
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

const CORE_PATH = path.resolve(__dirname, "../../../services/core/index.ts");
const HAS_CORE = fs.existsSync(CORE_PATH);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "komcular-core-it-"));
const MUSE_KEY = "test_muse_key";
const MUSE_MODEL = "test-muse-model";
// Ortam değişkenleri açıkça tanımlanır: dotenv tanımlı değişkenleri ezmez, böylece gerçek .env testlere sızmaz.
Object.assign(process.env, {
  SQLITE_PATH: path.join(tmpDir, "test.db"),
  UPLOADS_DIR: path.join(tmpDir, "uploads"),
  CORE_MODE: "core",
  CORE_MODULE_PATH: CORE_PATH,
  MUSE_GLIMMER_API_URL: "http://127.0.0.1:9/v1", // sahte sunucu açılınca güncellenir
  MUSE_GLIMMER_API_KEY: MUSE_KEY,
  MUSE_GLIMMER_MODEL: MUSE_MODEL,
  MUSE_MAX_CONCURRENCY: "2",
  MUSE_QUEUE_TIMEOUT_MS: "60000",
  WHATSAPP_ACCESS_TOKEN: "",
  WHATSAPP_PHONE_NUMBER_ID: "",
  WHATSAPP_VERIFY_TOKEN: "",
  WHATSAPP_APP_SECRET: "",
  WHATSAPP_TEST_RECIPIENT: "",
  WHATSAPP_DEFAULT_COMPANY_ID: "",
});

/** Sahte Muse Glimmer (OpenAI uyumlu /v1/chat/completions). */
const muse = {
  server: null as Server | null,
  queue: [] as Array<{ status: number; content: string }>,
  calls: [] as Array<{ path: string; auth: string; model: string; hasImage: boolean; imageTypes: string[]; promptText: string }>,
  /** Yanıt gecikmesi (yavaş model) ve aynı anda işlenen istek sayısı. */
  delayMs: 0,
  inFlight: 0,
  maxInFlight: 0,
  reply(receipt: object) {
    muse.queue.push({ status: 200, content: JSON.stringify(receipt) });
  },
};

async function startFakeMuse() {
  muse.server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const user = body.messages?.find((m: any) => m.role === "user")?.content ?? [];
      muse.calls.push({
        path: req.url!,
        auth: req.headers.authorization ?? "",
        model: body.model,
        hasImage: user.some((p: any) => p.type === "image_url" && /^data:image\/png;base64,/.test(p.image_url?.url)),
        imageTypes: user.filter((p: any) => p.type === "image_url").map((p: any) => /^data:([^;]+);/.exec(p.image_url?.url)?.[1] ?? ""),
        promptText: user.find((p: any) => p.type === "text")?.text ?? "",
      });
      const next = muse.queue.shift() ?? { status: 500, content: "beklenmeyen Muse çağrısı" };
      muse.inFlight++;
      muse.maxInFlight = Math.max(muse.maxInFlight, muse.inFlight);
      setTimeout(() => {
        muse.inFlight--;
        res.writeHead(next.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(next.status === 200 ? { choices: [{ message: { content: next.content } }] } : { error: next.content }));
      }, muse.delayMs);
    });
  });
  muse.server.listen(0, "127.0.0.1");
  await once(muse.server, "listening");
  process.env.MUSE_GLIMMER_API_URL = `http://127.0.0.1:${(muse.server.address() as AddressInfo).port}/v1`;
}

let server: Server;
let baseUrl = "";
let closeDatabase: () => void;
let adapterKind = "";

before(async () => {
  if (!HAS_CORE) return;
  await startFakeMuse();
  const { createApp } = await import("../src/app.js");
  const db = await import("../src/db.js");
  const { initCoreAdapter } = await import("../src/core/adapter.js");
  closeDatabase = db.closeDatabase;
  db.ensureSeeded();
  adapterKind = await initCoreAdapter();
  server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server?.close();
  muse.server?.close();
  closeDatabase?.();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- yardımcılar

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
let pngCounter = 0;
const uniquePng = () => Buffer.concat([TINY_PNG, Buffer.from(`core-it-${Date.now()}-${pngCounter++}`)]);

async function api(method: string, url: string, body?: unknown) {
  const res = await fetch(baseUrl + url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
}

async function analyze(companyId: string, image: Buffer = uniquePng(), fileName = "fis.png") {
  const form = new FormData();
  form.append("companyId", companyId);
  form.append("file", new Blob([new Uint8Array(image)]), fileName);
  const res = await fetch(`${baseUrl}/api/receipts/analyze`, { method: "POST", body: form });
  return { status: res.status, json: (await res.json()) as any };
}

const kurus = (n: number) => Math.round(n * 100);
function assertBalanced(entries: Array<{ debit: number; credit: number }>) {
  assert.ok(entries.length > 0, "yevmiye boş olmamalı");
  assert.equal(
    entries.reduce((s, e) => s + kurus(e.debit), 0),
    entries.reduce((s, e) => s + kurus(e.credit), 0),
    "Borç = Alacak",
  );
}
const journal = (r: any) => r.journalEntries.map((e: any) => [e.accountCode, e.debit, e.credit]);

/** Muse Glimmer'ın sentetik OPET fişinden okuyacağı JSON (TeknoYıldız, binek 34 TKN 01, kart 4821). */
const opetFuel = (over: object = {}) => ({
  documentType: "okc_fisi",
  hasNonFiscalNotice: false,
  merchantName: "OPET PETROLCULUK A.S.",
  merchantVkn: "6440012348",
  receiptNo: "0187",
  receiptDate: "2026-12-04",
  plateDetected: "34 TKN 01",
  paymentMethod: "company_card",
  cardLast4: "4821",
  readabilityScore: 95,
  lineItems: [{ description: "MOTORIN ULTRAMAX", quantity: 45, grossAmount: 1800, vatRate: 20, category: "fuel", isAlcoholOrPersonal: false }],
  subtotal: 1500,
  vatTotal: 300,
  grandTotal: 1800,
  naceFit: "fit",
  shortTurkishExplanation: "Şirket aracı için akaryakıt alımı.",
  ...over,
});

/** Sentetik meyhane fişi (Boğaziçi Kahve, işletme defteri, kart 3307): yemek %10 + bira %20. */
const meyhane = (over: object = {}) => ({
  documentType: "okc_fisi",
  hasNonFiscalNotice: false,
  merchantName: "KARAKOY MEYHANE GIDA LTD. STI.",
  merchantVkn: "5170098760",
  receiptNo: "0533",
  receiptDate: "2026-12-03",
  plateDetected: null,
  paymentMethod: "company_card",
  cardLast4: "3307",
  readabilityScore: 92,
  lineItems: [
    { description: "IZGARA KOFTE", quantity: 2, grossAmount: 900, vatRate: 10, category: "food", isAlcoholOrPersonal: false },
    { description: "BIRA 50 CL", quantity: 2, grossAmount: 300, vatRate: 20, category: "alcohol", isAlcoholOrPersonal: true },
  ],
  subtotal: 1068.18,
  vatTotal: 131.82,
  grandTotal: 1200,
  naceFit: "fit",
  shortTurkishExplanation: "Restoran harcaması; alkol satırı var.",
  ...over,
});

// ---------------------------------------------------------------- testler

describe("gerçek services/core entegrasyonu (sahte Muse Glimmer)", { skip: !HAS_CORE && "services/core yok" }, () => {
  test("sunucu gerçek core adapter'ı ile açılır; sayfa/listeleme Muse'u çağırmaz", async () => {
    assert.equal(adapterKind, "core");
    const health = await api("GET", "/api/health");
    assert.equal(health.json.coreAdapter, "core");
    await api("GET", "/api/companies");
    await api("GET", "/api/receipts?companyId=cmp_teknoyildiz");
    await api("GET", "/api/reconciliation?companyId=cmp_teknoyildiz");
    assert.equal(muse.calls.length, 0, "Muse yalnızca açık kullanıcı tetiklemesiyle çağrılmalı");
  });

  test("bilanço + binek araç akaryakıt: %70/%30, TDHP yevmiyesi dengeli, kayıt alanları backend'den", async () => {
    muse.reply(opetFuel());
    const { status, json: r } = await analyze("cmp_teknoyildiz");
    assert.equal(status, 200, JSON.stringify(r));

    const call = muse.calls.at(-1)!;
    assert.equal(call.path, "/v1/chat/completions");
    assert.equal(call.auth, `Bearer ${MUSE_KEY}`);
    assert.equal(call.model, MUSE_MODEL);
    assert.ok(call.hasImage, "fiş görseli data URL olarak gönderilmeli");
    assert.match(call.promptText, /naceCode/);

    assert.match(r.id, /^rcp_\d+$/, "kimliği backend verir (core'un UUID'si değil)");
    assert.equal(r.companyId, "cmp_teknoyildiz");
    assert.equal(r.source, "web_upload");
    assert.match(r.imageUrl, new RegExp(`^/uploads/${r.id}_[0-9a-f]{32}\\.png$`));
    assert.match(r.imageHash, /^[a-f0-9]{64}$/);
    assert.equal(r.status, "pre_approved");
    assert.equal(r.deductibleExpense, 1050);
    assert.equal(r.deductibleVat, 210);
    assert.equal(r.kkegTotal, 540);
    assert.deepEqual(journal(r), [
      ["770.01", 1050, 0],
      ["191.20", 210, 0],
      ["689.01", 540, 0],
      ["309.01", 0, 1800],
    ]);
    assertBalanced(r.journalEntries);
    assert.ok(r.flags.some((f: any) => f.code === "VEHICLE_70_30_SPLIT"));

    const listed = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz");
    assert.ok(listed.json.receipts.some((x: any) => x.id === r.id));
  });

  test("işletme defteri + alkol satırı: core yevmiye üretmese de Defter-Beyan kayıtları dengeli üretilir", async () => {
    muse.reply(meyhane());
    const { status, json: r } = await analyze("cmp_bogazici");
    assert.equal(status, 200, JSON.stringify(r));
    assert.equal(r.status, "pre_approved");
    assert.equal(r.deductibleExpense, 818.18);
    assert.equal(r.deductibleVat, 81.82);
    assert.equal(r.kkegTotal, 300);
    assert.deepEqual(journal(r), [
      ["DB.GIDER.02", 818.18, 0],
      ["DB.KDV.10", 81.82, 0],
      ["DB.KKEG", 300, 0],
      ["DB.ODEME", 0, 1200],
    ]);
    assertBalanced(r.journalEntries);
  });

  test("onaylanan core fişleri Luca/Logo aktarımına dengeli girer", async () => {
    for (const companyId of ["cmp_teknoyildiz", "cmp_bogazici"]) {
      const pre = (await api("GET", `/api/receipts?companyId=${companyId}&status=pre_approved`)).json.receipts;
      const approve = await api("POST", "/api/receipts/bulk-approve", { companyId, receiptIds: pre.map((x: any) => x.id) });
      assert.equal(approve.status, 200);
    }
    const tekno = await api("GET", "/api/export?companyId=cmp_teknoyildiz&format=luca_csv");
    assert.equal(tekno.status, 200, tekno.text);
    assert.match(tekno.text, /OPET PETROLCULUK A\.S\. - ÖKC Fişi No 0187 \(rcp_\d+\);689\.01;0187;04\.12\.2026;KKEG \(Binek Araç %30 Matrah \+ KDV\);540,00;0,00/);

    const logo = await api("GET", "/api/export?companyId=cmp_teknoyildiz&format=logo_xml");
    assert.equal(logo.status, 200, logo.text);
    assert.match(logo.text, /<TOTAL_DEBIT>1800\.00<\/TOTAL_DEBIT>/);

    const bogazici = await api("GET", "/api/export?companyId=cmp_bogazici&format=zirve_csv");
    assert.equal(bogazici.status, 200, bogazici.text);
    assert.match(bogazici.text, /;DB\.KKEG;/);
  });

  test("aynı görsel tekrar → Muse çağrılmadan mükerrer; aynı belge başka fotoğrafla → mükerrer", async () => {
    const image = uniquePng();
    muse.reply(opetFuel({ receiptNo: "0200", grandTotal: 600, subtotal: 500, vatTotal: 100, lineItems: [{ description: "MOTORIN", quantity: 15, grossAmount: 600, vatRate: 20, category: "fuel", isAlcoholOrPersonal: false }] }));
    const first = await analyze("cmp_teknoyildiz", image);
    assert.equal(first.json.status, "pre_approved");

    const callsBefore = muse.calls.length;
    const sameImage = await analyze("cmp_teknoyildiz", image);
    assert.equal(muse.calls.length, callsBefore, "aynı görsel için Muse kotası harcanmamalı");
    assert.equal(sameImage.json.status, "invalid");
    assert.ok(sameImage.json.flags.some((f: any) => f.code === "DUPLICATE_RECEIPT"));

    muse.reply(opetFuel({ receiptNo: "0200", grandTotal: 600, subtotal: 500, vatTotal: 100, lineItems: [{ description: "MOTORIN", quantity: 15, grossAmount: 600, vatRate: 20, category: "fuel", isAlcoholOrPersonal: false }] }));
    const otherPhoto = await analyze("cmp_teknoyildiz");
    assert.equal(otherPhoto.json.status, "invalid");
    assert.ok(otherPhoto.json.flags.some((f: any) => f.code === "DUPLICATE_RECEIPT"));
  });

  test("12.000 TL üstü ÖKC fişi → invalid + mükellefe WhatsApp uyarısı (token yok → simulated)", async () => {
    muse.reply(opetFuel({ receiptNo: "0300", grandTotal: 14400, subtotal: 12000, vatTotal: 2400, lineItems: [{ description: "DIZUSTU BILGISAYAR", quantity: 1, grossAmount: 14400, vatRate: 20, category: "electronics", isAlcoholOrPersonal: false }], plateDetected: null }));
    const { json: r } = await analyze("cmp_teknoyildiz");
    assert.equal(r.status, "invalid");
    assert.ok(r.flags.some((f: any) => f.code === "VUK_2026_LIMIT_EXCEEDED"));

    const { json } = await api("GET", "/api/whatsapp/messages?companyId=cmp_teknoyildiz");
    const last = json.messages.at(-1);
    assert.equal(last.direction, "outbound");
    assert.equal(last.receiptId, r.id);
    assert.equal(last.delivery, "simulated");
    assert.match(last.text, /12\.000,00 TL sınırını aşıyor/);
  });

  test("kayıtsız plaka → needs_review, yevmiye taslağı yok; onaylanırsa aktarım 422, müşavir isterse fiş atlanarak indirilir", async () => {
    muse.reply(opetFuel({ receiptNo: "0400", plateDetected: "06 ABC 123" }));
    const { json: r } = await analyze("cmp_marmara");
    assert.equal(r.status, "needs_review");
    assert.ok(r.flags.some((f: any) => f.code === "UNREGISTERED_PLATE"));
    assert.deepEqual(r.journalEntries, []);

    await api("PATCH", `/api/receipts/${r.id}/decision`, { decision: "approved" });
    const exp = await api("GET", "/api/export?companyId=cmp_marmara&format=luca_csv");
    assert.equal(exp.status, 422);
    assert.match(exp.json.message, new RegExp(`${r.id} \\(yevmiye satırı yok\\)`));
    assert.equal(exp.json.code, "EXPORT_UNBALANCED");

    // Müşavir "sorunlu fişleri atlayarak indir" derse dosya üretilir; atlanan fiş başlıklarda bildirilir.
    const skip = await fetch(`${baseUrl}/api/export?companyId=cmp_marmara&format=luca_csv&skipUnbalanced=true`, {
      headers: { Origin: "http://localhost:3000" },
    });
    const csv = await skip.text();
    assert.equal(skip.status, 200, csv);
    assert.equal(skip.headers.get("x-export-skipped-count"), "1");
    assert.equal(skip.headers.get("x-export-skipped-ids"), r.id);
    assert.match(skip.headers.get("access-control-expose-headers") ?? "", /X-Export-Skipped-Ids/);
    assert.ok(!csv.includes(r.id), "atlanan fiş dosyada olmamalı");
  });

  test("mali değeri yoktur (bilgi fişi / slip) → invalid + NON_FISCAL_DOCUMENT + WhatsApp uyarısı", async () => {
    muse.reply(opetFuel({ receiptNo: "0450", hasNonFiscalNotice: true }));
    const { status, json: r } = await analyze("cmp_teknoyildiz");
    assert.equal(status, 200, JSON.stringify(r));
    assert.equal(r.status, "invalid");
    assert.ok(r.flags.some((f: any) => f.code === "NON_FISCAL_DOCUMENT"));
    assert.deepEqual(r.journalEntries, []);

    const { json } = await api("GET", "/api/whatsapp/messages?companyId=cmp_teknoyildiz");
    const last = json.messages.at(-1);
    assert.equal(last.receiptId, r.id);
    assert.match(last.text, /mali değeri yoktur/i);
  });

  test("Muse hatası (HTTP 500) veya bozuk JSON → 502, fiş kaydı oluşmaz, sunucu çökmez", async () => {
    const before = (await api("GET", "/api/receipts?companyId=cmp_teknoyildiz")).json.receipts.length;

    muse.queue.push({ status: 500, content: "model overloaded" });
    const failed = await analyze("cmp_teknoyildiz");
    assert.equal(failed.status, 502);
    assert.equal(failed.json.error, true);

    muse.queue.push({ status: 200, content: "Üzgünüm, bu fişi okuyamadım." }, { status: 200, content: "{bozuk json" });
    const garbage = await analyze("cmp_teknoyildiz");
    assert.equal(garbage.status, 502);

    const afterCount = (await api("GET", "/api/receipts?companyId=cmp_teknoyildiz")).json.receipts.length;
    assert.equal(afterCount, before);
    assert.equal(muse.queue.length, 0);
    assert.equal((await api("GET", "/api/health")).status, 200);
  });

  test("eşzamanlılık (#18): yavaş Muse'ta 5 eşzamanlı analiz → aynı anda en fazla 2 çağrı, 5'i de sonuçlanır", async () => {
    const repeated = uniquePng();
    muse.reply(opetFuel({ receiptNo: "0700", grandTotal: 120, subtotal: 100, vatTotal: 20, lineItems: [{ description: "MOTORIN", quantity: 3, grossAmount: 120, vatRate: 20, category: "fuel", isAlcoholOrPersonal: false }] }));
    assert.equal((await analyze("cmp_teknoyildiz", repeated)).status, 200);

    const callsBefore = muse.calls.length;
    muse.delayMs = 250;
    muse.maxInFlight = 0;
    try {
      for (let i = 0; i < 5; i++) {
        const net = 100 * (i + 2);
        const gross = net + net / 5; // %20 KDV, tam sayı tutarlar
        muse.reply(opetFuel({ receiptNo: `08${i}0`, grandTotal: gross, subtotal: net, vatTotal: net / 5,
          lineItems: [{ description: "MOTORIN", quantity: 1, grossAmount: gross, vatRate: 20, category: "fuel", isAlcoholOrPersonal: false }] }));
      }
      const pending = Array.from({ length: 5 }, () => analyze("cmp_teknoyildiz"));

      // Sıra doluyken aynı görsel tekrar gelirse Muse'a gitmez ve sırada beklemez (mükerrer kontrolü sıradan önce).
      await new Promise((r) => setTimeout(r, 50));
      const started = Date.now();
      const dup = await analyze("cmp_teknoyildiz", repeated);
      assert.equal(dup.json.status, "invalid");
      assert.ok(dup.json.flags.some((f: any) => f.code === "DUPLICATE_RECEIPT"));
      assert.ok(Date.now() - started < 200, `mükerrer istek sırada beklememeli (${Date.now() - started} ms)`);

      const results = await Promise.all(pending);
      assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200]);
      assert.ok(results.every((r) => r.json.status === "pre_approved"), JSON.stringify(results.map((r) => r.json.status)));
      assert.equal(muse.maxInFlight, 2, "sahte Muse'ta aynı anda en fazla (ve tam) 2 istek görülmeli");
      assert.equal(muse.calls.length - callsBefore, 5, "mükerrer görsel için Muse çağrısı yapılmamalı");
    } finally {
      muse.delayMs = 0;
    }
  });
});

// services/core QR çözücüsünün bağımlılıkları (`services/core` içinde npm install) kurulu değilse core
// QR'ı sessizce atlayıp Muse'a gider; bu durumda QR testi anlamsız olduğundan atlanır.
const HAS_QR_DEPS = fs.existsSync(path.resolve(__dirname, "../../../services/core/node_modules/zxing-wasm"));
const EARSIV_QR_PNG = path.join(__dirname, "fixtures", "earsiv-qr.png");

describe("gerçek core: e-Arşiv karekod ve eksik alanlar", { skip: !HAS_CORE && "services/core yok" }, () => {
  test(
    "e-Arşiv karekodlu görsel → Muse'a 0 çağrı, fatura bilgileri karekoddan",
    { skip: !HAS_QR_DEPS && "services/core QR bağımlılıkları kurulu değil (services/core içinde npm install)" },
    async () => {
      // Sentetik GİB karekodu: satıcı VKN 1850098765, alıcı TeknoYıldız, %20 KDV, 1.000 + 200 = 1.200 TL.
      const callsBefore = muse.calls.length;
      const queuedBefore = muse.queue.length;
      const r = await analyze("cmp_teknoyildiz", fs.readFileSync(EARSIV_QR_PNG));
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(muse.calls.length - callsBefore, 0, "karekoddan okunan faturada Muse çağrılmamalı");
      assert.equal(muse.queue.length, queuedBefore);
      assert.equal(r.json.documentType, "e_arsiv");
      assert.equal(r.json.receiptNo, "QRT2026000000042");
      assert.equal(r.json.merchantVkn, "1850098765");
      assert.equal(r.json.receiptDate, "2026-12-03");
      assert.equal(r.json.grandTotal, 1200);
      assert.equal(r.json.vatTotal, 200);
    },
  );

  test("Muse KDV oranı / miktar için null dönerse yanıtta vatRate 0, quantity 1 olur", async () => {
    muse.reply(
      opetFuel({
        receiptNo: "0911",
        lineItems: [{ description: "MOTORIN", quantity: null, grossAmount: 1800, vatRate: null, category: "fuel", isAlcoholOrPersonal: false }],
      }),
    );
    const r = await analyze("cmp_teknoyildiz");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.lineItems.length, 1);
    assert.equal(r.json.lineItems[0].vatRate, 0);
    assert.equal(r.json.lineItems[0].quantity, 1);
  });
});

/** Tek sayfalı, metin içeren en küçük geçerli PDF (sentetik e-Arşiv fatura görünümü). */
function minimalPdf(text: string) {
  const content = `BT /F1 18 Tf 72 760 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const entries = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}`;
  return Buffer.from(`${body}${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`, "latin1");
}

describe("gerçek core: PDF ve bir görselde birden çok fiş", { skip: !HAS_CORE && "services/core yok" }, () => {
  test("PDF fatura → ilk sayfa JPEG'e çevrilip Muse'a gider, önizleme JPEG olarak saklanır", async () => {
    muse.reply(opetFuel({ receiptNo: "0701", documentType: "e_arsiv" }));
    const callsBefore = muse.calls.length;
    const r = await analyze("cmp_teknoyildiz", minimalPdf(`E-ARSIV FATURA ${Date.now()}`), "fatura.pdf");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(muse.calls.length - callsBefore, 1);
    assert.deepEqual(muse.calls.at(-1)!.imageTypes, ["image/jpeg"]);
    assert.equal(r.json.receiptNo, "0701");
    assert.equal(r.json.extractionMethod, "ai");
    assert.match(r.json.imageUrl, /\.jpg$/);
    const preview = await fetch(baseUrl + r.json.imageUrl);
    assert.equal(preview.status, 200);
    assert.deepEqual([...new Uint8Array(await preview.arrayBuffer()).subarray(0, 3)], [0xff, 0xd8, 0xff]);
  });

  test("bir fotoğrafta iki fiş → iki kayıt; yanıt ilk fiş + additionalReceipts", async () => {
    muse.queue.push({ status: 200, content: JSON.stringify({ receipts: [
      opetFuel({ receiptNo: "0801" }),
      meyhane({ receiptNo: "0802", paymentMethod: "cash", cardLast4: null }),
    ] }) });
    const r = await analyze("cmp_teknoyildiz");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.receiptNo, "0801");
    assert.equal(r.json.additionalReceipts.length, 1);
    const second = r.json.additionalReceipts[0];
    assert.equal(second.receiptNo, "0802");
    assert.notEqual(second.id, r.json.id);
    const list = await api("GET", "/api/receipts?companyId=cmp_teknoyildiz");
    const numbers = list.json.receipts.map((x: any) => x.receiptNo);
    assert.ok(numbers.includes("0801") && numbers.includes("0802"));
  });

  test("bozuk PDF veya tanınmayan dosya → 415 ve anlaşılır mesaj; Muse çağrılmaz", async () => {
    const callsBefore = muse.calls.length;
    let r = await analyze("cmp_teknoyildiz", Buffer.from("%PDF-1.7\nbozuk"), "fatura.pdf");
    assert.equal(r.status, 415);
    assert.match(r.json.message, /PDF/);
    r = await analyze("cmp_teknoyildiz", Buffer.from("düz metin"), "fis.txt");
    assert.equal(r.status, 415);
    assert.match(r.json.message, /HEIC/);
    assert.equal(muse.calls.length, callsBefore);
  });
});

/** Konumlu metin satırlarından tek sayfalı PDF: her satır [x, metin] hücrelerinden oluşur (yalnız ASCII, Helvetica). */
function statementPdf(lines: Array<Array<[number, string]>>) {
  const escape = (text: string) => text.replace(/[\()]/g, (ch) => `\${ch}`);
  const content = lines
    .flatMap((cells, row) => cells.map(([x, text]) => `BT /F1 8 Tf ${x} ${800 - row * 12} Td (${escape(text)}) Tj ET`))
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(`${body}${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`, "latin1");
}

async function uploadStatement(companyId: string, file: Buffer, name: string) {
  const form = new FormData();
  form.append("companyId", companyId);
  form.append("file", new Blob([new Uint8Array(file)]), name);
  const res = await fetch(`${baseUrl}/api/statements/upload`, { method: "POST", body: form });
  return { status: res.status, json: (await res.json()) as any };
}

describe("gerçek core: PDF kredi kartı ekstresi", { skip: !HAS_CORE && "services/core yok" }, () => {
  // Sentetik hesap özeti: kart bölümü, devreden borç, "+" ile ödeme, taksit notu, nakit avans kırılımı, faiz, TOPLAM.
  const statement = (total: string): Array<Array<[number, string]>> => [
    [[28, "HESAP BILGILERI"]],
    [[28, "Hesap Kesim Tarihi"], [198, ": 2 Aralik 2026"]],
    [[34, "Kart Numarasi"], [176, ": 1234 56** **** 4821"]],
    [[40, "Islem Tarihi"], [104, "Islemler"], [387, "Tutar(TL)"], [442, "Kalan Tutar/Taksit"], [545, "Puan"]],
    [[104, "ONCEKI DONEM HESAP OZETI BORCU"], [389, "1.000,00"]],
    [[40, "03 Kasim 2026"], [105, "ODEME-INTERNET BANKACILIGI"], [396, "+1.000,00"]],
    [[40, "16 Temmuz 2026"], [105, "IYZICO"], [140, "*ORNEKMARKET.COM.TISTANBUL"], [240, "TR"], [400, "1.250,00"]],
    [[105, "3.750,00 TL'lik islemin 3 / 3 taksidi"]],
    [[40, "23 Kasim 2026"], [105, "KK DAN HAVALE-TR500006701000000012345678"], [400, "2.000,00"], [483, "2.000,00 / 1"]],
    [[105, "4.000,00 TL'lik islemin 1 / 2 taksidi"]],
    [[105, "KREDI KARTINDAN HAVALE ANAPARA"], [400, "1.900,00"]],
    [[105, "TAKSITLI NAKIT AVANS FAIZI"], [409, "100,00"]],
    [[40, "02 Aralik 2026"], [105, "DONEM FAIZI"], [405, "210,50"]],
    [[40, "TOPLAM"], [387, total]],
    [[12, "ORNEK BANKASI A.S."]],
  ];

  test("dijital PDF: kart, taksit toplamı, nakit avans ve faiz ayrılır; kırılım satırları tekrar sayılmaz; TOPLAM sağlanır", async () => {
    const { status, json } = await uploadStatement("cmp_teknoyildiz", statementPdf(statement("3.460,50")), "hesap-ozeti.pdf");
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.statement.format, "pdf");
    assert.equal(json.statement.totalCheck, "verified", json.statement.totalMessage);
    assert.deepEqual([json.statement.cards, json.statement.periodEnd], [["4821"], "2026-12-02"]);
    assert.match(json.message, /kuruşu kuruşuna/);
    assert.equal(json.imported, 3, "ödeme ve nakit avans kırılımları ayrı satır değil");
    assert.equal(json.skipped.length, 1);

    const by = (text: string) => json.transactions.find((t: any) => t.description.includes(text));
    const market = by("ORNEKMARKET");
    assert.deepEqual([market.date, market.amount, market.installmentInfo, market.installmentTotal, market.transactionKind],
      ["2026-07-16", 1250, "3/3", 3750, "purchase"]);
    const advance = by("HAVALE");
    assert.deepEqual([advance.transactionKind, advance.reconciliationStatus, advance.installmentInfo], ["cash_advance", "no_receipt_needed", "1/2"]);
    assert.doesNotMatch(advance.description, /TR\d{10,}/, "IBAN maskelenir");
    assert.deepEqual([by("DONEM FAIZI").transactionKind, by("DONEM FAIZI").reconciliationStatus], ["bank_fee", "no_receipt_needed"]);
  });

  test("dijital PDF: TOPLAM tutmazsa uyarı; metni olmayan (taranmış) PDF anlaşılır hata", async () => {
    const mismatch = await uploadStatement("cmp_teknoyildiz", statementPdf(statement("3.500,00")), "hesap-ozeti.pdf");
    assert.equal(mismatch.status, 200, JSON.stringify(mismatch.json));
    assert.equal(mismatch.json.statement.totalCheck, "mismatch");
    assert.match(mismatch.json.message, /tutmadı/);

    const scanned = await uploadStatement("cmp_teknoyildiz", statementPdf([]), "taranmis.pdf");
    assert.equal(scanned.status, 400);
    assert.match(scanned.json.message, /Taranmış/);
  });
});
