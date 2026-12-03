import Busboy from 'busboy';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { ImportApplicationService } from '../../application/services/import-application.service';
import { BackgroundWorkerPool } from '../../application/worker/background-worker-pool';
import { ImportErrorType } from '../../domain/entities/import-error';
import { ImportJobStatus } from '../../domain/entities/import-job';
import {
  BadRequestError,
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
} from '../../domain/errors/app-error';
import { IFileStorage, IImportErrorRepository } from '../../domain/repositories/interfaces';
import { streamErrorReportAsCsv } from '../../infrastructure/csv/csv-error-exporter';

const ALLOWED_MIME_TYPES = new Set([
  'text/csv',
  'text/x-csv',
  'text/comma-separated-values',
  'application/csv',
  'application/x-csv',
  'application/vnd.ms-excel',
  'text/plain',
  'application/octet-stream',
]);

const uuidSchema = z.string().uuid('Geçerli bir UUID işlem numarası girilmelidir.');

const listJobsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z
    .enum([
      ImportJobStatus.PENDING,
      ImportJobStatus.PROCESSING,
      ImportJobStatus.COMPLETED,
      ImportJobStatus.FAILED,
      ImportJobStatus.PARTIALLY_COMPLETED,
    ])
    .optional(),
  search: z.string().max(120).optional(),
});

const listErrorsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  errorType: z
    .enum([ImportErrorType.VALIDATION, ImportErrorType.DUPLICATE, ImportErrorType.SYSTEM])
    .optional(),
});

const exportErrorsQuerySchema = z.object({
  errorType: z
    .enum([ImportErrorType.VALIDATION, ImportErrorType.DUPLICATE, ImportErrorType.SYSTEM])
    .optional(),
});

interface UploadedFileResult {
  jobId: string;
  originalFilename: string;
  storedFilename: string;
  fileSizeBytes: number;
  mimeType: string;
}

export class ImportController {
  private readonly maxFileSizeBytes: number;

  constructor(
    private readonly importService: ImportApplicationService,
    private readonly errorRepo: IImportErrorRepository,
    private readonly fileStorage: IFileStorage,
    private readonly workerPool: BackgroundWorkerPool,
    maxFileSizeMb: number,
  ) {
    this.maxFileSizeBytes = maxFileSizeMb * 1024 * 1024;
  }

