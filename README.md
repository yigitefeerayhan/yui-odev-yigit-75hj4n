# YUI Teknoloji — Yüksek Hacimli Veri Aktarım ve İşleme Sistemi

CSV dosyalarıyla gelen müşteri kayıtlarını iş kurallarına göre doğrulayıp merkezi PostgreSQL veritabanına aktaran, tek dosyada **1 milyon satıra kadar** sabit bellekle ölçeklenen arka plan işleme sistemi ve canlı takip arayüzü.

## Özellikler

- **Streaming Dosya Yükleme & İşleme:** `busboy` ile diske akışlı yükleme, virgül (`,`) ve Türkçe Excel noktalı virgül (`;`) ayırıcı otomatik algılama, `fs.createReadStream` + `csv-parse` ile backpressure destekli satır satır okuma ve **2.500 satırlık atomik ACID chunk** işleme.
- **Kapsamlı İş Kuralları & Validasyon:** 8 zorunlu CSV alanı (`Customer ID`, `First Name`, `Last Name`, `National ID`, `Email`, `Phone`, `Birth Date`, `Created Date`), gerçek **T.C. Kimlik Numarası (mod 10) checksum algoritması**, e-posta/telefon normalizasyonu, katı takvim ve tarih sırası kontrolleri.
- **Eşzamanlı Çoklu Dosya & Mükerrer Koruması:** PostgreSQL `FOR UPDATE SKIP LOCKED` tabanlı çoklu worker havuzu (`WORKER_CONCURRENCY=3`), `UNNEST ... ON CONFLICT DO NOTHING RETURNING` toplu aktarımı, deterministik sıralama + deadlock retry.
- **İşlem Takibi (5 Durum):** `PENDING`, `PROCESSING`, `COMPLETED`, `PARTIALLY_COMPLETED`, `FAILED` durumları; toplam, işlenen, başarılı, hatalı, mükerrer sayaçları ve başlangıç/bitiş zamanları.
- **Hata Yönetimi & Streaming CSV Raporu:** Satır numarası, hata kodu, açıklama ve ham satır verisiyle sayfalanmış hata API'si; keyset pagination ile bellek dostu ve CSV formula-injection korumalı streaming CSV dışa aktarımı.
- **Güvenlik & Gözlemlenebilirlik:** `X-API-Key` yetkilendirme, rate limiting, `helmet`, `X-Correlation-Id`, `pino` yapısal JSON loglama, OpenAPI 3.0 Swagger UI (`/api/docs`).
- **Bonus React Arayüzü:** Sürükle-bırak çoklu dosya yükleme, canlı polling ile anlık ilerleme takibi, hata kırılım özeti, tek tıkla CSV hata raporu indirme ve aktarılan müşteri arama ekranı.

---

## Hızlı Başlangıç (Docker Compose — Önerilen)

Tek komutla PostgreSQL, Backend API ve React Bonus Arayüzünü ayağa kaldırabilirsiniz:

```bash
docker compose up --build -d
```

Servisler hazır olduğunda:
- **Bonus Web Arayüzü:** http://localhost:8080
- **Swagger API Dokümantasyonu:** http://localhost:3000/api/docs
- **Health Check:** http://localhost:3000/api/v1/health
- **Varsayılan Geliştirme API Anahtarı (`X-API-Key`):** `yui-dev-api-key-2026`

> **Not:** Makinenizde yerel PostgreSQL zaten `5432` portunu kullanıyorsa `POSTGRES_PORT=5433 docker compose up --build -d` komutuyla port çakışması olmadan başlatabilirsiniz.

Durdurmak için:
```bash
docker compose down -v
```

---

## Yerel Geliştirme Ortamı

### Gereksinimler
- Node.js >= 20
- PostgreSQL 16 (veya sadece DB için `docker compose up -d postgres`)

### Kurulum ve Çalıştırma
```bash
# 1. Ortam değişkenlerini kopyalayın
cp .env.example .env

# 2. PostgreSQL'i başlatın
docker compose up -d postgres

# 3. Backend bağımlılıklarını kurun, migration çalıştırın ve geliştirme sunucusunu başlatın
cd backend
npm install
npm run migrate
npm run dev

# 4. (Opsiyonel) Bonus React arayüzünü ayrı terminalde başlatın
cd ../frontend
npm install
npm run dev
```

