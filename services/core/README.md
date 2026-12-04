# Core

Node.js 22.18 veya üzeriyle depo kökünden bağımlılıkları kurun ve testleri çalıştırın.

```sh
npm ci --prefix services/core
npm test --prefix services/core
```

Karekod okumayı etkinleştirmek için `npm ci --prefix services/core` çalıştırın. Sadece backend bağımlılıkları kuruluysa Core, belge okumada Muse Glimmer akışını kullanır. Karekod çözücü JPEG, PNG ve WebP görsellerini yerelde işler. WebP kod çözücüsü, npm paketindeki WebAssembly dosyasını diskten yükler.

Karekodda `EARSIVFATURA` senaryosu ve TL tutarları varsa fatura başlığı ve KDV grupları doğrudan okunur. Ödeme şekli, ürün kategorisi ve NACE uyumu için mali müşavir incelemesi gerekir. Bilanço yevmiye taslağı için ödeme hesabının doğrulanması gerekir. Alıcı bilgisi seçili mükellefle eşleşmeyen veya tipi `SATIS` dışındaki e-Arşiv faturalar da incelemeye gider. Geçersiz karekodlar, diğer e-belge türleri ve TL dışındaki faturalar mevcut Muse Glimmer akışından geçer. [GİB Karekod Standardı Kılavuzu, §2.2](https://ebelge.gib.gov.tr/dosyalar/kilavuzlar/Karekod_veya_Barkod_Standardi_Kilavuzu_V.1.0.pdf#page=6)

## Maliyet ölçümü

`node services/core/run-cost-benchmark.ts --limit 20` komutunu repo kökünden elle çalıştırın. Betik `services/core/samples/` içindeki gerçek fişleri sırayla Muse Glimmer’a gönderir ve `docs/cost-report.md` dosyasını günceller. `--samples`, `--expected` ve `--report` seçenekleriyle orijinal ve küçültülmüş kopyalar için ayrı raporlar alabilirsiniz.
