import { imageSize } from "image-size";

type ImageHeader = { width: number; height: number; type: "jpg" | "png" | "webp" };

export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  try {
    const { width, height, type } = imageSize(bytes);
    if ((type === "png" || type === "jpg" || type === "webp") && width > 0 && height > 0) {
      return { width, height, type };
    }
  } catch {
    // Missing or malformed image headers are handled by the caller.
  }
  return null;
}

export function readImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const header = readImageHeader(bytes);
  return header && { width: header.width, height: header.height };
}
