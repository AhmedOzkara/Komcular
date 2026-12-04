import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { analyzeReceiptWithCore, type CoreAnalyzeInput } from "./index.ts";

const sampleFile = new URL("./samples/fis1.jpg", import.meta.url);
const doubleExtensionFile = new URL("./samples/fis1.jpg.jpeg", import.meta.url);
const envFile = new URL("../../.env", import.meta.url);
const outputDir = new URL("../../docs/sample-outputs/", import.meta.url);
const outputFile = new URL("fis1.json", outputDir);

const company: CoreAnalyzeInput["company"] = {
  id: "cmp_teknoyildiz",
  name: "TeknoYıldız Yazılım Ltd. Şti.",
  vkn: "8360123456",
  naceCode: "62.01",
  naceDescription: "Bilgisayar Programlama",
  ledgerType: "bilanco",
  companyCardLast4: ["4821"],
  vehicles: [{ plate: "34 TKN 01", vehicleType: "binek" }],
};

async function readSample() {
  try {
    return await readFile(sampleFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return readFile(doubleExtensionFile);
  }
}

try {
  const [image, envContents] = await Promise.all([readSample(), readFile(envFile, "utf8")]);
  const env = parseEnv(envContents);
  for (const name of ["MUSE_GLIMMER_API_URL", "MUSE_GLIMMER_API_KEY", "MUSE_GLIMMER_MODEL"]) {
    const value = env[name]?.trim();
    if (!value) throw new Error(`.env dosyasında ${name} eksik.`);
    process.env[name] = value;
  }

  const result = await analyzeReceiptWithCore({
    imageBase64: image.toString("base64"),
    mimeType: "image/jpeg",
    imageHash: createHash("sha256").update(image).digest("hex"),
    company,
    existingFingerprints: [],
  });

  const json = JSON.stringify(result, null, 2);
  await mkdir(outputDir, { recursive: true });
  await writeFile(outputFile, `${json}\n`, "utf8");
  console.log(json);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
