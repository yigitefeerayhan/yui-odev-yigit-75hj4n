# Mimari Tasarım ve Teknik Tercihler Dokümanı

## 1. Genel Mimari Yaklaşım

Proje, katmanların net biçimde ayrışması ve bağımlılıkların soyutlamalara yönelmesi (SOLID / Dependency Inversion) amacıyla **Clean Architecture** prensiplerine uygun 4 katman halinde tasarlanmıştır:

```text
presentation  ──▶  application  ──▶  domain  ◀──  infrastructure
 (HTTP/API)       (Use Cases &      (Entities,     (PostgreSQL,
                   Worker Pool)      Validators,    CSV Streams,
                                     Interfaces)    Disk Storage)
```

- **Domain Katmanı (`src/domain`):** Veritabanı, HTTP çerçevesi veya dosya sistemine hiçbir bağımlılığı yoktur. Müşteri ve iş varlıklarını, durum geçiş kurallarını (`determineFinalJobStatus`), gerçek **T.C. Kimlik Numarası (mod 10) algoritmasını**, 8 sütunluk CSV satır validatörünü ve repository arayüzlerini (`IImportJobRepository`, `ICustomerRepository`, `IImportErrorRepository`, `IFileStorage`) barındırır.
- **Application Katmanı (`src/application`):** İş akışlarını (`CsvProcessorService`, `ImportApplicationService`) ve eşzamanlı arka plan işçi havuzunu (`BackgroundWorkerPool`) yönetir.
- **Infrastructure Katmanı (`src/infrastructure`):** PostgreSQL havuzu (`pg`), versiyonlu SQL migration çalıştırıcısı, parametreli bulk SQL repository implementasyonları, yerel disk depolama ve streaming CSV hata raporu dışa aktarıcısını içerir.
- **Presentation Katmanı (`src/presentation`):** İnce Express controller'ları, `busboy` tabanlı streaming dosya yükleme, `X-API-Key` yetkilendirme, rate limiting, `helmet`, `pino` yapısal loglama, standart hata yakalayıcı ve OpenAPI 3.0 Swagger arayüzünü sunar.

---

## 2. Yüksek Hacimli (1 Milyon Satır) Bellek ve Performans Tasarımı

### 2.1. Uçtan Uca Streaming ve Backpressure
1. **Yükleme (Upload):** `multer.memoryStorage` yerine `busboy` ile gelen `multipart/form-data` akışı doğrudan diske (`fs.createWriteStream`) yazılır. Dosya boyutu (`MAX_FILE_SIZE_MB`) akış sırasında denetlenir; sınır aşılırsa bağlantı kesilip kısmi dosya silinir.
2. **Okuma, Ayırıcı Tespiti ve İşleme:** İşlem başlangıcında 64KB akış ön taramasıyla hem CSV ayırıcısı (standart `,` veya Türkçe Excel `;`) otomatik algılanır hem de yaklaşık toplam satır sayısı hesaplanarak canlı `%` ilerleme (`progressPercent`) aktif edilir. Ardından `fs.createReadStream(..., { highWaterMark: 64KB })` → `csv-parse` → `for await (const record of parser)` döngüsü kullanılır. `async iterator` yapısı Node.js'in doğal **backpressure** mekanizmasını devreye sokar: 2.500 satırlık paket veritabanına yazılırken dosya okuması duraklar; böylece 1 milyon satırlık bir dosyada bile RAM tüketimi sabit kalır.
3. **Hata Raporu Dışa Aktarımı:** `GET /api/v1/imports/:jobId/errors/export` ucu tüm hataları belleğe çekmek yerine `WHERE job_id = $1 AND id > $2 ORDER BY id ASC LIMIT 2000` **keyset pagination** ile paketler halinde doğrudan HTTP yanıt akışına (`res`) yazar. Excel uyumluluğu için UTF-8 BOM eklenir ve CSV formula injection (`=`, `+`, `-`, `@`) koruması uygulanır.

### 2.2. Atomik ACID Chunk Transaction & Toplu Yazım (`UNNEST`)
- 1 milyon satır için satır başına tekil `INSERT` yerine PostgreSQL'in `SELECT * FROM UNNEST($1::varchar[], ...)` kalıbı kullanılır.
- Her 2.500 satırlık paketin **tüm yazımları** (müşteri toplu ekleme, çakışma sorgusu, `import_errors` toplu yazımı ve `import_jobs` ilerleme/heartbeat güncellemesi) `PostgresTransactionManager` üzerinden **tek bir PostgreSQL `BEGIN ... COMMIT` transaction'ı** içinde atomik olarak yürütülür. Herhangi bir hata durumunda `ROLLBACK` yapılır; `40P01` (deadlock) veya `40001` hatalarında kontrollü üstel geri çekilme (exponential backoff) ile yeniden denenir.
- İlerleme sayaçları (`processed_rows`, `successful_rows`, `failed_rows`, `duplicate_rows`) ve `heartbeat_at` her satırda değil, **chunk başına 1 kez** güncellenir.

---

## 3. Eşzamanlılık, Veri Tutarlılığı ve Mükerrer Kontrolü

