# Kişi 1 — Frontend & Mali Müşavir UX Kuralları (`apps/web`)

## Kapsam ve Sınır
- SADECE `apps/web/` klasöründe çalış. Başka klasörlere dokunma.
- Önce kök dizindeki `AGENTS.md`, `PLAN.md` ve `API_CONTRACT.md` dosyalarını oku.
- Teknoloji: **Next.js (App Router) + TypeScript + Tailwind CSS + Lucide Icons**.

## Geliştirme Modu (Backend Beklemeden İlerleme)
- `NEXT_PUBLIC_USE_MOCK=true` iken `API_CONTRACT.md`'deki birebir JSON örnekleriyle (3 hazır mükellef, 6 farklı senaryolu örnek fiş, ekstre mutabakatı, WhatsApp simülatörü) tüm arayüz %100 çalışır olsun.
- Tüm API istekleri tek bir `src/lib/api.ts` dosyasından geçsin. `NEXT_PUBLIC_USE_MOCK=false` yapıldığında doğrudan `NEXT_PUBLIC_API_URL` (`http://localhost:4000`) adresine bağlansın.

## Zorunlu 5 Ekran / Sekme (Temiz Sol Sidebar ile)
1. **Genel Bakış (Dashboard):**
   - Üstte şirket seçici dropdown (TeknoYıldız Yazılım / Marmara Lojistik / Boğaziçi Kahve — seçince tüm veriler değişir).
   - Aylık KDV Kapanış Yüzdesi progress bar'ı + 4 KPI kartı (`Ön Onaylı`, `İnceleme Bekliyor`, `Hatalı`, `Eksik Ekstre`).
   - Sağ üstte küçük **"Demo Sıfırla"** butonu (`POST /api/demo/reset`).
2. **Fiş & Fatura Havuzu + İnceleme Ekranı:**
   - Hızlı Fiş Fotoğrafı Yükleme (sürükle-bırak).
   - Durum filtreleri (`Tümü`, `Ön Onaylı`, `İnceleme Bekliyor`, `Hatalı`, `Onaylandı`).
   - Fişe tıklayınca açılan yan panel: **Sol tarafta fiş fotoğrafı**, sağ tarafta **satır bazlı kalem tablosu** (alkol/KKEG kırmızı rozetli!), **%70/%30 matrah+KDV özeti**, **TDHP Yevmiye Fişi tablosu (Borç = Alacak)**, mevzuat gerekçesi ve **"Onayla / KKEG Yap / Reddet"** butonları.
   - Üstte **"Tüm Ön Onaylıları Onayla"** butonu.
3. **Ekstre Mutabakatı:**
   - Banka/Kredi Kartı CSV yükleme + **"Demo Ekstre Yükle"** tek tık butonu.
   - Eşleşen (taksitli ve ±3 gün açıklamasıyla), 331 Şahsi Kart, Eksik Belge listesi.
   - Eksik belge satırında **"WhatsApp'tan Sor"** butonu (`POST /api/reconciliation/:txId/request-via-whatsapp`).
4. **WhatsApp Canlı Simülatör & Log:**
   - Gerçek WhatsApp telefon görünümünde sohbet kutusu: fotoğraf gönderme (`POST /api/receipts/analyze` `source=whatsapp_simulator`), otomatik uyarı cevapları ve tıklanabilir **3 hızlı yanıt butonu** (`Fatura Yükle`, `Şahsi Harcama / KKEG`, `Fiş Kayıp`).
5. **Muhasebe Aktarım (Export):**
   - Luca (Excel/CSV), Logo (XML), Mikro (CSV), Zirve (CSV) kartları + tek tık dosya indirme (`GET /api/export`).

## Tasarım ve Kota Kuralları
- Profesyonel fintech/SaaS görünümü (temiz açık tema veya yüksek kontrastlı kurumsal lacivert-beyaz; projeksiyonda 10 metreden net okunacak puntolar).
- Türkçe arayüz, Türk Lirası biçimi (`2.400,00 ₺`).
- Asla `useEffect` içinde otomatik AI analiz çağrısı yapma; yükleme/analiz yalnızca kullanıcı aksiyonuyla başlasın ve işlem sürerken buton kilitli olsun.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
