"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { USE_MOCK, api } from "@/lib/api";
import { useApp } from "../app-provider";
import { CEKIM_KEY, SCENES, SUNUM_SCENES, type Director, type FocusOptions, type Query } from "./scenes";

/**
 * Çekim modu (demo videosu): uygulama ekran boyunda bir sahneye konur; kamera (CSS transform) sahnede kutulara
 * yakınlaşır, kayar ve sahte imleç düğmelere basar. Yazı / altyazı göstermez. Yalnız örnek (mock) modda ve /cekim
 * sayfasındaki düğmeyle başlar; Muse Glimmer'ı hiç çağırmaz (kota kuralı).
 */

interface Camera {
  s: number;
  x: number;
  y: number;
}

interface Plan {
  scenes: string[];
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
const SEEN_TOUR = "komcular.tour.seen";

class Aborted extends Error {}

function readPlan(): Plan | null {
  if (!USE_MOCK) return null;
  try {
    const raw = window.sessionStorage.getItem(CEKIM_KEY);
    const plan = raw ? (JSON.parse(raw) as Plan) : null;
    return plan && Array.isArray(plan.scenes) && plan.scenes.length > 0 ? plan : null;
  } catch {
    return null;
  }
}

/** Kutunun ekrandaki yeri; `display: contents` işaretinde çocukların birleşik alanı. Görünmüyorsa null. */
function screenRect(el: Element): Rect | null {
  const rects =
    getComputedStyle(el).display === "contents"
      ? Array.from(el.children).map((c) => c.getBoundingClientRect())
      : [el.getBoundingClientRect()];
  const visible = rects.filter((r) => r.width > 0 && r.height > 0);
  if (visible.length === 0) return null;
  const left = Math.min(...visible.map((r) => r.left));
  const top = Math.min(...visible.map((r) => r.top));
  const right = Math.max(...visible.map((r) => r.right));
  const bottom = Math.max(...visible.map((r) => r.bottom));
  return { left, top, width: right - left, height: bottom - top };
}

function union(rects: Rect[]): Rect {
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.left + r.width));
  const bottom = Math.max(...rects.map((r) => r.top + r.height));
  return { left, top, width: right - left, height: bottom - top };
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

function resolveOne(q: Query): Element | null {
  if (typeof q === "function") return q();
  for (const el of Array.from(document.querySelectorAll(q))) if (screenRect(el)) return el;
  return null;
}

