import { readFile } from "node:fs/promises";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import type { CoreAnalyzeInput } from "../types.ts";
import { readImageHeader } from "./imageDimensions.ts";
import { parseEArchiveQr } from "./parseEArchiveQr.ts";
import { readQrCodes } from "./readQrCodes.ts";

const maxPixels = 16_000_000;
/** Karekod görselin en az bu kadarını kaplıyorsa görselde başka belge olamaz (yalnız karekod kırpılmış/ekran görüntüsü). */
const QR_ONLY_AREA_RATIO = 0.25;

export type EArchiveQr = NonNullable<ReturnType<typeof parseEArchiveQr>>;

/** Görseldeki geçerli e-Arşiv karekodları; qrOnly: görsel neredeyse yalnızca karekoddan oluşuyor. */
export interface EArchiveQrScan {
  receipts: EArchiveQr[];
  qrOnly: boolean;
}

async function loadWebPDecoder() {
  const { default: decode, init } = await import("@jsquash/webp/decode.js");
  const wasmFile = new URL(import.meta.resolve("@jsquash/webp/codec/dec/webp_dec.wasm"));
  await init({ wasmBinary: Uint8Array.from(await readFile(wasmFile)).buffer });
  return decode;
}

let webpDecoder: ReturnType<typeof loadWebPDecoder> | undefined;

async function decodeWebP(bytes: Buffer) {
  const decode = await (webpDecoder ??= loadWebPDecoder());
  return decode(Uint8Array.from(bytes).buffer);
}

function compositeOnWhite(data: Uint8ClampedArray) {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 255) continue;
    const alpha = data[i + 3] / 255;
    const white = 255 * (1 - alpha);
    for (let channel = 0; channel < 3; channel++) data[i + channel] = data[i + channel] * alpha + white;
    data[i + 3] = 255;
  }
  return data;
}

const mimeTypes = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const none: EArchiveQrScan = { receipts: [], qrOnly: false };

export async function scanEArchiveQrs(input: Pick<CoreAnalyzeInput, "imageBase64" | "mimeType">): Promise<EArchiveQrScan> {
  const mimeType = input.mimeType.trim().toLowerCase().replace(/^image\/jpg$/, "image/jpeg");
  const base64 = input.imageBase64.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return none;

  try {
    const bytes = Buffer.from(base64, "base64");
    const header = readImageHeader(bytes);
    if (!header || mimeTypes[header.type] !== mimeType || header.width * header.height > maxPixels) return none;

    const image = header.type === "png" ? PNG.sync.read(bytes)
      : header.type === "jpg" ? jpeg.decode(bytes, { maxResolutionInMP: maxPixels / 1_000_000, maxMemoryUsageInMB: 192 })
      : await decodeWebP(bytes);
    const { width, height } = image;
    const codes = await readQrCodes(compositeOnWhite(new Uint8ClampedArray(image.data)), width, height);
    const valid = codes.flatMap((code) => {
      const parsed = parseEArchiveQr(code.text);
      return parsed ? [{ parsed, area: code.area }] : [];
    });
    const coveredArea = valid.reduce((sum, { area }) => sum + area, 0);
    return { receipts: valid.map(({ parsed }) => parsed), qrOnly: valid.length > 0 && coveredArea >= QR_ONLY_AREA_RATIO * width * height };
  } catch {
    // Unreadable images and QR payloads continue through the existing Muse flow.
    return none;
  }
}
