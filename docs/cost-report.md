# Muse Glimmer fiş başına maliyet ölçümü

Gerçek fiş ölçümü bekleniyor. Bu çalışma alanında üç örnek görsel var. Ölçüm için en az 15 gerçek fiş ve küçültme karşılaştırması için elle doğrulanmış başlık alanları gerekiyor.

## Ölçümü çalıştırma

1. `npm ci --prefix services/core` ile Core bağımlılıklarını kur. Gerçek fişleri Git tarafından yok sayılan `services/core/samples/` klasörüne koy. Raporda yayımlanabilecek `fis01.jpg` gibi adlar kullan.
2. Repo kökünden `node services/core/run-cost-benchmark.ts --limit 20` komutunu elle çalıştır. Betik fişleri sırayla işler ve bu dosyaya dosya başına ölçümleri, fiş türü ortalamalarını ve TL maliyetini yazar. OpenRouter model kataloğundan giriş ve çıkış token fiyatını, TCMB'den USD satış kurunu alır. Eksik fiyat veya kur varsa TL sütununu boş bırakır.
3. Küçültme karşılaştırmasında aynı fişlerin orijinallerini ve JPEG kalite 80 ile uzun kenarı en çok 1600 ve 1280 piksel olan kopyalarını ayrı dizinlere koy. Görselleri büyütme. Üç sette de dosya adlarını ve fiş sırasını aynı tut.
4. `--expected` ile fiş adı anahtarlı bir JSON ver. Bir fişin `group` değeri `Akaryakıt`, `Restoran`, `Market`, `e-Arşiv` veya `Diğer` olabilir. Başlık ölçümünde `documentType`, `hasNonFiscalNotice`, `receiptDate`, `subtotal`, `vatTotal`, `grandTotal`, `plateDetected`, `paymentMethod` ve `lineCount` alanlarını kullan. `lineItems` içindeki satırları fiş sırasıyla gir ve okunabilen tutar, miktar, KDV oranı, kategori ve KKEG bilgilerini ekle.

```powershell
node services/core/run-cost-benchmark.ts --samples services/core/samples/original --expected services/core/samples/expected.json --report services/core/samples/original.md
node services/core/run-cost-benchmark.ts --samples services/core/samples/1600 --expected services/core/samples/expected.json --report services/core/samples/1600.md
node services/core/run-cost-benchmark.ts --samples services/core/samples/1280 --expected services/core/samples/expected.json --report services/core/samples/1280.md
```

Üç rapordaki doğru alan oranını, token ortalamalarını ve süreyi karşılaştır. Doğruluk gerilemiyorsa en küçük görseli seç. Gerçek ölçüm yapılana kadar Core orijinal görseli gönderir.

Fiyat kaynakları [OpenRouter Model Kataloğu](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties) ve [TCMB USD/TRY satış kuru](https://www.tcmb.gov.tr/kurlar/today.xml).
