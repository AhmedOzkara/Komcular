import type { Company } from "@/lib/types";

/** Çekim planı sessionStorage'da tutulur: /cekim sayfası yazar, panel okur. */
export const CEKIM_KEY = "komcular.cekim";

/** CSS seçici ya da kutuyu bulan işlev. */
export type Query = string | (() => Element | null);

export interface FocusOptions {
  /** En fazla yakınlaşma (varsayılan 2,2). */
  zoom?: number;
  /** Kutunun çevresinde bırakılan boşluk (px). */
  pad?: number;
  /** Kamera hareketinin süresi (ms). */
  dur?: number;
  /** Odaklandıktan sonra bekleme (ms). */
  hold?: number;
  /** Kutu yoksa sahne durmadan devam eder. */
  optional?: boolean;
}

export interface Director {
  /** Sahne başı: örnekleri sıfırlar, mükellefi seçer, ekranı açar (perde arkasında). */
  start(href: string, companyId?: string): Promise<void>;
  go(href: string): Promise<void>;
  wait(ms: number): Promise<void>;
  find(q: Query, timeout?: number): Promise<Element>;
  focus(q: Query | Query[], o?: FocusOptions): Promise<void>;
  wide(dur?: number): Promise<void>;
  hover(q: Query): Promise<void>;
  click(q: Query): Promise<void>;
  select(q: Query, value: string): Promise<void>;
  attach(q: Query, file: File): Promise<void>;
  waitPath(path: string, timeout?: number): Promise<void>;
  company(): Company | null;
}

export interface Scene {
  id: string;
  title: string;
  /** Sunumda hangi slaytın arkasında oynar. */
  slide: string;
  seconds: number;
  run(d: Director): Promise<void>;
}

export const tour = (id: string) => `[data-tour="${id}"]`;
export const cekim = (id: string) => `[data-cekim="${id}"]`;

/** Kapsam içinde yazısı `text` ile başlayan ilk görünür öğe (varsayılan: düğme ve bağlantı). */
export function byText(text: string, scope?: string, tags = "button, a, [role=tab]"): () => Element | null {
  return () => {
    const roots = scope ? Array.from(document.querySelectorAll(scope)) : [document];
    for (const root of roots) {
      for (const el of Array.from(root.querySelectorAll(tags))) {
        const t = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        const r = el.getBoundingClientRect();
        if (t.startsWith(text) && r.width > 0 && r.height > 0) return el;
      }
    }
    return null;
  };
}

/** Yazısında `text` geçen en küçük satır (tablo satırı ya da liste ögesi). */
function rowWith(text: string, scope: string): () => Element | null {
  return () => {
    const root = document.querySelector(scope);
    if (!root) return null;
    const rows = Array.from(root.querySelectorAll("tr, li")).filter((el) => (el.textContent ?? "").includes(text));
    return rows.at(-1) ?? null;
  };
}

/** WhatsApp'tan gönderilecek örnek akaryakıt fişi: mükellefin kayıtlı binek plakasıyla tuvalde çizilir. */
async function fuelReceipt(company: Company | null): Promise<File> {
  const plate = company?.vehicles[0]?.plate ?? "34 TKN 01";
  const card = company?.companyCardLast4[0] ?? "4821";
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 980;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fbf8f0";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#1d1d1f";
  g.textBaseline = "top";
  let y = 56;
  const line = (text: string, size = 28, align: "left" | "center" | "right" = "center", weight = 500) => {
    g.font = `${weight} ${size}px "Courier New", monospace`;
    g.textAlign = align;
    g.fillText(text, align === "center" ? 320 : align === "left" ? 48 : 592, y);
  };
  const pair = (l: string, r: string) => {
    line(l, 28, "left");
    line(r, 28, "right");
    y += 44;
  };
  line("OPET PETROLCULUK A.S.", 34, "center", 700);
  y += 50;
  line("MASLAK ISTASYONU / ISTANBUL", 24);
  y += 36;
  line("V.D. BOGAZICI  VKN 6440012345", 24);
  y += 64;
  pair("TARIH 05.12.2026", "SAAT 08:42");
  pair("FIS NO 4417", "");
  y += 16;
  line(`PLAKA: ${plate}`, 32, "left", 700);
  y += 64;
  g.fillRect(48, y, 544, 2);
  y += 28;
  pair("MOTORIN ULTRAMAX", "");
  pair("  52,08 LT x 48,00", "*2.500,00");
  y += 10;
  g.fillRect(48, y, 544, 2);
  y += 28;
  pair("TOPKDV", "*500,00");
  line("TOPLAM", 34, "left", 700);
  line("*3.000,00", 34, "right", 700);
  y += 70;
  pair("KREDI KARTI", `****${card}`);
  y += 40;
  line("MALI DEGERI YOKTUR DEGILDIR", 22);
  y += 34;
  line("TESEKKUR EDERIZ", 22);
  const blob = await new Promise<Blob>((resolve) => c.toBlob((b) => resolve(b!), "image/jpeg", 0.92));
  return new File([blob], "opet_akaryakit.jpg", { type: "image/jpeg" });
}