### 3.1. Çoklu Dosya Arka Plan Kuyruğu (`FOR UPDATE SKIP LOCKED`)
- `BackgroundWorkerPool`, yapılandırılabilir sayıda (`WORKER_CONCURRENCY`, varsayılan 3) eşzamanlı slot çalıştırır.
- İş sahiplenme işlemi PostgreSQL'in `FOR UPDATE SKIP LOCKED` sorgusuyla atomik yapılır; birden fazla worker veya yatayda çoğaltılmış birden fazla uygulama örneği aynı işi asla iki kez alamaz.
- Kısmi indeks (`idx_import_jobs_pending_queue WHERE status = 'PENDING'`) sayesinde kuyruk sorgusu tablo büyüse bile milisaniye altında çalışır.
- Uygulama başlangıcında `recoverStaleJobs`, worker çökmesi nedeniyle `PROCESSING` durumunda kalmış eski işleri tespit ederek `FAILED` durumuna alır.

### 3.2. Üç Katmanlı Mükerrer (Duplicate) Yönetimi ve Deadlock Önleme
`customers` tablosunda `customer_id`, `national_id` ve `email` alanları üzerinde `UNIQUE` kısıtlar tanımlıdır:
1. **Chunk İçi Tekilleştirme:** Yalnızca aktif 2.500 satırlık pakete özgü `Set` yapılarıyla aynı paketteki tekrarlar DB'ye gitmeden yakalanır (bellek dosya boyutuyla büyümez).
2. **Veritabanı / Çoklu Dosya Yarış Koşulu Koruması:** Geçerli satırlar `INSERT ... ON CONFLICT DO NOTHING RETURNING customer_id` ile yazılır. Bir satır mükerrer olduğunda paketin geri kalanı başarısız olmaz; dönmeyen satırlar (`rejectedRows`) için yalnızca çakışan anahtarlar sorgulanarak kesin sebep (*Customer ID / T.C. Kimlik No / E-posta*) belirlenir ve `import_errors` tablosuna yazılır.
3. **Deadlock Azaltma:** Aynı anda işlenen iki dosyada ortak müşteriler farklı sıralarda gelirse unique indeks kilitleme sırası deadlock üretebilir. Bunu önlemek için her chunk yazım öncesi `customerId` alanına göre **deterministik sıralanır** ve olası `40P01` (deadlock) / `40001` hatalarında sınırlı üstel geri çekilme (exponential backoff retry) uygulanır.

---

## 4. Elenen Alternatifler ve Ölçeklenme Yolu

| Karar Alanı | Seçilen Yaklaşım | Elenen Alternatif | Neden Eledik? |
|---|---|---|---|
| **Veri Erişimi** | `pg` + parametreli ham SQL & versiyonlu `.sql` migration | Prisma / TypeORM | Bulk `UNNEST ... ON CONFLICT RETURNING` ve `FOR UPDATE SKIP LOCKED` üzerinde tam SQL ve performans kontrolü sağlamak için. |
| **Arka Plan Kuyruğu** | PostgreSQL `FOR UPDATE SKIP LOCKED` | Redis + BullMQ | Tek doğruluk kaynağı (ACID garantisi: dosya kaydı ile kuyruğa alım tek DB'de), sıfır ek altyapı bağımlılığı. Çok yüksek yatay ölçekte (100+ worker / servisler arası olay akışı) RabbitMQ veya Kafka'ya geçilebilir. |
| **Dosya Depolama** | Yerel disk (`IFileStorage` arayüzü arkasında) | Doğrudan S3/MinIO | Tek komutla yerel/Docker çalıştırma kolaylığı. `IFileStorage` soyutlaması sayesinde üretimde çoklu sunucu ortamında S3/MinIO implementasyonu servis koduna dokunmadan takılabilir. |

---

## 5. Gerçek Performans ve Bellek Ölçümleri

Aşağıdaki ölçümler `backend/scripts/benchmark.ts` ile **PostgreSQL 16 (Docker)** ve `CSV_CHUNK_SIZE=2500` yapılandırmasında (%92 geçerli, %5 validasyon hatası, %3 mükerrer dağılımlı gerçekçi CSV'lerle) alınmıştır:

| Satır Sayısı | Dosya Boyutu | Süre | Hız (Satır/sn) | Tepe Heap | Tepe RSS | Başarılı / Hatalı / Mükerrer |
|---:|---:|---:|---:|---:|---:|---|
| **10.000** | 1.10 MB | **0.94 sn** | 10.695 | **25.6 MB** | 104.2 MB | 9.200 / 500 / 300 |
| **100.000** | 11.15 MB | **9.29 sn** | 10.768 | **77.5 MB** | 205.3 MB | 92.000 / 5.000 / 3.000 |
| **1.000.000** | 112.42 MB | **81.30 sn** | **12.300** | **93.7 MB** | 239.9 MB | 920.000 / 50.000 / 30.000 |

> **Öne Çıkan Sonuç:** 100.000 satırdan 1.000.000 satıra (**10× artış**) çıkıldığında bile V8 Heap kullanımı yalnızca `77.5 MB → 93.7 MB` bandında kalmış (112.42 MB'lık ham CSV dosya boyutunun bile altında!) ve throughput **12.300 satır/saniye** seviyesinde sabitlenmiştir.
