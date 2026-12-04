import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { extractReceiptWithMuseGlimmer, museSettings, type MuseUsage } from "./museGlimmerClient.ts";
import { readImageDimensions } from "./qr/imageDimensions.ts";
import type { CoreAnalyzeInput, ExtractedLine, ExtractedReceipt } from "./types.ts";

const openRouterCatalog = "https://openrouter.ai/api/v1/models";
const tcmbRates = "https://www.tcmb.gov.tr/kurlar/today.xml";

const mimeTypes: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
};
const groups = ["Akaryakıt", "Restoran", "Market", "e-Arşiv", "Diğer"] as const;
type Group = typeof groups[number];
const scoredFields = [
  "documentType", "hasNonFiscalNotice", "receiptDate", "subtotal", "vatTotal", "grandTotal",
  "plateDetected", "paymentMethod", "lineCount",
] as const;
const scoredLineFields = ["description", "quantity", "grossAmount", "vatRate", "category", "isAlcoholOrPersonal"] as const;
type Expected = Partial<Pick<ExtractedReceipt, Exclude<typeof scoredFields[number], "lineCount">>> & {
  lineCount?: number;
  lineItems?: Array<Partial<Pick<ExtractedLine, typeof scoredLineFields[number]>>>;
  group?: Group;
};
type Prices = { prompt: number; completion: number; source: string };
type ExchangeRate = { value: number; source: string; date: string };

interface Measurement {
  name: string;
  group: Group;
  bytes: number;
  dimensions: ReturnType<typeof readImageDimensions>;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
  seconds: number;
  receipt: ExtractedReceipt | null;
  accuracy: { correct: number; total: number } | null;
}

const company: CoreAnalyzeInput["company"] = {
  id: "cmp_teknoyildiz", name: "TeknoYıldız Yazılım Ltd. Şti.", vkn: "8360123456", naceCode: "62.01",
  naceDescription: "Bilgisayar Programlama", ledgerType: "bilanco", companyCardLast4: ["4821"],
  vehicles: [{ plate: "34 TKN 01", vehicleType: "binek" }],
};

