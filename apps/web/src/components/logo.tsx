import Image from "next/image";
import { PRODUCT_NAME } from "@/lib/config";
import { cn } from "@/lib/format";

/**
 * Logo: public/logo.png (geçici, 1200×600). Değiştirmek için o dosyayı değiştirin ve
 * aşağıdaki MARK_CENTER değerlerini yeni görseldeki işaretin merkezine göre güncelleyin.
 *
 * "D" görselin tam ortasında değil: merkezi (603, 285) piksel. Kare kutuda ortalamak için
 * görsel ZOOM kadar büyütülür ve kayma kadar ters yöne kaydırılır.
 */
const LOGO_SIZE = { w: 1200, h: 600 };
const MARK_CENTER = { x: 603, y: 285 };
const ZOOM = 1.6;

// object-cover kare kutuda görselin yüksekliği = kutu kenarı (S). Kayma S cinsinden:
const OFFSET_X = ((MARK_CENTER.x - LOGO_SIZE.w / 2) / LOGO_SIZE.h) * ZOOM * 100;
const OFFSET_Y = ((MARK_CENTER.y - LOGO_SIZE.h / 2) / LOGO_SIZE.h) * ZOOM * 100;
const MARK_TRANSFORM = `translate(${-OFFSET_X}%, ${-OFFSET_Y}%) scale(${ZOOM})`;

export function LogoMark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn("relative inline-block shrink-0 overflow-hidden rounded-lg bg-lacivert-950", className)}
      style={{ width: size, height: size }}
    >
      <Image
        src="/logo.png"
        alt=""
        fill
        sizes={`${size * 2}px`}
        className="object-cover"
        style={{ transform: MARK_TRANSFORM }}
        priority
      />
    </span>
  );
}

/** "DefterdarAI" yazısı: "AI" altın vurgu, bitişik. `onDark` lacivert zeminde beyaz yazar. */
export function Wordmark({ onDark = false, className }: { onDark?: boolean; className?: string }) {
  const m = /^(.*?)(AI)$/.exec(PRODUCT_NAME);
  const [main, suffix] = m ? [m[1], m[2]] : [PRODUCT_NAME, ""];
  return (
    <span className={cn("font-bold tracking-tight", onDark ? "text-white" : "text-lacivert-950", className)}>
      {main}
      {suffix && <span className={onDark ? "text-altin-300" : "text-altin-700"}>{suffix}</span>}
    </span>
  );
}
