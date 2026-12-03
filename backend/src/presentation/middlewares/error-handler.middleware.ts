import { NextFunction, Request, Response } from 'express';
import { Logger } from 'pino';
import { ZodError } from 'zod';
import { AppError } from '../../domain/errors/app-error';

export function createErrorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const correlationId = req.correlationId ?? 'unknown';

    if (err instanceof AppError) {
      if (err.statusCode >= 500) {
        logger.error({ err, correlationId, path: req.path }, err.message);
      } else {
        logger.warn({ code: err.code, statusCode: err.statusCode, correlationId, path: req.path }, err.message);
      }

      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
          correlationId,
        },
      });
      return;
    }

    if (err instanceof ZodError) {
      const details = err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'İstek parametreleri geçersiz.',
          details,
          correlationId,
        },
      });
      return;
    }

    // Handle PostgreSQL invalid UUID syntax (22P02)
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === '22P02') {
      res.status(400).json({
        error: {
          code: 'INVALID_IDENTIFIER',
          message: 'Geçersiz kimlik (UUID) formatı.',
          correlationId,
        },
      });
      return;
    }

    logger.error({ err, correlationId, path: req.path }, 'Unhandled internal server error');

    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Beklenmeyen bir sunucu hatası oluştu.',
        correlationId,
      },
    });
  };
}
