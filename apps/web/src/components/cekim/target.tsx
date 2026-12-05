import type { ReactNode } from "react";

/** Çekim modunda kameranın odaklanacağı kutuyu işaretler; düzeni bozmaz (display: contents). */
export function CekimTarget({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div data-cekim={id} className="contents">
      {children}
    </div>
  );
}