  uploadCsv = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.is('multipart/form-data')) {
        throw new UnsupportedMediaTypeError(
          'Dosya yükleme isteği multipart/form-data formatında olmalıdır.',
        );
      }

      await this.fileStorage.ensureDirectory();
      const uploaded = await this.streamUploadToDisk(req);

      const job = await this.importService.createImportJob({
        id: uploaded.jobId,
        originalFilename: uploaded.originalFilename,
        storedFilename: uploaded.storedFilename,
        fileSizeBytes: uploaded.fileSizeBytes,
        mimeType: uploaded.mimeType,
      });

      this.workerPool.notifyNewJob();

      res.status(202).json({
        message: 'CSV dosyası başarıyla yüklendi ve arka plan işleme kuyruğuna alındı.',
        data: job,
      });
    } catch (err) {
      next(err);
    }
  };

  listJobs = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = listJobsQuerySchema.parse(req.query);
      const result = await this.importService.listJobs(query);
      res.status(200).json({ data: result });
    } catch (err) {
      next(err);
    }
  };

  getStats = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const stats = await this.importService.getDashboardStats();
      res.status(200).json({ data: stats });
    } catch (err) {
      next(err);
    }
  };

  getJobDetail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const jobId = uuidSchema.parse(req.params.jobId);
      const detail = await this.importService.getJobWithBreakdown(jobId);
      res.status(200).json({ data: detail });
    } catch (err) {
      next(err);
    }
  };

  listJobErrors = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const jobId = uuidSchema.parse(req.params.jobId);
      const query = listErrorsQuerySchema.parse(req.query);
      const result = await this.importService.listJobErrors(jobId, query);
      res.status(200).json({ data: result });
    } catch (err) {
      next(err);
    }
  };

  exportJobErrorsCsv = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const jobId = uuidSchema.parse(req.params.jobId);
      const query = exportErrorsQuerySchema.parse(req.query);
      await this.importService.ensureJobExists(jobId);

      const filename = `error-report-${jobId}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');

      await streamErrorReportAsCsv(this.errorRepo, jobId, res, query.errorType);
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        next(err);
      } else {
        res.end();
      }
    }
  };

  private streamUploadToDisk(req: Request): Promise<UploadedFileResult> {
    return new Promise((resolve, reject) => {
      const busboy = Busboy({
        headers: req.headers,
        limits: {
          files: 1,
          fileSize: this.maxFileSizeBytes,
        },
      });

      const jobId = crypto.randomUUID();
      let settled = false;
      let fileSeen = false;
      let storedFilename: string | null = null;
      let originalFilename = '';
      let mimeType = 'text/csv';
      let byteCount = 0;
      let writeStreamFinished = false;
      let busboyClosed = false;
      let activeWriteStream: fs.WriteStream | null = null;

      const cleanupAndReject = (err: Error) => {
        if (settled) return;
        settled = true;
        if (activeWriteStream && !activeWriteStream.destroyed) {
          activeWriteStream.destroy();
        }
        const toDelete = storedFilename;
        if (toDelete) {
          void this.fileStorage.deleteFile(toDelete).catch(() => undefined);
        }
        reject(err);
      };

      const tryResolve = () => {
        if (settled || !busboyClosed) return;

        if (!fileSeen || !storedFilename) {
          cleanupAndReject(
            new BadRequestError('İstekte yüklenecek CSV dosyası ("file" alanı) bulunamadı.', 'FILE_REQUIRED'),
          );
          return;
        }

        if (!writeStreamFinished) {
          return;
        }

        if (byteCount === 0) {
          cleanupAndReject(new BadRequestError('Yüklenen CSV dosyası boş olamaz.', 'EMPTY_FILE'));
          return;
        }

        settled = true;
        resolve({
          jobId,
          originalFilename,
          storedFilename,
          fileSizeBytes: byteCount,
          mimeType,
        });
      };

      busboy.on('file', (_fieldname, fileStream, info) => {
        if (fileSeen) {
          fileStream.resume();
          return;
        }
        fileSeen = true;

        const rawName = info.filename || 'upload.csv';
        originalFilename = path.basename(rawName).slice(0, 255);
        mimeType = (info.mimeType || 'text/csv').toLowerCase();

        const ext = path.extname(originalFilename).toLowerCase();
        if (ext !== '.csv') {
          fileStream.resume();
          cleanupAndReject(
            new UnsupportedMediaTypeError('Yalnızca .csv uzantılı dosyalar kabul edilmektedir.'),
          );
          return;
        }

        if (!ALLOWED_MIME_TYPES.has(mimeType)) {
          fileStream.resume();
          cleanupAndReject(
            new UnsupportedMediaTypeError(
              `Desteklenmeyen dosya türü: ${mimeType}. Lütfen geçerli bir CSV dosyası yükleyin.`,
            ),
          );
          return;
        }

        storedFilename = `${jobId}.csv`;
        const fullPath = this.fileStorage.getFullPath(storedFilename);
        const ws = fs.createWriteStream(fullPath);
        activeWriteStream = ws;

        fileStream.on('data', (chunk: Buffer) => {
          byteCount += chunk.length;
        });

        fileStream.on('limit', () => {
          fileStream.unpipe(ws);
          fileStream.resume();
          const maxMb = Math.round(this.maxFileSizeBytes / (1024 * 1024));
          cleanupAndReject(
            new PayloadTooLargeError(`Dosya boyutu maksimum ${maxMb} MB sınırını aşıyor.`),
          );
        });

        fileStream.on('error', (err) => {
          cleanupAndReject(new BadRequestError(`Dosya okuma hatası: ${err.message}`, 'UPLOAD_STREAM_ERROR'));
        });

        ws.on('error', (err) => {
          cleanupAndReject(err);
        });

        ws.on('finish', () => {
          writeStreamFinished = true;
          tryResolve();
        });

        fileStream.pipe(ws);
      });

      busboy.on('error', (err: Error) => {
        cleanupAndReject(new BadRequestError(`Multipart ayrıştırma hatası: ${err.message}`, 'INVALID_MULTIPART'));
      });

      busboy.on('close', () => {
        busboyClosed = true;
        tryResolve();
      });

      req.on('aborted', () => {
        cleanupAndReject(new BadRequestError('Dosya yükleme bağlantısı istemci tarafından kesildi.', 'UPLOAD_ABORTED'));
      });

      req.pipe(busboy);
    });
  }
}