export function CekimStage({ children }: { children: ReactNode }) {
  const [plan] = useState<Plan | null>(readPlan);
  const active = plan !== null;
  const router = useRouter();
  const pathname = usePathname();
  const app = useApp();

  const pathRef = useRef(pathname);
  const appRef = useRef(app);
  useEffect(() => {
    pathRef.current = pathname;
    appRef.current = app;
  });

  const stageRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const curtainRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!plan) return;
    const ctl = { aborted: false };
    const cam: Camera = { s: 1, x: 0, y: 0 };
    const cursor = { x: window.innerWidth * 0.62, y: window.innerHeight * 0.7 };

    const check = () => {
      if (ctl.aborted) throw new Aborted();
    };
    const wait = async (ms: number) => {
      await new Promise((r) => setTimeout(r, ms));
      check();
    };

    const paintCursor = (dur: number) => {
      const el = cursorRef.current;
      if (!el) return;
      el.style.transition = dur > 0 ? `transform ${dur}ms ${EASE}` : "none";
      el.style.transform = `translate(${cursor.x}px, ${cursor.y}px) scale(${1 / cam.s})`;
    };

    const setCam = async (next: Camera, dur: number) => {
      const stage = stageRef.current;
      if (!stage) return;
      cam.s = next.s;
      cam.x = next.x;
      cam.y = next.y;
      stage.style.transition = dur > 0 ? `transform ${dur}ms ${EASE}` : "none";
      stage.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.s})`;
      paintCursor(dur);
      if (dur > 0) await wait(dur + 40);
    };

    /** Kutunun sahnedeki (dönüşümsüz) yeri. */
    const stageRect = (el: Element): Rect | null => {
      const r = screenRect(el);
      if (!r) return null;
      return { left: (r.left - cam.x) / cam.s, top: (r.top - cam.y) / cam.s, width: r.width / cam.s, height: r.height / cam.s };
    };

    const find = async (q: Query, timeout = 8000): Promise<Element> => {
      const until = performance.now() + timeout;
      for (;;) {
        check();
        const el = resolveOne(q);
        if (el) return el;
        if (performance.now() > until) throw new Error(`Çekim: kutu bulunamadı (${typeof q === "string" ? q : "işlev"})`);
        await wait(100);
      }
    };

    /** Kutu ekranda değilse kaydırıcıyı (ve çekmece gibi iç kaydırıcıları) yumuşakça kaydırır. */
    const reveal = async (el: Element) => {
      const r = stageRect(el);
      if (!r) return;
      const vh = window.innerHeight;
      if (r.top >= 8 && r.top + r.height <= vh - 8) return;
      const target = getComputedStyle(el).display === "contents" ? (el.firstElementChild ?? el) : el;
      target.scrollIntoView({ block: r.height > vh * 0.8 ? "start" : "center", behavior: "smooth" });
      await wait(900);
    };

    const focus = async (q: Query | Query[], o: FocusOptions = {}) => {
      const queries = Array.isArray(q) ? q : [q];
      let els: Element[];
      try {
        els = await Promise.all(queries.map((x) => find(x, o.optional ? 2500 : 8000)));
      } catch (err) {
        if (o.optional && !(err instanceof Aborted)) return;
        throw err;
      }
      await reveal(els[0]);
      const rects = els.map(stageRect).filter((r): r is Rect => r !== null);
      if (rects.length === 0) return;
      const r = union(rects);
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = o.pad ?? 48;
      const s = clamp(Math.min((vw - 2 * pad) / r.width, (vh - 2 * pad) / r.height), 1, o.zoom ?? 2.2);
      const tall = r.height * s > vh - 2 * pad;
      const x = clamp(vw / 2 - s * (r.left + r.width / 2), vw - s * vw, 0);
      const y = clamp(tall ? pad - s * r.top : vh / 2 - s * (r.top + r.height / 2), vh - s * vh, 0);
      await setCam({ s, x, y }, o.dur ?? 1400);
      if (o.hold) await wait(o.hold);
    };

    const wide = async (dur = 1200) => setCam({ s: 1, x: 0, y: 0 }, dur);

    const moveCursor = async (el: Element, dur = 900) => {
      const r = stageRect(el);
      if (!r) return;
      cursor.x = r.left + r.width / 2;
      cursor.y = r.top + r.height / 2;
      if (cursorRef.current) cursorRef.current.style.opacity = "1";
      paintCursor(dur);
      await wait(dur + 60);
    };

    const ripple = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const dot = document.createElement("div");
      dot.className = "pointer-events-none absolute z-[201] size-14 rounded-full bg-altin-500/45 ring-2 ring-altin-500";
      dot.style.left = `${cursor.x - 28}px`;
      dot.style.top = `${cursor.y - 28}px`;
      stage.appendChild(dot);
      dot
        .animate(
          [
            { transform: `scale(${0.3 / cam.s})`, opacity: 1 },
            { transform: `scale(${1.1 / cam.s})`, opacity: 0 },
          ],
          { duration: 650, easing: "ease-out" },
        )
        .finished.finally(() => dot.remove());
    };

    const hover = async (q: Query) => {
      const el = await find(q);
      await reveal(el);
      await moveCursor(el);
    };

    const click = async (q: Query) => {
      const el = await find(q);
      await reveal(el);
      await moveCursor(el);
      await wait(180);
      ripple();
      (el as HTMLElement).click();
      await wait(450);
    };

    const select = async (q: Query, value: string) => {
      const el = (await find(q, 4000).catch(() => null)) as HTMLSelectElement | null;
      if (!el) return;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(el, value);
      el.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(150);
    };

    const attach = async (q: Query, file: File) => {
      const input = (document.querySelector(typeof q === "string" ? q : "input[type=file]") ?? (typeof q === "function" ? q() : null)) as HTMLInputElement | null;
      if (!input) throw new Error("Çekim: dosya alanı bulunamadı");
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(300);
    };

    const waitPath = async (path: string, timeout = 8000) => {
      const until = performance.now() + timeout;
      while (pathRef.current !== path) {
        if (performance.now() > until) throw new Error(`Çekim: ${path} açılmadı`);
        await wait(80);
      }
    };

    const curtain = async (opacity: number, dur: number) => {
      const el = curtainRef.current;
      if (!el) return;
      el.style.transition = `opacity ${dur}ms ease`;
      el.style.opacity = String(opacity);
      await wait(dur + 30);
    };

    /** Sahne başı: perde iner, örnek veriler sıfırlanır, mükellef seçilir, ekran açılır, perde kalkar. */
    const start = async (href: string, companyId = "cmp_teknoyildiz") => {
      await curtain(1, 450);
      await api.resetDemo();
      check();
      window.localStorage.setItem(SEEN_TOUR, "1");
      window.localStorage.removeItem("komcular.tour");
      appRef.current.setCompanyId(companyId);
      appRef.current.refresh();
      const path = href.split("?")[0];
      router.push(href);
      await waitPath(path);
      await setCam({ s: 1, x: 0, y: 0 }, 0);
      if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
      await wait(1400);
      // Kayıt aracı ilk kareyi buradan alır (öncesi boş perde).
      document.documentElement.dataset.cekim = "oynuyor";
      await curtain(0, 600);
    };

    const go = async (href: string) => {
      router.push(href);
      await waitPath(href.split("?")[0]);
      await wait(900);
    };

    const director: Director = {
      start,
      go,
      wait,
      find,
      focus,
      wide,
      hover,
      click,
      select,
      attach,
      waitPath,
      company: () => appRef.current.company,
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      ctl.aborted = true;
      window.sessionStorage.removeItem(CEKIM_KEY);
      // Tam yenileme bilerek: sahne, kamera ve imleç temizce kalksın.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/cekim";
    };
    window.addEventListener("keydown", onKey);

    (async () => {
      document.documentElement.dataset.cekim = "hazirlik";
      paintCursor(0);
      for (const id of plan.scenes) {
        const scene = [...SUNUM_SCENES, ...SCENES].find((s) => s.id === id);
        if (scene) await scene.run(director);
      }
      await wide(1400);
      await wait(1200);
      window.sessionStorage.removeItem(CEKIM_KEY);
      document.documentElement.dataset.cekim = "bitti";
    })().catch((err) => {
      if (err instanceof Aborted) return;
      console.error(err);
      document.documentElement.dataset.cekim = "hata";
      void curtain(0, 300).catch(() => undefined);
    });

    return () => {
      ctl.aborted = true;
      window.removeEventListener("keydown", onKey);
    };
  }, [plan, router]);

  return (
    <>
      {active && (
        <style>{`html, body { overflow: hidden !important; }
