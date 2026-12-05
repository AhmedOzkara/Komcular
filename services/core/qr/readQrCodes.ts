import { readFile } from "node:fs/promises";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";

/** Okunan karekod ve görseldeki kapladığı alan (piksel²). */
export interface QrCode {
  text: string;
  area: number;
}

let ready: Promise<unknown> | undefined;

function loadReader() {
  ready ??= readFile(new URL(import.meta.resolve("zxing-wasm/reader/zxing_reader.wasm"))).then((wasm) =>
    prepareZXingModule({
      overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer },
      fireImmediately: true,
    }));
  return ready;
}

/**
 * Görseldeki tüm karekodları okur (ZXing). e-Arşiv karekodları çok veri taşıdığından yoğundur; PDF'lere çoğu zaman
 * modül başına bir piksel ve kenar boşluğu olmadan gömülür. Bu kodları basit okuyucular (jsQR) çözemiyor.
 */
export async function readQrCodes(rgba: Uint8ClampedArray, width: number, height: number): Promise<QrCode[]> {
  await loadReader();
  const image = { data: rgba, width, height, colorSpace: "srgb" } as ImageData;
  const results = await readBarcodes(image, { formats: ["QRCode"], tryHarder: true, maxNumberOfSymbols: 10 });
  return results.filter((result) => result.isValid && result.text).map(({ text, position }) => {
    const points = [position.topLeft, position.topRight, position.bottomLeft, position.bottomRight];
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return { text, area: (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) };
  });
}
