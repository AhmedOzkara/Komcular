import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { SummaryRejectedError, numbersIn, unknownNumbers, writeCompanySummaryWithMuse } from "./companySummary.ts";

// Sentetik mükellef bilgisi; gerçek veri değildir.
const facts = {
  mukellef: "Örnek Ltd.",
  kdvSonGun: "2027-01-28",
  kdvSonGuneKalanGun: 54,
  belgeler: { toplam: 12, onOnayli: 5, hatali: 1 },
  tutarlarTL: { belgeToplami: 4850, indirilecekKdv: 742.37 },
  ekstre: { satir: 9, belgesiEksik: 2, kapsamaYuzdesi: 78 },
};

test("numbersIn Türk biçimli tutar, yüzde ve tarihleri okur", () => {
  assert.deepEqual(numbersIn("4.850,00 TL, %78, 28.01.2027, 12 belge, 742,37"), [4850, 78, 28, 1, 2027, 12, 742.37]);
  assert.deepEqual(numbersIn("12.000 TL sınırı"), [12000]);
});

test("unknownNumbers verilmeyen rakamı yakalar, verilenleri geçirir", () => {
  assert.deepEqual(unknownNumbers("12 belgenin 5'i ön onaylı, toplam 4.850,00 TL. Son gün 28 Ocak 2027 (54 gün).", facts), []);
  assert.deepEqual(unknownNumbers("Ekstrede %78 kapsama, 2 eksik belge.", facts), []);
  assert.deepEqual(unknownNumbers("Toplam 5.100,00 TL", facts), [5100]);
  assert.deepEqual(unknownNumbers("KDV 742,40 TL", facts), [742.4]);
});

// Sahte Muse Glimmer (OpenAI uyumlu) sunucusu: gerçek API'ye istek gitmez.
let reply = "";
let lastBody: any = null;
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    lastBody = JSON.parse(raw);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: reply } }], usage: { prompt_tokens: 300, completion_tokens: 80 } }));
  });
});

before(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.MUSE_GLIMMER_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  process.env.MUSE_GLIMMER_API_KEY = "test-key";
  process.env.MUSE_GLIMMER_MODEL = "muse-glimmer-test";
});
after(() => server.close());

test("writeCompanySummaryWithMuse: yalnız metin gönderir, geçerli özeti döner", async () => {
  reply = '```json\n{"summary": "12 belgenin 5 tanesi ön onaylı; 1 belge hatalı.", "nextSteps": ["Hatalı belgeyi inceleyin", "2 eksik belgeyi isteyin", "a", "b"]}\n```';
  let usage: unknown = null;
  const out = await writeCompanySummaryWithMuse(facts, (u) => (usage = u));
  assert.equal(out.summary, "12 belgenin 5 tanesi ön onaylı; 1 belge hatalı.");
  assert.equal(out.nextSteps.length, 3);
  assert.equal(lastBody.model, "muse-glimmer-test");
  assert.equal(lastBody.temperature, 0);
  assert.ok(lastBody.messages[1].content.every((c: { type: string }) => c.type === "text"), "görsel gönderilmez");
  assert.match(lastBody.messages[1].content[0].text, /"belgeToplami":4850/);
  assert.equal((usage as { promptTokens: number }).promptTokens, 300);
});

test("writeCompanySummaryWithMuse: uydurulmuş rakam veya bozuk yanıt reddedilir", async () => {
  reply = '{"summary": "Bu ay 7.300,00 TL harcama var.", "nextSteps": []}';
  await assert.rejects(writeCompanySummaryWithMuse(facts), (e: unknown) => e instanceof SummaryRejectedError && /7300/.test(e.message));
  reply = "Özet: her şey yolunda";
  await assert.rejects(writeCompanySummaryWithMuse(facts), SummaryRejectedError);
  reply = '{"summary": "", "nextSteps": []}';
  await assert.rejects(writeCompanySummaryWithMuse(facts), SummaryRejectedError);
});