/** Kapalı katlanır kutuyu (ör. muhasebe kaydı) imleçle açar; zaten açıksa dokunmaz. */
async function expand(d: Director, scope: string) {
  const summary = () => document.querySelector(`${scope}:not([open]) > summary, ${scope} details:not([open]) > summary`);
  if (!summary()) return;
  await d.click(summary);
  await d.wait(400);
}

const PHONE_CHAT = `${tour("wa-telefon")} .wa-wallpaper`;

export const SCENES: Scene[] = [
  {
    id: "panel",
    title: "Mükellefler ve genel bakış",
    slide: "Nasıl çalışır / Müşterimiz",
    seconds: 26,
    async run(d) {
      await d.start("/mukellefler");
      await d.wait(700);
      await d.focus([tour("ozet-onay"), tour("ozet-eksik")], { zoom: 1.7, hold: 2400 });
      await d.focus(tour("mukellef-tablosu"), { zoom: 1.6, hold: 2200 });
      await d.click(rowWith("TeknoYıldız", tour("mukellef-tablosu")));
      await d.waitPath("/panel");
      await d.wide(900);
      await d.wait(900);
      await d.focus(tour("kdv-isleri"), { zoom: 1.9, hold: 2300 });
      await d.focus(tour("sirada-ne-var"), { zoom: 1.9, hold: 2300 });
      await d.focus(tour("son-belgeler"), { zoom: 1.7, hold: 2300, optional: true });
      await d.wide(1300);
      await d.wait(700);
    },
  },
  {
    id: "whatsapp",
    title: "Mükellef WhatsApp'tan fiş atar",
    slide: "Nasıl çalışır",
    seconds: 30,
    async run(d) {
      await d.start("/whatsapp");
      await d.select(`${tour("wa-demo-ayarlari")} select`, "vehicle_fuel");
      await d.focus(tour("wa-telefon"), { zoom: 1.35, hold: 900 });
      const file = await fuelReceipt(d.company());
      await d.hover('[aria-label="Belge ekle"]');
      await d.attach(`${tour("wa-telefon")} input[type=file]`, file);
      await d.wait(900);
      await d.click('[aria-label="Gönder"]');
      await d.focus(PHONE_CHAT, { zoom: 1.8, dur: 1200 });
      await d.find(byText("Fişi incele"), 20000);
      await d.wait(900);
      await d.focus(PHONE_CHAT, { zoom: 1.8, dur: 900, hold: 3200 });
      await d.wide(1100);
      await d.click(byText("Fişi incele"));
      await d.waitPath("/fisler");
      await d.wait(1100);
      await d.focus(cekim("fis-uyarilar"), { zoom: 1.9, hold: 2600 });
      await d.focus(cekim("fis-ayrim"), { zoom: 1.8, hold: 2600, optional: true });
      await d.wide(1200);
    },
  },
  {
    id: "arac",
    title: "Araç gideri: binek %70 / %30",
    slide: "Araç gideri",
    seconds: 24,
    async run(d) {
      await d.start("/fisler?id=rcp_1001");
      await d.wait(500);
      await d.focus(cekim("fis-foto"), { zoom: 1.9, hold: 2300 });
      await d.focus(cekim("fis-bilgi"), { zoom: 2, hold: 2300 });
      await d.focus(cekim("fis-uyarilar"), { zoom: 1.9, hold: 2300 });
      await d.focus(cekim("fis-ayrim"), { zoom: 1.9, hold: 2500, optional: true });
      await expand(d, cekim("fis-kayit"));
      await d.focus(cekim("fis-kayit"), { zoom: 1.8, hold: 2800 });
      await d.wide(1200);
    },
  },
  {
    id: "kkeg",
    title: "Alkollü içecek satırı KKEG'ye",
    slide: "KKEG",
    seconds: 22,
    async run(d) {
      await d.start("/fisler?id=rcp_1002");
      await d.wait(500);
      await d.focus(cekim("fis-foto"), { zoom: 1.9, hold: 2000 });
      await d.focus(cekim("fis-kalemler"), { zoom: 1.8, hold: 1700 });
      await d.focus(cekim("fis-kkeg-satiri"), { zoom: 2.6, hold: 2400, optional: true });
      await d.focus(cekim("fis-ayrim"), { zoom: 1.9, hold: 2200, optional: true });
      await expand(d, cekim("fis-kayit"));
      await d.focus(cekim("fis-kayit"), { zoom: 1.8, hold: 2600 });
      await d.wide(1200);
    },
  },
  {
    id: "ekstre",
    title: "Ekstre eşleştirme ve eksik fiş",
    slide: "Ekstre eşleştirme",
    seconds: 34,
    async run(d) {
      await d.start("/mutabakat");
      await d.focus(tour("ekstre-bos"), { zoom: 1.5, hold: 900, optional: true });
      await d.click(byText("Örnek ekstre yükle"));
      await d.find(tour("ekstre-kutulari"), 12000);
      await d.wide(900);
      await d.wait(600);
      await d.focus(tour("ekstre-kutulari"), { zoom: 1.8, hold: 2300 });
      await d.click(byText("Fişi yok", tour("ekstre-kutulari")));
      await d.wait(500);
      await d.focus(tour("ekstre-listesi"), { zoom: 1.6, hold: 1800 });
      const zara = rowWith("ZARA", tour("ekstre-listesi"));
      await d.focus(zara, { zoom: 2.1, hold: 1300 });
      await d.click(() => {
        const row = zara();
        return row ? Array.from(row.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes("WhatsApp")) ?? null : null;
      });
      await d.wait(1600);
      await d.wide(1000);
      await d.go("/whatsapp");
      await d.focus(tour("wa-telefon"), { zoom: 1.35, hold: 900 });
      await d.focus(PHONE_CHAT, { zoom: 1.8, hold: 3600 });
      await d.wide(1200);
    },
  },
  {
    id: "aktarim",
    title: "Muhasebe programına aktarım",
    slide: "Nasıl çalışır (4. adım)",
    seconds: 20,
    async run(d) {
      await d.start("/aktarim");
      await d.focus(tour("aktarim-belgeler"), { zoom: 1.6, hold: 2600 });
      await d.focus(tour("aktarim-programlar"), { zoom: 1.6, hold: 1200 });
      await d.hover(byText("Luca", tour("aktarim-programlar"), "button, a, label, [role=radio], div"));
      await d.wait(1400);
      await expand(d, cekim("aktarim-onizleme"));
      await d.wait(500);
      await d.focus(cekim("aktarim-onizleme"), { zoom: 1.6, hold: 3200 });
      await d.wide(1200);
    },
  },
];

