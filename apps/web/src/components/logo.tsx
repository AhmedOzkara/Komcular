import Image from "next/image";
import { PRODUCT_NAME } from "@/lib/config";
import { cn } from "@/lib/format";

/**
 * Logo: public/logo.png (geçici). Değiştirmek için yalnızca o dosyayı değiştirin.
 * Görsel 2:1; kare kutuda ortalanıp kırpılır, böylece "D" harfi her boyutta ortada kalır.
 */
export function LogoMark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn("relative inline-block shrink-0 overflow-hidden rounded-lg bg-lacivert-950", className)}
      style={{ width: size, height: size }}
    >
      {/* Görselde "D" yüksekliğin ~%37'si; 1,6 kat yakınlaştırınca küçük boyutta da okunur. */}
      <Image src="/logo.png" alt="" fill sizes={`${size * 2}px`} className="scale-160 object-cover" priority />
    </span>
  );
}

/** "Defterdar AI" yazısı: "AI" altın vurgu. `onDark` lacivert zeminde beyaz yazar. */
export function Wordmark({ onDark = false, className }: { onDark?: boolean; className?: string }) {
  const [main, ...rest] = PRODUCT_NAME.split(" ");
  return (
    <span className={cn("font-bold tracking-tight", onDark ? "text-white" : "text-lacivert-950", className)}>
      {main}
      {rest.length > 0 && <span className={onDark ? "text-altin-300" : "text-altin-700"}> {rest.join(" ")}</span>}
    </span>
  );
}
