import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import type { CoreAnalyzeInput } from "../types.ts";
import { readImageHeader } from "./imageDimensions.ts";
import { parseEArchiveQr } from "./parseEArchiveQr.ts";

const maxPixels = 16_000_000;
const readQrCode: typeof import("jsqr").default = createRequire(import.meta.url)("jsqr");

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
  }
  return data;
}

const mimeTypes = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export async function extractEArchiveQr(input: Pick<CoreAnalyzeInput, "imageBase64" | "mimeType">) {
  const mimeType = input.mimeType.trim().toLowerCase().replace(/^image\/jpg$/, "image/jpeg");
  const base64 = input.imageBase64.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;

  try {
    const bytes = Buffer.from(base64, "base64");
    const header = readImageHeader(bytes);
    if (!header || mimeTypes[header.type] !== mimeType || header.width * header.height > maxPixels) return null;

    const image = header.type === "png" ? PNG.sync.read(bytes)
      : header.type === "jpg" ? jpeg.decode(bytes, { maxResolutionInMP: maxPixels / 1_000_000, maxMemoryUsageInMB: 192 })
      : await decodeWebP(bytes);
    const { width, height } = image;
    const pixels = compositeOnWhite(new Uint8ClampedArray(image.data));
    const code = readQrCode(pixels, width, height);
    return code ? parseEArchiveQr(code.data) : null;
  } catch {
    // Unreadable images and QR payloads continue through the existing Muse flow.
    return null;
  }
}