---

## API Endpoint Özeti

`/api/v1/health` hariç tüm uçlar `X-API-Key: yui-dev-api-key-2026` başlığı gerektirir. Detaylı şema ve etkileşimli deneme için **http://localhost:3000/api/docs** adresini kullanabilirsiniz.

| Method | Endpoint | Açıklama |
|---|---|---|
| `GET` | `/api/v1/health` | Servis, veritabanı ve bellek sağlık durumu |
| `POST` | `/api/v1/imports` | `multipart/form-data` (`file`) ile CSV yükler ve `202 Accepted` döner |
| `GET` | `/api/v1/imports` | Yüklenen dosyaları sayfalı/filtreli listeler (`page`, `limit`, `status`, `search`) |
| `GET` | `/api/v1/imports/stats` | Sistem genel istatistikleri |
| `GET` | `/api/v1/imports/:jobId` | İşlem durumu, sayaçlar, süre ve hata kodu kırılım özeti |
| `GET` | `/api/v1/imports/:jobId/errors` | Hatalı/mükerrer satırları sayfalı listeler (`errorType=VALIDATION\|DUPLICATE`) |
| `GET` | `/api/v1/imports/:jobId/errors/export` | Hata raporunu UTF-8 BOM streaming CSV olarak indirir |
| `GET` | `/api/v1/customers` | Aktarılan müşterileri sayfalı/aramalı listeler (`jobId`, `search`) |

### Örnek `curl` Kullanımı

```bash
# 10.000 kayıtlı örnek CSV dosyasını yükle
curl -X POST http://localhost:3000/api/v1/imports \
  -H "X-API-Key: yui-dev-api-key-2026" \
  -F "file=@sample-data/sample_customers_10k.csv"

# İşlem durumunu sorgula
curl -H "X-API-Key: yui-dev-api-key-2026" \
  http://localhost:3000/api/v1/imports/<JOB_ID>

# Hata raporunu CSV olarak indir
curl -H "X-API-Key: yui-dev-api-key-2026" \
  -o error-report.csv \
  http://localhost:3000/api/v1/imports/<JOB_ID>/errors/export
```

---

## Örnek Veri Üretimi ve Testler

Projede hazır olarak **10.000 satırlık** gerçekçi (geçerli, hatalı ve mükerrer kayıtlar içeren) [sample-data/sample_customers_10k.csv](sample-data/sample_customers_10k.csv) dosyası bulunur. İstediğiniz boyutta (ör. 100.000 veya 1.000.000 satır) yeni CSV üretmek için:

```bash
cd backend
npm run generate:csv -- 100000 ../sample-data/sample_customers_100k.csv
npm run generate:csv -- 1000000 ../sample-data/sample_customers_1m.csv
```

### Unit ve Integration Testleri
```bash
cd backend
npm run test:unit         # Sadece unit testler (DB gerektirmez)
npm test                  # Unit + PostgreSQL Integration testleri (eşzamanlı dosya testi dahil)
npm run test:coverage     # Kapsam raporu
```

---

## Mimari ve Performans (Gerçek Ölçümler)

PostgreSQL 16 (Docker) ve `CSV_CHUNK_SIZE=2500` ile alınan gerçek benchmark sonuçları:

| Satır Sayısı | Dosya Boyutu | Süre | Hız | Tepe Heap | Tepe RSS |
|---:|---:|---:|---:|---:|---:|
| **10.000** | 1.10 MB | 0.94 sn | 10.695 satır/sn | 25.6 MB | 104.2 MB |
| **100.000** | 11.15 MB | 9.29 sn | 10.768 satır/sn | 77.5 MB | 205.3 MB |
| **1.000.000** | 112.42 MB | 81.30 sn | **12.300 satır/sn** | **93.7 MB** | 239.9 MB |

Detaylı mimari tasarım, veritabanı indeks stratejisi, eşzamanlılık/deadlock önleme yaklaşımı ve elenen alternatifler için [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) dokümanını inceleyebilirsiniz.