* { scrollbar-width: none !important; cursor: none !important; }
*::-webkit-scrollbar { display: none !important; }
nextjs-portal { display: none !important; }`}</style>
      )}
      <div
        ref={stageRef}
        className={active ? "fixed inset-0 overflow-hidden bg-zemin will-change-transform" : "contents"}
        style={active ? { transformOrigin: "0 0", transform: "translate(0px, 0px) scale(1)" } : undefined}
      >
        <div ref={scrollerRef} className={active ? "absolute inset-0 overflow-y-auto overflow-x-hidden" : "contents"}>
          {children}
        </div>
        {active && (
          <div ref={cursorRef} className="pointer-events-none absolute left-0 top-0 z-[200] transition-opacity duration-300" style={{ transformOrigin: "0 0", opacity: 0 }} aria-hidden>
            <svg width="30" height="34" viewBox="0 0 30 34" className="drop-shadow-[0_3px_6px_rgba(11,21,48,0.35)]">
              <path d="M3 2l22 15.5-10 1.6 6.2 11.6-4.3 2.3-6.2-11.7-7.7 6.8z" fill="#0b1530" stroke="#ffffff" strokeWidth="2.2" strokeLinejoin="round" />
            </svg>
          </div>
        )}
      </div>
      {active && <div ref={curtainRef} className="pointer-events-none fixed inset-0 z-[300] bg-zemin" style={{ opacity: 1 }} aria-hidden />}
    </>
  );
}
