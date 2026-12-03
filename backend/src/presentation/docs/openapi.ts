export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'YUI Teknoloji — Yüksek Hacimli Veri Aktarım ve İşleme Sistemi API',
    version: '1.0.0',
    description:
      'Tek dosyada 1 milyon satıra kadar CSV müşteri kayıtlarını stream tabanlı olarak doğrulayıp merkezi PostgreSQL veritabanına aktaran arka plan işleme servisi.',
  },
  servers: [{ url: '/api/v1', description: 'API v1' }],
  components: {
    securitySchemes: {
      ApiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'X-API-Key',
        description: 'Geliştirme varsayılanı: yui-dev-api-key-2026',
      },
    },
    schemas: {
      ImportJobSummary: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          originalFilename: { type: 'string', example: 'sample_customers_10k.csv' },
          fileSizeBytes: { type: 'integer', example: 1124000 },
          status: {
            type: 'string',
            enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED'],
          },
          totalRows: { type: 'integer', example: 10000 },
          processedRows: { type: 'integer', example: 10000 },
          successfulRows: { type: 'integer', example: 9400 },
          failedRows: { type: 'integer', example: 400 },
          duplicateRows: { type: 'integer', example: 200 },
          progressPercent: { type: 'number', example: 100 },
          successRatePercent: { type: 'number', example: 94.0 },
          durationMs: { type: 'integer', nullable: true, example: 820 },
          errorSummary: { type: 'string', nullable: true },
          uploadedAt: { type: 'string', format: 'date-time' },
          startedAt: { type: 'string', format: 'date-time', nullable: true },
          completedAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      ImportErrorRecord: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          jobId: { type: 'string', format: 'uuid' },
          rowNumber: { type: 'integer', example: 42 },
          errorType: { type: 'string', enum: ['VALIDATION', 'DUPLICATE', 'SYSTEM'] },
          errorCode: { type: 'string', example: 'INVALID_NATIONAL_ID' },
          errorMessage: { type: 'string' },
          rawData: { type: 'object', additionalProperties: { type: 'string' }, nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ErrorResponse: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: { type: 'array', items: { type: 'object' } },
              correlationId: { type: 'string' },
            },
          },
        },
      },
    },
  },
  security: [{ ApiKeyAuth: [] }],
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Sağlık ve bellek durumu kontrolü',
        security: [],
        responses: {
          200: { description: 'Servis ve veritabanı sağlıklı' },
          503: { description: 'Veritabanı bağlantısı yok' },
        },
      },
    },
    '/imports': {
      post: {
        tags: ['Imports'],
        summary: 'CSV dosyası yükle ve arka plan işleme başlat',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: {
                  file: { type: 'string', format: 'binary', description: 'Müşteri kayıtlarını içeren .csv dosyası' },
                },
              },
            },
          },
        },
        responses: {
          202: { description: 'Dosya kabul edildi ve kuyruğa alındı' },
          400: { description: 'Dosya eksik veya boş' },
          401: { description: 'Eksik/geçersiz API anahtarı' },
          413: { description: 'Dosya boyut sınırı aşıldı' },
          415: { description: 'Desteklenmeyen dosya formatı' },
        },
      },
      get: {
        tags: ['Imports'],
        summary: 'Yüklenen dosyaların geçmişini listele',
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          {
            name: 'status',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED'],
            },
          },
          { name: 'search', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Sayfalanmış işlem listesi' },
        },
      },
    },
    '/imports/stats': {
      get: {
        tags: ['Imports'],
        summary: 'Genel sistem istatistikleri',
        responses: {
          200: { description: 'Toplam işlem, aktif işlem, müşteri ve hata sayıları' },
        },
      },
    },
    '/imports/{jobId}': {
      get: {
        tags: ['Imports'],
        summary: 'İşlem durumu, ilerleme ve hata kırılımı özeti',
        parameters: [
          { name: 'jobId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          200: { description: 'İşlem detayları' },
          404: { description: 'İşlem bulunamadı' },
        },
      },
    },
    '/imports/{jobId}/errors': {
      get: {
        tags: ['Error Reports'],
        summary: 'Dosyaya ait hatalı ve mükerrer kayıtları listele',
        parameters: [
          { name: 'jobId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
          {
            name: 'errorType',
            in: 'query',
            schema: { type: 'string', enum: ['VALIDATION', 'DUPLICATE', 'SYSTEM'] },
          },
        ],
        responses: {
          200: { description: 'Sayfalanmış hata listesi' },
          404: { description: 'İşlem bulunamadı' },
        },
      },
    },
    '/imports/{jobId}/errors/export': {
      get: {
        tags: ['Error Reports'],
        summary: 'Hata raporunu streaming CSV olarak indir',
        parameters: [
          { name: 'jobId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          {
            name: 'errorType',
            in: 'query',
            schema: { type: 'string', enum: ['VALIDATION', 'DUPLICATE', 'SYSTEM'] },
          },
        ],
        responses: {
          200: {
            description: 'UTF-8 BOM CSV hata raporu',
            content: { 'text/csv': { schema: { type: 'string' } } },
          },
          404: { description: 'İşlem bulunamadı' },
        },
      },
    },
    '/customers': {
      get: {
        tags: ['Customers'],
        summary: 'Veritabanına aktarılan müşterileri listele',
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          { name: 'jobId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Sayfalanmış müşteri listesi' },
        },
      },
    },
  },
};
