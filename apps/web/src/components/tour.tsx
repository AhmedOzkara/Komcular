"use client";

import { ArrowLeft, ArrowRight, Compass, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui";

const KEY = "komcular.tour";
// Tur bu tarayıcıda bir kez başladıysa panele girişte kendiliğinden yeniden açılmaz.
const SEEN_KEY = "komcular.tour.seen";
const START_EVENT = "komcular:tour-start";

interface Step {
  href: string;
  /** Aydınlatılacak kutunun `data-tour` adı; birden çok verilirse ekranda görünen ilki. Yoksa kart ortada açılır. */
  target?: string | string[];
  /** Kutu bu ekranda yoksa (ör. örnek modda gizli kart) adım atlanır. */
  optional?: boolean;
  section: string;
  title: string;
  text: ReactNode;
}

/**
 * Deneme turu (yol haritası 3.2): sekmeler sırayla gezilir; her adımda yalnız anlatılan kutu aydınlanır, ekranın
 * geri kalanı karartılır. Tur hiçbir API'yi tetiklemez (Muse kotası): yalnız ekranları açar ve kutuları gösterir.
 */
const STEPS: Step[] = [
  {
    href: "/mukellefler",
    section: "Başlangıç",
    title: "Hoş geldiniz",
    text: (
      <>
        Bu tur, ekranları örnek mükelleflerle tek tek gezdirir. Her adımda yalnız anlatılan bölüm aydınlanır. İlerlemek için <b>İleri</b>&apos;ye ya da
        klavyede → tuşuna basın; turu istediğiniz an <b>Esc</b> ile kapatabilirsiniz.
      </>
    ),
  },
  {
    href: "/mukellefler",
    target: ["menu", "menu-mobil"],
    section: "Başlangıç",
    title: "Ana menü",
    text: "Bütün ekranlar buradan açılır: mükellefler, mükellefin genel bakışı, fişler, WhatsApp, ekstre kontrolü, programa aktarım ve büro ayarları. Tur bu sırayla ilerler.",
  },
  {
    href: "/mukellefler",
    target: "mukellef-secimi",
    section: "Başlangıç",
    title: "Hangi mükellefe bakıyorsunuz?",
    text: "Genel Bakış, Fişler, WhatsApp, Ekstre ve Aktarım ekranları burada seçili mükellefin bilgilerini gösterir. Başka bir mükellefe geçmek için listeden seçmeniz yeterli; yanında defter türü (Bilanço / İşletme) yazar.",
  },
  {
    href: "/mukellefler",
    target: "hizli-arama",
    section: "Başlangıç",
    title: "Hızlı arama",
    text: "Mükellef, fiş ya da ekran aramak için buraya tıklayın veya her ekranda Ctrl K kısayolunu kullanın.",
  },
  {
    href: "/mukellefler",
    target: "kullanici-menusu",
    section: "Başlangıç",
    title: "Profiliniz",
    text: "Rolünüzü (mali müşavir / eleman) buradan görürsünüz. Bu turu sonradan yeniden başlatmak için de bu menüdeki “Deneme turunu başlat”ı kullanın.",
  },

  // ---------------- Mükellefler ----------------
  {
    href: "/mukellefler",
    target: "ozet-onay",
    section: "Mükellefler",
    title: "Onayınızı bekleyen belgeler",
    text: "Sistemin vergi kurallarıyla kontrol edip sorun bulmadığı, “Ön Onaylı” havuzdaki belgelerin tüm mükelleflerdeki toplamı. VUK gereği yevmiyeye son kaydı siz onaylarsınız; sistem kendiliğinden kayıt atmaz.",
  },
  {
    href: "/mukellefler",
    target: "ozet-inceleme",
    section: "Mükellefler",
    title: "Bakmanız gereken belgeler",
    text: "Sistemin tek başına karar veremediği belgeler: kayıtsız plakaya yakıt, işle ilgisi şüpheli harcama ya da okunması belirsiz bir alan. Belgeyi açıp kararı siz verirsiniz.",
  },
  {
    href: "/mukellefler",
    target: "ozet-hatali",
    section: "Mükellefler",
    title: "Hatalı belgeler",
    text: "Gider yazılamayacak belgeler: 12.000 TL fatura sınırını aşan ÖKC fişi, daha önce gelmiş (mükerrer) fiş ya da okunamayan fotoğraf. Sınırı aşan fişte mükellefe WhatsApp'tan fatura istenir.",
  },
  {
    href: "/mukellefler",
    target: "ozet-eksik",
    section: "Mükellefler",
    title: "Fişi gelmeyen harcamalar",
    text: "Banka ya da kart ekstresinde görünen ama belgesi gelmeyen harcamaların sayısı. Bunları Ekstre Kontrolü ekranından mükelleften tek tıkla isteyebilirsiniz.",
  },
  {
    href: "/mukellefler",
    target: "hatirlatmalar",
    optional: true,
    section: "Mükellefler",
    title: "Hatırlatma önerileri",
    text: "Mükelleften istenmesi gerekenleri sistem kendisi çıkarır ve mesajı hazırlar: belgesi eksik harcama, gelmeyen kart ekstresi, uzun süredir belge göndermeyen mükellef. Mesajı okuyup isterseniz değiştirir, tek tıkla WhatsApp'tan gönderirsiniz. Hiçbir hatırlatma siz göndermeden gitmez.",
  },
  {
    href: "/mukellefler",
    target: "mukellef-arama",
    section: "Mükellefler",
    title: "Arama ve filtre",
    text: "Mükellefi adına, vergi numarasına ya da faaliyet alanına göre arayın. Büroda çalışıyorsanız “Bana atananlar” yalnız sizin baktığınız mükellefleri gösterir.",
  },
  {
    href: "/mukellefler",
    target: "mukellef-tablosu",
    section: "Mükellefler",
    title: "Mükellef listesi",
    text: "En çok iş bekleyen mükellef en üstte. Her satırda bu ayın KDV işlerinin ne kadarının bittiği, onay bekleyen, bakılacak, hatalı ve fişi gelmeyen belge sayısı görünür. Satıra tıklayınca mükellefin Genel Bakış ekranı açılır.",
  },
  {
    href: "/mukellefler",
    target: "sayfa-islemleri",
    optional: true,
    section: "Mükellefler",
    title: "Mükellefleri toplu ekleyin",
    text: "Muhasebe programınızdan aldığınız mükellef listesini (Excel ya da CSV) içe alın. Kaydetmeden önce önizleme gösterilir; mükellefleri tek tek yazmanıza gerek kalmaz.",
  },

  // ---------------- Genel Bakış ----------------
  {
    href: "/panel",
    target: "mukellef-ozeti",
    optional: true,
    section: "Genel Bakış",
    title: "Mükellef özeti",
    text: "Seçili mükellefin bu dönemdeki durumu tek bakışta. Rakamları kod hesaplar. “Yapay zekâ özeti” düğmesine basarsanız Muse Glimmer bunları kısa bir paragrafa döker; yazdığı her rakam koddaki rakamlarla denetlenir. Yapay zekâ yalnız siz basınca çalışır.",
  },
  {
    href: "/panel",
    target: "mukellef-hatirlatmalari",
    optional: true,
    section: "Genel Bakış",
    title: "Bu mükellefe hatırlatmalar",
    text: "Yalnız bu mükellef için önerilen hatırlatmalar. Mesajı düzeltip gönderebilir ya da öneriyi kapatabilirsiniz.",
  },
  {
    href: "/panel",
    target: "kdv-isleri",
    section: "Genel Bakış",
    title: "Bu ayın KDV işleri",
    text: "Dönemin belgelerinin yüzde kaçının onaylandığını ve beyanname son gününe kaç gün kaldığını gösterir. Alttaki üç kutu onaylanan belgeyi, bekleyen işi ve kalan günü verir.",
  },
  {
    href: "/panel",
    target: "sirada-ne-var",
    section: "Genel Bakış",
    title: "Sırada ne var?",
    text: "Mükellefin bekleyen işleri türüne göre: onayınızı bekleyen, bakmanız gereken, hatalı ve fişi gelmeyen. Bir satıra tıklayınca o listeye gidersiniz.",
  },
  {
    href: "/panel",
    target: "son-belgeler",
    section: "Genel Bakış",
    title: "Son gelen belgeler",
    text: "Mükelleften gelen son beş belge ve durumu. Başlıktaki not, kaç belgenin karekoddan ya da e-Fatura XML'inden yapay zekâsız okunduğunu gösterir; bunlar ücretsizdir.",
  },
  {
    href: "/panel",
    target: "mukellef-bilgisi",
    section: "Genel Bakış",
    title: "Mükellef bilgisi",
    text: "Defter türü, kayıtlı araç plakaları (binek / ticari), şirket kartları ve WhatsApp numaraları. Vergi kontrolü bu bilgilere dayanır: kayıtsız bir plakaya yakıt gelirse belge incelemeye düşer. Sistem ekstrede ya da fişlerde yeni bir kart veya plaka görürse burada “Kurulum önerileri” çıkar; tek tıkla eklersiniz.",
  },
  {
    href: "/panel",
    target: "sayfa-islemleri",
    section: "Genel Bakış",
    title: "Fiş yükle",
    text: "Mükellef WhatsApp kullanmıyorsa fiş veya fatura fotoğrafını, PDF'ini buradan siz yüklersiniz.",
  },

  // ---------------- Fişler ----------------
  {
    href: "/fisler",
    target: "sayfa-islemleri",
    section: "Fişler",
    title: "Toplu onay ve fiş yükleme",
    text: "“Sorunsuzların hepsini onayla” ön onaylı belgelerin hepsini tek seferde onaylar; tek tek açmanız gerekmez. Kesin onay yalnız mali müşavirdedir, eleman bu düğmeyi kullanamaz. “Fiş yükle” ile yeni belge eklersiniz.",
  },
  {
    href: "/fisler",
    target: "fis-filtreleri",
    section: "Fişler",
    title: "Durum filtreleri",
    text: "Belgeleri duruma göre ayırın: Ön Onaylı (kontrolden geçti), İnceleme Bekliyor (karar sizde), Hatalı (gider yazılamaz) ve Onaylandı. Sağdaki kutuyla satıcı, fiş no ya da tutara göre arayabilirsiniz.",
  },
  {
    href: "/fisler",
    target: ["fis-tablosu", "fis-listesi"],
    section: "Fişler",
    title: "Fiş listesi",
    text: "Her satırda satıcı, tarih, tutar, durum ve en önemli uyarı tek cümleyle yazar. Satıra tıklayınca belgenin fotoğrafı, satır satır okunan kalemler ve muhasebe kaydı açılır. Orada onaylar, reddeder ya da yanlış okunan alanı “Düzelt” ile düzeltirsiniz; vergi hesabı düzeltmeye göre yeniden yapılır. Solda işaretleyerek birden çok fişi birlikte onaylayabilir veya reddedebilirsiniz.",
  },
  {
    href: "/fisler",
    section: "Fişler",
    title: "Sistem neyi kontrol eder?",
    text: (
      <>
        Her belge 2026 kurallarıyla, kodla kontrol edilir; hesabı yapay zekâ yapmaz:
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>12.000 TL üzerindeki ÖKC fişi hatalıdır, fatura istenir.</li>
          <li>Binek araç yakıt ve bakımında gider ve KDV %70 / %30 (KKEG) bölünür; ticari araçta %100.</li>
          <li>Restoran fişindeki alkol satırı KKEG&apos;ye ayrılır, yemek normal gider olur.</li>
          <li>Aynı fiş ikinci kez gelirse mükerrer olarak yakalanır.</li>
        </ul>
      </>
    ),
  },

  // ---------------- WhatsApp ----------------
  {
    href: "/whatsapp",
    target: "wa-telefon",
    section: "WhatsApp",
    title: "Mükellefin telefonu",
    text: "Bu telefon, seçili mükellefin WhatsApp'ı gibi çalışır. Ataş simgesiyle fiş fotoğrafı, PDF, e-Fatura XML / ZIP ya da banka ekstresi gönderin; sistem belgenin türünü kendisi anlar, okur ve birkaç saniyede yanıt yazar. Gerçek kullanımda mükellef yalnız büronuzun numarasına fotoğraf atar.",
  },
  {
    href: "/whatsapp",
    target: "wa-demo-ayarlari",
    optional: true,
    section: "WhatsApp",
    title: "Demo ayarları",
    text: "Örnek modda gönderilen fişin nasıl sonuçlanacağını seçebilirsiniz: sorunsuz fiş, sınırı aşan fiş, binek araç yakıtı gibi. Böylece her durumu gerçek fiş beklemeden görürsünüz.",
  },
  {
    href: "/whatsapp",
    target: "wa-eksik-harcamalar",
    section: "WhatsApp",
    title: "Fişi gelmeyen harcamalar",
    text: "Ekstrede olup belgesi gelmeyen harcamalar. “WhatsApp'tan sor” ile mükellefe hazır mesaj gider; mükellef telefondan fişin fotoğrafını gönderdiğinde harcama kendiliğinden eşleşir.",
  },
  {
    href: "/whatsapp",
    target: "wa-mesaj-gecmisi",
    section: "WhatsApp",
    title: "Mesaj geçmişi",
    text: "Mükellefle yazışmaların hepsi, gelen belgelerin durumuyla birlikte burada kalır. Bir mesajdaki belgeye tıklayarak fişi açabilirsiniz.",
  },

  // ---------------- Ekstre Kontrolü ----------------
  {
    href: "/mutabakat",
    target: "sayfa-islemleri",
    section: "Ekstre Kontrolü",
    title: "Ekstre yükleyin",
    text: "Bankanın internet şubesinden indirdiğiniz PDF, Excel ya da CSV ekstreyi yükleyin. Denemek için “Örnek ekstre yükle”yi kullanabilirsiniz. TCKN ve IBAN gibi kişisel veriler yapay zekâya gitmeden maskelenir.",
  },
  {
    href: "/mutabakat",
    target: "ekstre-bos",
    optional: true,
    section: "Ekstre Kontrolü",
    title: "Henüz ekstre yok",
    text: "Bu mükellef için ekstre yüklenmemiş. Denemek için “Örnek ekstre yükle”ye basın: örnek kart harcamaları gelen fişlerle hemen eşleştirilir. Dosyanın biçimini görmek isterseniz örnek CSV'yi indirebilirsiniz.",
  },
  {
    href: "/mutabakat",
    target: "ekstre-kutulari",
    optional: true,
    section: "Ekstre Kontrolü",
    title: "Eşleştirme sonucu",
    text: "Ekstredeki her harcama gelen fişlerle tutar ve tarihe göre eşleştirilir. “Eşleşti” sorunsuz, “Kontrol edin” benzer fiş var ama emin değiliz, “Fişi yok” belgesi gelmemiş demektir. Şahsi kart, nakit avans ve banka masrafı “Diğer”e ayrılır. Kutuya tıklayınca liste o gruba süzülür.",
  },
  {
    href: "/mutabakat",
    target: "ekstre-listesi",
    optional: true,
    section: "Ekstre Kontrolü",
    title: "Harcama listesi",
    text: "Seçtiğiniz gruptaki harcamalar. Fişi olmayan satırda “WhatsApp'tan sor” ile mükelleften belge istersiniz; yanıt gelince liste kendiliğinden güncellenir. Ödeme hesabı da buna göre seçilir: banka 102, ticari kart 309, şahsi kart 331.",
  },

  // ---------------- Aktarım ----------------
  {
    href: "/aktarim",
    target: "aktarim-belgeler",
    section: "Programa Aktar",
    title: "1. Hangi belgeler aktarılacak?",
    text: "Yalnız sizin onayladığınız belgeler aktarılır. İsterseniz ön onaylıları da ekleyebilirsiniz. Bilanço mükellefinde borç ve alacağın eşit olduğu burada kontrol edilir; İşletme defterinde gider yazılamayan (KKEG) tutar gösterilir.",
  },
  {
    href: "/aktarim",
    target: "aktarim-programlar",
    section: "Programa Aktar",
    title: "2. Programınızı seçin",
    text: "Luca, Logo, Mikro, Zirve ya da büronuza özel Excel. Dosyayı indirip programınızda içe aktarırsınız. Bilanço mükellefine yevmiye kaydı, İşletme defterine Defter-Beyan gider özeti üretilir.",
  },

  // ---------------- Büro ----------------
  {
    href: "/buro",
    target: "buro-kullanim",
    optional: true,
    section: "Büro",
    title: "Paket kullanımı",
    text: "Paketinizde kaç kullanıcı ve mükellef hakkı olduğunu, ne kadarını kullandığınızı ve deneme sürenizin ne zaman bittiğini gösterir.",
  },
  {
    href: "/buro",
    target: "buro-kullanicilar",
    optional: true,
    section: "Büro",
    title: "Kullanıcılar",
    text: "Büronuzdaki mali müşavirler ve elemanlar. Büro sahibi yeni kullanıcı ekler, rolünü değiştirir. Eleman belgeleri inceler ve düzeltir; kesin onay mali müşavirdedir.",
  },
  {
    href: "/buro",
    target: "buro-atama",
    optional: true,
    section: "Büro",
    title: "Kim hangi mükellefe bakıyor?",
    text: "Her mükellefi bir ya da birkaç kullanıcıya atayın. Mükellefler ekranındaki “Bana atananlar” filtresi bu atamaya göre çalışır.",
  },
  {
    href: "/buro",
    target: "buro-whatsapp",
    optional: true,
    section: "Büro",
    title: "WhatsApp bağlantısı",
    text: "Mükelleflerin belge göndereceği numara. Büronun mevcut numarasını koruyabilir ya da ayrı bir numara açabilirsiniz.",
  },

  // ---------------- Paketler ----------------
  {
    href: "/paketler",
    target: "paket-solo",
    optional: true,
    section: "Paketler",
    title: "Tek başına çalışan SMMM",
    text: "Tek kullanıcılı paketler. Fiyat, ekleyebileceğiniz mükellef sayısına göre değişir.",
  },
  {
    href: "/paketler",
    target: "paket-buro",
    optional: true,
    section: "Paketler",
    title: "Büro paketi",
    text: "Birden çok mali müşavir ve eleman; roller ve mükellef atama. Deneme süresince bütün özellikler açık.",
  },
  {
    href: "/paketler",
    section: "Paketler",
    title: "Tur bitti",
    text: "Artık her ekranı biliyorsunuz. İlk iş olarak WhatsApp ekranından örnek bir fiş gönderip Fişler ekranında sonucuna bakabilirsiniz. Turu yeniden görmek için sağ üstteki profil menüsünden “Deneme turunu başlat”ı seçin.",
  },
];

/** Tur için kutuyu işaretler; düzeni bozmaz (display: contents). */
export function TourTarget({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div data-tour={id} className="contents">
      {children}
    </div>
  );
}

export const startTour = () => window.dispatchEvent(new Event(START_EVENT));

/** "Örnekleri sıfırla" sonrası: panele bir sonraki girişte tur yeniden kendiliğinden başlar. */
export const resetTourSeen = () => window.localStorage.removeItem(SEEN_KEY);

function readStep(): number | null {
  const raw = window.localStorage.getItem(KEY);
  const n = raw === null ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 && n < STEPS.length ? n : null;
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Kutunun ekrandaki yeri; `display: contents` sarmalayıcıda çocukların birleşik alanı. Görünmüyorsa null. */
function measure(el: Element): Box | null {
  const rects =
    getComputedStyle(el).display === "contents"
      ? Array.from(el.children).map((c) => c.getBoundingClientRect())
      : [el.getBoundingClientRect()];
  const visible = rects.filter((r) => r.width > 0 && r.height > 0);
  if (visible.length === 0) return null;
  const top = Math.min(...visible.map((r) => r.top));
  const left = Math.min(...visible.map((r) => r.left));
  const bottom = Math.max(...visible.map((r) => r.bottom));
  const right = Math.max(...visible.map((r) => r.right));
  return { top, left, width: right - left, height: bottom - top };
}

function findTarget(step: Step): { el: Element; box: Box } | null {
  for (const id of [step.target ?? []].flat()) {
    for (const el of Array.from(document.querySelectorAll(`[data-tour="${id}"]`))) {
      const box = measure(el);
      if (box) return { el, box };
    }
  }
  return null;
}

const sameBox = (a: Box | null, b: Box | null) =>
  a === b || (!!a && !!b && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5);

const PAD = 8; // aydınlık alanın kutudan taşan payı
const GAP = 14; // kart ile aydınlık alan arası
const EDGE = 12; // ekran kenarı payı
const WAIT_MS = 1800; // sayfa açılırken kutunun gelmesi için beklenen süre

/** Aydınlık alanın ekran içinde kalan kısmı. */
function holeOf(box: Box): Box {
  const top = Math.max(4, box.top - PAD);
  const left = Math.max(4, box.left - PAD);
  const bottom = Math.min(window.innerHeight - 4, box.top + box.height + PAD);
  const right = Math.min(window.innerWidth - 4, box.left + box.width + PAD);
  return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** Kartı aydınlık alanın altına, olmazsa üstüne, sağına, soluna; hiçbiri sığmazsa sağ alt köşeye yerleştirir. */
function placeCard(hole: Box | null, card: { width: number; height: number }): { top: number; left: number } | null {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (vw < 640) return null; // dar ekran: alt kenara yapışık kart
  if (!hole) return { top: Math.max(EDGE, (vh - card.height) / 2), left: Math.max(EDGE, (vw - card.width) / 2) };
  const clampX = (x: number) => Math.min(Math.max(EDGE, x), vw - card.width - EDGE);
  const clampY = (y: number) => Math.min(Math.max(EDGE, y), vh - card.height - EDGE);
  const midX = hole.left + hole.width / 2 - card.width / 2;
  const midY = hole.top + hole.height / 2 - card.height / 2;
  const bottom = hole.top + hole.height;
  const right = hole.left + hole.width;
  if (vh - bottom >= card.height + GAP + EDGE) return { top: bottom + GAP, left: clampX(midX) };
  if (hole.top >= card.height + GAP + EDGE) return { top: hole.top - GAP - card.height, left: clampX(midX) };
  if (vw - right >= card.width + GAP + EDGE) return { top: clampY(midY), left: right + GAP };
  if (hole.left >= card.width + GAP + EDGE) return { top: clampY(midY), left: hole.left - GAP - card.width };
  return { top: vh - card.height - EDGE, left: vw - card.width - EDGE };
}

/** Kutuyu, altındaki kartla birlikte görünecek şekilde kaydırır (yapışkan üst çubuk hesaba katılır). */
function scrollToTarget(el: Element, box: Box, cardHeight: number) {
  const header = document.querySelector("header");
  const fixed = el.closest("header, aside");
  if (fixed) return; // üst çubuk ve yan menü hep görünür
  const top = (header?.getBoundingClientRect().bottom ?? 0) + 12;
  const vh = window.innerHeight;
  const room = vh - top - 12;
  if (box.top - PAD >= top && box.top + box.height + PAD + GAP + cardHeight <= vh - EDGE) return; // kart da sığıyor
  if (box.top - PAD >= top && box.top + box.height + PAD <= vh - EDGE && box.height + cardHeight + GAP + 2 * PAD > room) return; // zaten görünür, kart yana gider
  let y: number;
  if (box.height + cardHeight + GAP + 2 * PAD <= room) {
    // kutu + kart birlikte ortalanır
    y = box.top - top - (room - (box.height + cardHeight + GAP + 2 * PAD)) / 2 + PAD;
  } else if (box.height + 2 * PAD <= room) {
    y = box.top - top - (room - box.height) / 2;
  } else {
    y = box.top - top - PAD; // uzun kutu: başı görünsün
  }
  window.scrollBy({ top: y, behavior: "smooth" });
}

export function TourGuide() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [step, setStep] = useState<number | null>(() => (typeof window === "undefined" ? null : readStep()));
  const [box, setBox] = useState<Box | null>(null);
  const [cardSize, setCardSize] = useState({ width: 380, height: 260 });
  const [, setViewport] = useState(0);
  const dirRef = useRef<1 | -1>(1);
  const pageSinceRef = useRef({ path: "", at: 0 });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardEl, setCardEl] = useState<HTMLDivElement | null>(null);
  const attachCard = useCallback((el: HTMLDivElement | null) => {
    cardRef.current = el;
    setCardEl(el);
  }, []);
  const [gaveUp, setGaveUp] = useState(false);

  const go = useCallback(
    (next: number | null, dir: 1 | -1 = 1) => {
      dirRef.current = dir;
      if (next === null || next < 0 || next >= STEPS.length) {
        window.localStorage.removeItem(KEY);
        setStep(null);
        return;
      }
      window.localStorage.setItem(KEY, String(next));
      setBox(null);
      setGaveUp(false);
      setStep(next);
      if (window.location.pathname !== STEPS[next].href) router.push(STEPS[next].href);
    },
    [router],
  );

  // Panele ilk girişte kendiliğinden başlar; ayrıca kayıttan / açılış sayfasından (?tur=1) ve profil menüsünden başlatılır.
  useEffect(() => {
    const start = () => {
      window.localStorage.setItem(SEEN_KEY, "1");
      go(0);
    };
    window.addEventListener(START_EVENT, start);
    const firstVisit = window.localStorage.getItem(SEEN_KEY) === null && readStep() === null;
    if (params.get("tur") === "1" || firstVisit) start();
    return () => window.removeEventListener(START_EVENT, start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const s = step === null ? null : STEPS[step];
  const onPage = !!s && pathname === s.href;

  // Kutuyu bul, kaydır ve her karede izle (veri yüklenince, kaydırınca ya da pencere boyu değişince yer güncellenir).
  useEffect(() => {
    if (!s || !onPage || !s.target) return;
    let frame = 0;
    let scrolled = false;
    let last: Box | null = null;
    // Bekleme sayfa açıldığından sayılır: aynı sayfada art arda eksik kutular beklemeden atlanır.
    if (pageSinceRef.current.path !== pathname) pageSinceRef.current = { path: pathname, at: performance.now() };
    const deadline = Math.max(pageSinceRef.current.at + WAIT_MS, performance.now() + 300);
    const tick = () => {
      const found = findTarget(s);
      if (!found && performance.now() > deadline) {
        if (s.optional) {
          const next = step! + dirRef.current;
          go(next < 0 ? 0 : next, dirRef.current);
          return;
        }
        setGaveUp(true); // kutu yok: kart ortada açıklamayı yine gösterir
      }
      const now = found?.box ?? null;
      if (found && !scrolled) {
        scrolled = true;
        scrollToTarget(found.el, found.box, cardRef.current?.offsetHeight ?? 260);
      }
      if (!sameBox(now, last)) {
        last = now;
        setBox(now);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [s, step, onPage, pathname, go]);

  // Kartın gerçek boyutu: yerleşim hesabı için. Kart kaldırılırken gelen sıfır ölçü yok sayılır.
  useLayoutEffect(() => {
    const el = cardEl;
    if (!el) return;
    const update = () => {
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      if (width === 0 || height === 0) return;
      setCardSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [cardEl]);

  useEffect(() => {
    if (step === null) return;
    const onResize = () => setViewport((v) => v + 1);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") go(null);
      else if (e.key === "ArrowRight") go(step + 1 >= STEPS.length ? null : step + 1, 1);
      else if (e.key === "ArrowLeft" && step > 0) go(step - 1, -1);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
    };
  }, [step, go]);

  // Kısa sayfalarda da kutu ile kart birlikte görünsün diye tur sürerken sayfanın altına geçici boşluk eklenir.
  const active = step !== null;
  useEffect(() => {
    if (!active) return;
    // Ana içerik alanına eklenir: yan menünün yapışkan düzeni bozulmaz.
    const main = document.getElementById("icerik");
    if (!main) return;
    const previous = main.style.paddingBottom;
    main.style.paddingBottom = "60vh";
    return () => {
      main.style.paddingBottom = previous;
    };
  }, [active]);

  useEffect(() => {
    if (step !== null) cardEl?.querySelector<HTMLButtonElement>("[data-tour-next]")?.focus({ preventScroll: true });
  }, [step, cardEl]);

  if (step === null || !s) return null;
  const last = step === STEPS.length - 1;
  const hole = onPage && s.target && box ? holeOf(box) : null;
  const waiting = onPage && !!s.target && !box && !gaveUp;
  const position = placeCard(hole, cardSize);
  const nextSection = STEPS.findIndex((x, i) => i > step && x.section !== s.section);
  const canSkipSection = nextSection > 0 && nextSection < STEPS.length - 1;

  // Bu ekranda olmayabilecek kutu aranırken kart gösterilmez (atlanırsa metni boşuna yanıp sönmesin).
  if (waiting && s.optional) {
    return (
      <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="Deneme turu">
        <div className="absolute inset-0 bg-[rgba(11,21,48,0.66)]" aria-hidden />
        <p className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-white px-4 py-2 text-sm font-medium text-gri-700 shadow-2xl" role="status">
          Ekran açılıyor…
        </p>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="Deneme turu">
      {/* Tıklamaları tutar: tur sürerken ekran değişmez. */}
      <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} aria-hidden />
      {hole ? (
        <div
          className="pointer-events-none absolute rounded-xl ring-2 ring-white/90 transition-all duration-300 ease-out"
          style={{ ...hole, boxShadow: "0 0 0 9999px rgba(11, 21, 48, 0.66), 0 0 0 6px rgba(255, 255, 255, 0.18)" }}
          aria-hidden
        />
      ) : (
        <div className={`pointer-events-none absolute inset-0 bg-[rgba(11,21,48,0.66)] transition-opacity duration-300 ${waiting ? "opacity-80" : ""}`} aria-hidden />
      )}

      <div
        ref={attachCard}
        className={
          position
            ? "absolute w-[380px] rounded-2xl border border-lacivert-200 bg-white p-5 shadow-2xl transition-[top,left] duration-300 ease-out"
            : "absolute inset-x-3 bottom-3 rounded-2xl border border-lacivert-200 bg-white p-5 shadow-2xl"
        }
        style={position ?? undefined}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-lacivert-700">
            <Compass className="size-4" aria-hidden /> {s.section}
            <span className="font-normal text-gri-500">
              · {step + 1} / {STEPS.length}
            </span>
          </p>
          <button type="button" onClick={() => go(null)} className="rounded-lg p-1 text-gri-500 hover:bg-gri-100 hover:text-lacivert-950" aria-label="Turu kapat">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div
          className="mt-2 h-1 w-full overflow-hidden rounded-full bg-gri-100"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
          aria-valuenow={step + 1}
          aria-label="Tur ilerlemesi"
        >
          <div className="h-1 rounded-full bg-lacivert-700 transition-[width] duration-300" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} />
        </div>
        <div aria-live="polite">
          <h2 className="mt-3 text-lg font-bold text-lacivert-950">{s.title}</h2>
          <div className="mt-1 text-[15px] leading-relaxed text-gri-700">{s.text}</div>
        </div>
        {!onPage && (
          <button type="button" className="mt-2 text-sm font-semibold text-lacivert-700 hover:underline" onClick={() => router.push(s.href)}>
            Bu ekrana git
          </button>
        )}
        {waiting && <p className="mt-2 text-sm text-gri-500">Ekran açılıyor…</p>}
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button size="sm" variant="ghost" icon={ArrowLeft} disabled={step === 0} onClick={() => go(step - 1, -1)}>
            Geri
          </Button>
          {canSkipSection && (
            <button
              type="button"
              className="text-sm font-medium text-gri-500 hover:text-lacivert-950 hover:underline"
              title={`Sonraki bölüm: ${STEPS[nextSection].section}`}
              onClick={() => go(nextSection, 1)}
            >
              Bu bölümü geç
            </button>
          )}
          <Button data-tour-next size="sm" onClick={() => go(last ? null : step + 1, 1)}>
            {last ? "Turu bitir" : "İleri"} {!last && <ArrowRight className="size-4" aria-hidden />}
          </Button>
        </div>
      </div>
    </div>
  );
}