/**
 * Sunum filmi (≈ 85 sn): pitch'te tek demo anı. Sahneler kısa tutuldu; konuşma metni filmdeki görüntülere göre
 * yazıldığı için süreleri değiştirirseniz sunumdaki konuşma notlarını da güncelleyin.
 */
export const SUNUM_SCENES: Scene[] = [
  {
    id: "s-panel",
    title: "Panel: bütün mükellefler tek ekranda",
    slide: "Demo",
    seconds: 10,
    async run(d) {
      await d.start("/mukellefler");
      await d.wait(300);
      await d.focus([tour("ozet-onay"), tour("ozet-eksik")], { zoom: 1.7, dur: 1100, hold: 1700 });
      await d.focus(tour("mukellef-tablosu"), { zoom: 1.6, dur: 1000, hold: 1300 });
      await d.click(rowWith("TeknoYıldız", tour("mukellef-tablosu")));
      await d.waitPath("/panel");
      await d.wide(700);
      await d.focus(tour("kdv-isleri"), { zoom: 1.9, dur: 1000, hold: 1500 });
    },
  },
  {
    id: "s-whatsapp-arac",
    title: "WhatsApp'tan fiş → binek araç %70 / %30",
    slide: "Demo",
    seconds: 26,
    async run(d) {
      await d.start("/whatsapp");
      await d.select(`${tour("wa-demo-ayarlari")} select`, "vehicle_fuel");
      await d.focus(tour("wa-telefon"), { zoom: 1.35, dur: 1000, hold: 300 });
      const file = await fuelReceipt(d.company());
      await d.hover('[aria-label="Belge ekle"]');
      await d.attach(`${tour("wa-telefon")} input[type=file]`, file);
      await d.wait(600);
      await d.click('[aria-label="Gönder"]');
      await d.focus(PHONE_CHAT, { zoom: 1.8, dur: 1000 });
      await d.find(byText("Fişi incele"), 20000);
      await d.wait(500);
      await d.focus(PHONE_CHAT, { zoom: 1.8, dur: 700, hold: 2600 });
      await d.wide(900);
      await d.click(byText("Fişi incele"));
      await d.waitPath("/fisler");
      await d.wait(900);
      await d.focus(cekim("fis-bilgi"), { zoom: 2, dur: 1100, hold: 1700 });
      await d.focus(cekim("fis-ayrim"), { zoom: 1.9, dur: 1100, hold: 2200, optional: true });
      await expand(d, cekim("fis-kayit"));
      await d.focus(cekim("fis-kayit"), { zoom: 1.8, dur: 1000, hold: 2000 });
    },
  },
  {
    id: "s-kkeg",
    title: "Restoran fişi: alkollü içecek KKEG'ye",
    slide: "Demo",
    seconds: 13,
    async run(d) {
      await d.start("/fisler?id=rcp_1002");
      await d.wait(300);
      await d.focus(cekim("fis-foto"), { zoom: 1.9, dur: 1000, hold: 1400 });
      await d.focus(cekim("fis-kalemler"), { zoom: 1.8, dur: 1000, hold: 1000 });
      await d.focus(cekim("fis-kkeg-satiri"), { zoom: 2.6, dur: 1000, hold: 2000, optional: true });
      await d.focus(cekim("fis-ayrim"), { zoom: 1.9, dur: 1000, hold: 1800, optional: true });
    },
  },
  {
    id: "s-ekstre",
    title: "Ekstre: fişi olmayan harcamayı mükellefe sor",
    slide: "Demo",
    seconds: 24,
    async run(d) {
      await d.start("/mutabakat");
      await d.click(byText("Örnek ekstre yükle"));
      await d.find(tour("ekstre-kutulari"), 12000);
      await d.wait(300);
      await d.focus(tour("ekstre-kutulari"), { zoom: 1.8, dur: 1000, hold: 1800 });
      await d.click(byText("Fişi yok", tour("ekstre-kutulari")));
      const zara = rowWith("ZARA", tour("ekstre-listesi"));
      await d.focus(zara, { zoom: 2.1, dur: 1000, hold: 900 });
      await d.click(() => {
        const row = zara();
        return row ? Array.from(row.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes("WhatsApp")) ?? null : null;
      });
      await d.wait(900);
      await d.wide(800);
      await d.go("/whatsapp");
      await d.focus(PHONE_CHAT, { zoom: 1.8, dur: 1100, hold: 3200 });
    },
  },
  {
    id: "s-aktarim",
    title: "Onaylananlar muhasebe programına",
    slide: "Demo",
    seconds: 12,
    async run(d) {
      await d.start("/aktarim");
      await d.focus(tour("aktarim-programlar"), { zoom: 1.6, dur: 1000, hold: 600 });
      await d.hover(byText("Luca", tour("aktarim-programlar"), "button, a, label, [role=radio], div"));
      await d.wait(700);
      await expand(d, cekim("aktarim-onizleme"));
      await d.wait(300);
      await d.focus(cekim("aktarim-onizleme"), { zoom: 1.6, dur: 1100, hold: 2400 });
      await d.wide(1300);
      await d.wait(600);
    },
  },
];
