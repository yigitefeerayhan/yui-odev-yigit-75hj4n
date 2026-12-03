import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../domain/errors/app-error';

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createApiKeyAuthMiddleware(expectedApiKey: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const headerKey = req.header('x-api-key');
    const provided = headerKey?.trim();

    if (!provided || !safeCompare(provided, expectedApiKey)) {
      next(new UnauthorizedError('Geçersiz veya eksik X-API-Key başlığı.'));
      return;
    }

    next();
  };
}
