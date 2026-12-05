# Muse Glimmer fiş başına maliyet ölçümü

**Ölçüm tarihi:** 2026-12-05.
**Model:** `meta/muse-glimmer-30b`, OpenRouter üzerinden.
**Kur:** 1 USD = 50,8999 TL (TCMB döviz satış, 04.12.2026).
**Maliyet:** OpenRouter'ın her istek için bildirdiği gerçek ücret (`usage.cost`); katalog tahmini kullanılmadı.

## Özet

| | Değer |
| :--- | ---: |
| Yapay zekâyla okunan belge başına maliyet | **0,0034 $ ≈ 0,17 TL** |
| Karekodlu ya da e-Fatura XML belge başına maliyet | **0 TL** (yapay zekâ çağrılmaz) |
| 1.000 belge (karekodsuz fiş fotoğrafı) | ≈ 3,4 $ ≈ **172 TL** |
| Belge başına süre: medyan / ortalama / %90 | 13,4 sn / 16,2 sn / 31,3 sn |
| Belge başına token: ortalama girdi / çıktı | 4.447 / 1.578 (çıktının ≈ 990'ı düşünme) |
| Okuma alanı doğruluğu (VKN, tarih, no, toplam, KDV) | 231/238 alan (%97,1) |
| Beş alanı da doğru okunan fiş | 41/48 (%85) |
| Yanlış okunup uyarısız ön onaya düşen fiş | **0** |
| Mali değeri olmayan belge (bilgi fişi, adisyon…) | 8/8 onaya düşmedi |

Örnek, gerçek ve **yalnız bu bilgisayarda tutulan** 57 belgeden oluşuyor: 49 WhatsApp fotoğrafı ve 8 PDF fatura. Belgeler repoya konmadı (KVKK).
- 7 belge yalnız GİB karekodundan okundu; bunlarda yapay zekâ çağrılmadı.
- 50 belge yapay zekâyla okundu.
- Doğruluk, elle hazırlanmış cevap anahtarıyla ölçüldü.

## Görsel küçültme karşılaştırması (#17)

Aynı belgeler üç kez okundu: orijinal, uzun kenarı en çok 1600 piksel ve en çok 1280 piksel (JPEG kalite 80). Hiçbir görsel büyütülmedi.

WhatsApp fotoğrafları zaten sıkıştırılmış geliyor: uzun kenar medyanı 1600, en büyüğü 2048 piksel. Bu yüzden 1600 setinde 49 fotoğraftan yalnız 20'si değişti.

| Set | Doğru alan | Beş alanı doğru fiş | KKEG yakalanan | Zaman aşımı | Girdi token | $/belge | Medyan süre |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Orijinal | **%97,1** (231/238) | **41/48** | 6/6 | 1 | 4.447 | 0,00339 | 13,4 sn |
| ≤1600 px | %94,2 (229/243) | 38/49 | 6/6 | 0 | 4.027 | 0,00282 | 13,8 sn |
| ≤1280 px | %90,4 (206/228) | 32/46 | 3/6 | 3 | 3.119 | 0,00278 | 13,0 sn |

**Karar: Görsel küçültülmüyor; orijinal gönderilmeye devam ediliyor.**
- 1280 px'te VKN okuma belirgin düşüyor (46 belgede 35 doğru) ve alkol satırlarının yarısı KKEG'ye ayrılmıyor.
- 1600 px yaklaşık %17 ucuz, ama doğruluk 3 puan düşük.
- Fiş başına kazanç 0,03 TL'den az; müşavirin bir yanlış VKN'yi düzeltmesi bundan çok daha pahalı.

## Aylık maliyet senaryoları

Varsayım: mükellef başına ayda 40 belge, hepsi karekodsuz fiş fotoğrafı. Bu en kötü durum; karekodlu ve e-Fatura belgelerin oranı arttıkça maliyet düşer.

| Paket | Mükellef | Belge/ay | Yapay zekâ maliyeti/ay |
| :--- | ---: | ---: | ---: |
| Tek kişilik | 25 | 1.000 | ≈ 172 TL |
| Tek kişilik | 75 | 3.000 | ≈ 517 TL |
| Tek kişilik | 150 | 6.000 | ≈ 1.034 TL |

## Sınırlar

- **Tek ölçüm.** Her set bir kez okundu. Model `temperature: 0` ile çağrılsa da sağlayıcı tarafında küçük oynamalar olabiliyor; 1–3 fişlik farklar gürültü olabilir.
- **Örneğin dağılımı.** Örnek tek bir kişinin fişlerinden oluşuyor; yapay zekâyla okunan 50 belgenin 15'i aynı işletmeden. Akaryakıt, market ve restoran dağılımı gerçek bir büroyu tam yansıtmıyor.
- **Zaman aşımı.** Barındırılan API'de bazı istekler 45 saniyelik sınırı aştı (57 belgede 1 ile 3 arası). Yanıtların %10'u 30 saniyeden uzun sürüyor.
- **Düşünme tokenları.** Çıktı tokenlarının yaklaşık %60'ı modelin düşünme tokenı. Fiyatı ve süreyi düşürmenin ilk kaldıracı bu, ama doğruluğa etkisi ölçülmeden değiştirilmemeli.
- **Yerel GPU.** Yerel GPU kurulumu (KVKK senaryosu) ölçülmedi. Bu rapordaki süreler barındırılan API'ye ait.

## Ölçümü yeniden çalıştırma

`services/core/run-cost-benchmark.ts` aynı ölçümü yapar. **Uyarı:** Betik rapora dosya adlarını ve fiş tutarlarını satır satır yazar. Gerçek fişlerle çalıştırırken raporu `--report` ile repo dışına yazın; repoya yalnız toplu değerleri koyun.

```powershell
node services/core/run-cost-benchmark.ts --samples <yerel-klasör> --expected <yerel-cevaplar.json> --report <repo-dışı>/rapor.md
```

Fiyat kaynakları:
- [OpenRouter model kataloğu](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties)
- [TCMB USD/TRY satış kuru](https://www.tcmb.gov.tr/kurlar/today.xml)
