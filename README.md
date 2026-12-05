# DefterdarAI · Mali müşavirin yapay zekâ asistanı

**YTÜ Startup House × Meta Student Hackathon (4–6 Aralık 2026) · Tema: Economy & Productivity**

DefterdarAI, mali müşavirin mükelleflerinden fiş, fatura ve banka/kart ekstresi toplama işini otomatikleştirir. Mükellef belgeyi zaten kullandığı WhatsApp'tan gönderir. **Meta Muse Glimmer** belgeyi satır satır okur. Deterministik vergi motoru belgeyi 2026 mevzuatına göre ayırır ve ekstreyle eşleştirir. Son onayı her zaman mali müşavir verir. Müşavir sonucu Luca, Zirve, Logo, Mikro ya da Excel'e aktarır.

> Yapay zekâ okur, kod hesaplar, müşavir onaylar.

## Çözdüğü problem

Ay sonunda mali müşavirin zamanı muhasebeye değil, belge toplamaya gidiyor:

- Belgeler WhatsApp fotoğrafı, kâğıt fiş, PDF ve Excel olarak, farklı kanallardan gelir.
- Her fiş elle okunur ve mevzuata göre ayrılır: alkol satırı KKEG'ye, binek araç gideri %70 / %30'a ayrılır, 12.000 TL fatura sınırı kontrol edilir.
- Ekstrede görünüp belgesi gelmeyen her harcama mükelleften tek tek istenir.

Türkiye'de 1,23 milyon kurumlar vergisi mükellefi var. Hepsi bilanço esasına tabidir, yani her banka ve kart hareketi kayda alınmalı ve bir belgeye dayanmalıdır. Bu yükü yaklaşık 127 bin SMMM taşıyor (GİB, Aralık 2025; TÜRMOB).

## Ne yapıyor

| Akış | Ne olur |
| :--- | :--- |
| **Fiş / fatura okuma** | WhatsApp'tan ya da webden gelen fotoğraf veya PDF'yi Muse Glimmer satır satır okur. Buruşuk fiş, aynı fotoğrafta birden çok fiş ve PDF fatura okunabilir. e-Fatura / e-Arşiv XML'i ve karekodlu fişler yapay zekâ çağrılmadan okunur. |
| **Mevzuat kontrolü** | Binek araçta matrah ve KDV %70 gider (`770`, `191`), %30 KKEG (`689`) olarak ayrılır; ticari araçta %100 gider yazılır. Restoran fişindeki alkol satırı `689 KKEG`'ye ayrılır. 12.000 TL'yi aşan ÖKC fişi ve mükerrer belge `Hatalı` işaretlenir. Kayıtsız plaka `İnceleme Bekliyor`'a düşer. |
| **Ekstre eşleştirme** | Banka ve kart ekstresi fişlerle eşleştirilir; ±3 gün provizyon kayması ve taksitler hesaba katılır. Belgesi olmayan harcama mükellefe WhatsApp'tan hızlı yanıt butonlarıyla sorulur: *Fatura yükle · Şahsi harcama · Fiş kayıp*. |
| **Onay ve aktarım** | Belgeler `Ön Onaylı` havuzuna gelir; kesin kaydı müşavir onaylar (VUK Mük. Md. 227). Borç = Alacak dengeli TDHP kayıtları Luca, Zirve, Logo, Mikro ve Excel'e aktarılabilir dosya olarak iner. |
| **Müşavir araçları** | Mükellef özeti, hatırlatma önerileri (müşavir tek tıkla gönderir), yanlış okunan alanı düzeltme, büro kullanıcıları ve rolleri, Excel'den mükellef içe alma, ücretsiz deneme turu. |

## Yapay zekânın rolü ve ölçülen sonuçlar

Muse Glimmer belgeyi okur ve anlar. KDV bölünmesi, matrah, 12.000 TL sınırı, mükerrer kontrolü ve Borç = Alacak dengesi **kodla** hesaplanır; bu hesaplar yapay zekâya bırakılmaz. Muse Glimmer yalnızca kullanıcı bir buton tetiklediğinde ya da WhatsApp'tan belge geldiğinde çağrılır.

57 gerçek belgeyle ölçüldü (49 WhatsApp fotoğrafı, 8 PDF fatura; 05.12.2026). Ayrıntılar: [docs/cost-report.md](docs/cost-report.md).

| Ölçüm | Sonuç |
| :--- | ---: |
| Alan doğruluğu (VKN, tarih, belge no, toplam, KDV) | %97,1 (231 / 238) |
| Yanlış okunup uyarısız ön onaya düşen fiş | 0 |
| Yapay zekâyla okunan belge başına maliyet | ≈ 0,17 TL |
| Karekodlu ya da e-Fatura XML belge başına maliyet | 0 TL |
| Belge başına medyan süre | 13,4 sn |

Ölçümde kullanılan belgeler kişisel veri içerdiği için repoya konmadı.

## KVKK

- Banka ve kart ekstreleri yapay zekâya gönderilmez; kodla okunur ve TCKN / IBAN maskelenir.
- Muse Glimmer açık ağırlıklı bir modeldir (Apache 2.0). Üründe, yapay zekâ işlemesi ve veri saklama Türkiye'deki sunucularda yapılabilir.
- Hackathon demosu modele OpenRouter üzerinden bağlanır.

## Mimari

```
apps/web        Next.js (App Router) + TypeScript + Tailwind: müşavir paneli, WhatsApp simülatörü
apps/api        Node.js + Express + SQLite: REST API, ekstre eşleştirme, WhatsApp Cloud API webhook, aktarım dosyaları
services/core   TypeScript: Muse Glimmer istemcisi, 2026 VUK / KDV / TDHP vergi motoru, e-Fatura ve karekod okuma
docs            Maliyet raporu, yol haritası, WhatsApp kurulumu, pitch metni, konsept görselleri
```

Bileşenler arası JSON sözleşmesi: [API_CONTRACT.md](API_CONTRACT.md). Kapsam ve kurallar: [PLAN.md](PLAN.md).

## Çalıştırma

Gereken: Node.js 20 veya üstü.

```bash
cp .env.example .env              # MUSE_GLIMMER_API_KEY'i doldurun

cd services/core && npm install && cd ../..

cd apps/api && npm install
npm run dev                        # http://localhost:4000

cd ../web && npm install
cp .env.example .env.local         # NEXT_PUBLIC_USE_MOCK=false: gerçek API'ye bağlanır
npm run dev                        # http://localhost:3000
```

- Anahtar olmadan denemek için: `apps/web/.env.local` içinde `NEXT_PUBLIC_USE_MOCK=true` kullanın. Web arayüzü backend'siz, örnek verilerle çalışır. Backend tarafında `CORE_MODE=mock` aynı işi görür.
- WhatsApp anahtarları boşsa sistem dahili WhatsApp simülatörüyle çalışır. Gerçek numara kurulumu: [docs/whatsapp-kurulum.md](docs/whatsapp-kurulum.md).
- Testler: `cd apps/api && npm test`.

## Ekip

| Kişi | Rol |
| :--- | :--- |
| Recep Enes Öcalan | Ürün, frontend (`apps/web`), iş geliştirme |
| Ali Emre Güzel | Backend (`apps/api`) |
| Ahmed Muhammed Özkara | Yapay zekâ ve vergi motoru (`services/core`) |

## Lisans

[MIT](LICENSE)