function numericRate(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

async function catalogPrices({ url, key, model }: ReturnType<typeof museSettings>): Promise<Prices | null> {
  if (url.origin !== "https://openrouter.ai") return null;
  try {
    const response = await fetch(openRouterCatalog, {
      headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const catalog = await response.json() as { data?: Array<{ id: string; pricing?: { prompt?: unknown; completion?: unknown } }> };
    const pricing = catalog.data?.find((entry) => entry.id === model)?.pricing;
    const prompt = numericRate(pricing?.prompt);
    const completion = numericRate(pricing?.completion);
    return prompt === null || completion === null ? null : { prompt, completion, source: openRouterCatalog };
  } catch {
    return null;
  }
}

async function exchangeRate(): Promise<ExchangeRate | null> {
  try {
    const response = await fetch(tcmbRates, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const xml = await response.text();
    const usd = xml.match(/<Currency\b[^>]*CurrencyCode="USD"[^>]*>([\s\S]*?)<\/Currency>/)?.[1];
    const value = numericRate(usd?.match(/<ForexSelling>([^<]+)<\/ForexSelling>/)?.[1]);
    const date = xml.match(/<Tarih_Date\b[^>]*\bTarih="([^"]+)"/)?.[1];
    return value !== null && value > 0 && date ? { value, source: tcmbRates, date } : null;
  } catch {
    return null;
  }
}

function classify(receipt: ExtractedReceipt | null, expected: Expected | undefined): Group {
  if (expected?.group && groups.includes(expected.group)) return expected.group;
  if (receipt?.documentType === "e_arsiv") return "e-Arşiv";
  if (receipt?.lineItems.some((item) => item.category === "fuel")) return "Akaryakıt";
  const merchant = receipt?.merchantName?.toLocaleLowerCase("tr-TR") ?? "";
  if (/market|migros|bim|\ba101\b|carrefour|hakmar|\bşok\b/u.test(merchant)) return "Market";
  if (/restoran|restaurant|lokanta|meyhane|kebap|kafe/u.test(merchant)) return "Restoran";
  return "Diğer";
}

function score(receipt: ExtractedReceipt | null, expected: Expected | undefined) {
  if (!expected) return null;
  const fields = scoredFields.filter((field) => Object.hasOwn(expected, field));
  const actual = receipt ? { ...receipt, lineCount: receipt.lineItems.length } : null;
  let correct = actual ? fields.filter((field) => actual[field] === expected[field]).length : 0;
  let total = fields.length;
  for (const [index, line] of (expected.lineItems ?? []).entries()) {
    const actualLine = receipt?.lineItems[index];
    for (const field of scoredLineFields) {
      if (!Object.hasOwn(line, field)) continue;
      total++;
      if (actualLine?.[field] === line[field]) correct++;
    }
  }
  return total ? { correct, total } : null;
}

function sumUsage(usages: MuseUsage[], field: "promptTokens" | "completionTokens" | "costUsd") {
  const counts = usages.map((usage) => usage[field]);
  return counts.length && counts.every((count) => count !== null) ? counts.reduce((sum, count) => sum + count, 0) : null;
}

async function measure(directory: string, name: string, expected: Expected | undefined): Promise<Measurement> {
  const image = await readFile(resolve(directory, name));
  const dimensions = readImageDimensions(image);
  const usages: MuseUsage[] = [];
  let receipt: ExtractedReceipt | null = null;
  const start = performance.now();
  if (dimensions) {
    try {
      receipt = await extractReceiptWithMuseGlimmer({
        imageBase64: image.toString("base64"), mimeType: mimeTypes[extname(name).toLowerCase()],
        imageHash: createHash("sha256").update(image).digest("hex"), company, existingFingerprints: [],
      }, (usage) => usages.push(usage));
    } catch (error) {
      console.error(`${name} ${error instanceof Error ? error.message : "Okuma başarısız."}`);
    }
  } else {
    console.error(`${name} Görsel boyutları okunamadı.`);
  }
  return {
    name, group: classify(receipt, expected), bytes: image.byteLength, dimensions, receipt,
    seconds: (performance.now() - start) / 1000,
    promptTokens: sumUsage(usages, "promptTokens"), completionTokens: sumUsage(usages, "completionTokens"),
    costUsd: sumUsage(usages, "costUsd"),
    accuracy: score(receipt, expected),
  };
}

function average(values: Array<number | null>) {
  const available = values.filter((value) => value !== null);
  return available.length ? available.reduce((sum, value) => sum + value, 0) / available.length : null;
}

function format(value: number | null | undefined, decimals: number) {
  return value == null ? "" : value.toFixed(decimals);
}

function column(text: string) {
  return text.replace(/[\r\n]/g, " ").replace(/\|/g, "\\|");
}

function report(rows: Measurement[], settings: ReturnType<typeof museSettings>, prices: Prices | null, currency: ExchangeRate | null) {
  function cost(row: Measurement) {
    if (!currency) return null;
    if (row.costUsd !== null) return row.costUsd * currency.value;
    if (!prices || row.promptTokens === null || row.completionTokens === null) return null;
    return (row.promptTokens * prices.prompt + row.completionTokens * prices.completion) * currency.value;
  }
  const successes = rows.filter((row) => row.receipt);
  const seconds = average(successes.map((row) => row.seconds));
  const correct = rows.reduce((sum, row) => sum + (row.accuracy?.correct ?? 0), 0);
  const scored = rows.reduce((sum, row) => sum + (row.accuracy?.total ?? 0), 0);
  const knownCosts = rows.map(cost).filter((value) => value !== null);
  const knownTotal = knownCosts.reduce((sum, value) => sum + value, 0);
  return [
    "# Muse Glimmer fiş başına maliyet ölçümü", "",
    `- Ölçüm zamanı ${new Date().toISOString()}`,
    `- Sağlayıcı ve model ${column(settings.url.hostname)} / ${column(settings.model)}`,
    `- Başarılı okuma ${successes.length}/${rows.length}`,
    `- Katalog fiyatı (USD/milyon token) ${prices ? `${prices.prompt * 1e6} girdi, ${prices.completion * 1e6} çıktı. [OpenRouter model kataloğu](${prices.source})` : ""}`,
    `- USD/TRY satış kuru ${currency ? `${currency.value} (${currency.date}). [TCMB kuru](${currency.source})` : ""}`,
    `- Doğrulanan alanlar ${scored ? `${correct}/${scored} (%${(correct * 100 / scored).toFixed(1)})` : ""}`, "",
    `- Maliyeti bilinen fişler ${knownCosts.length}/${rows.length}`,
    `- Maliyeti bilinen tüm denemelerin toplamı (TL) ${knownCosts.length ? format(knownTotal, 6) : ""}`,
    `- Başarısız denemeler dahil başarılı fiş başına maliyet (TL) ${successes.length && knownCosts.length === rows.length ? format(knownTotal / successes.length, 6) : ""}`, "",
    "| Fiş | Tür | KiB | Piksel | Girdi token | Çıktı token | Süre (sn) | Belge türü | Toplam | Doğru alan | TL |",
    "| --- | --- | ---: | --- | ---: | ---: | ---: | --- | ---: | --- | ---: |",
    ...rows.map((row) => `| ${column(row.name)} | ${row.group} | ${format(row.bytes / 1024, 1)} | ${row.dimensions ? `${row.dimensions.width}×${row.dimensions.height}` : ""} | ${row.promptTokens ?? ""} | ${row.completionTokens ?? ""} | ${format(row.seconds, 2)} | ${row.receipt?.documentType ?? "Okunamadı"} | ${format(row.receipt?.grandTotal, 2)} | ${row.accuracy ? `${row.accuracy.correct}/${row.accuracy.total}` : ""} | ${format(cost(row), 6)} |`),
    "", "## Ortalamalar", "",
    "| Tür | Okunan fiş | Girdi token | Çıktı token | Süre (sn) | TL/fiş |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...[...groups, "Tümü"].map((group) => {
      const measured = successes.filter((row) => group === "Tümü" || row.group === group);
      return `| ${group} | ${measured.length} | ${format(average(measured.map((row) => row.promptTokens)), 1)} | ${format(average(measured.map((row) => row.completionTokens)), 1)} | ${format(average(measured.map((row) => row.seconds)), 2)} | ${format(average(measured.map(cost)), 6)} |`;
    }),
    "", "## Yerel kurulum senaryosu", "",
    `- Aynı ortalama gecikmeyle tek sırada teorik kapasite ${seconds && seconds > 0 ? `${Math.floor(3600 / seconds)} fiş/saat` : ""}`,
    "- Ölçülen yerel GPU kapasitesi (fiş/saat)",
    "- Aylık sunucu bedeli (TL)", "",
    "TL hesabı varsa sağlayıcının bildirdiği ücreti, aksi durumda katalogdaki girdi ve çıktı token fiyatlarını kullanır. Tür ortalamaları başarılı okumaları kapsar. Boş hücreler ölçüm veya resmî fiyat bilgisi eksikliğini gösterir. Barındırılan API süresinden türetilen kapasite yerel GPU ölçümü değildir.", "",
  ].join("\n");
}

async function main() {
  const { values } = parseArgs({ options: {
    limit: { type: "string", default: "20" }, samples: { type: "string" }, report: { type: "string" }, expected: { type: "string" },
  } });
  const limit = Number(values.limit);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("--limit pozitif bir tamsayı olmalı.");
  const directory = values.samples ?? fileURLToPath(new URL("./samples/", import.meta.url));
  const destination = values.report ?? fileURLToPath(new URL("../../docs/cost-report.md", import.meta.url));
  const expected = values.expected ? JSON.parse(await readFile(values.expected, "utf8")) as Record<string, Expected> : {};
  const files = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && Object.hasOwn(mimeTypes, extname(entry.name).toLowerCase()))
    .map((entry) => entry.name).sort().slice(0, limit);
  if (!files.length) throw new Error("Ölçülecek JPEG, PNG veya WebP fişi bulunamadı.");

  const settings = museSettings();
  const [prices, currency] = await Promise.all([
    catalogPrices(settings), settings.url.origin === "https://openrouter.ai" ? exchangeRate() : null,
  ]);
  const rows: Measurement[] = [];
  for (const name of files) rows.push(await measure(directory, name, Object.hasOwn(expected, name) ? expected[name] : undefined));
  await writeFile(destination, report(rows, settings, prices, currency), "utf8");
  console.log(`${rows.filter((row) => row.receipt).length}/${rows.length} fiş okundu. Rapor ${destination}`);
  if (rows.some((row) => row.receipt === null)) process.exitCode = 1;
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
