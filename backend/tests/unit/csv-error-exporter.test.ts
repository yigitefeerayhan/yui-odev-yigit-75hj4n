import { PassThrough } from 'stream';
import { describe, expect, it, vi } from 'vitest';
import { ImportErrorType } from '../../src/domain/entities/import-error';
import { IImportErrorRepository } from '../../src/domain/repositories/interfaces';
import {
  escapeCsvCell,
  streamErrorReportAsCsv,
} from '../../src/infrastructure/csv/csv-error-exporter';

describe('CSV Error Exporter', () => {
  it('escapes quotes, commas, newlines and neutralizes formula injection', () => {
    expect(escapeCsvCell('normal')).toBe('normal');
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+1+2')).toBe("'+1+2");
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
  });

  it('streams multi-batch error report with UTF-8 BOM', async () => {
    const fetchBatchAfterId = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: 1,
          jobId: 'job-1',
          rowNumber: 2,
          errorType: ImportErrorType.VALIDATION,
          errorCode: 'INVALID_EMAIL',
          errorMessage: 'Geçersiz e-posta',
          rawData: { customerId: 'C1', firstName: 'Ali', email: 'bad' },
          createdAt: new Date(),
        },
        {
          id: 2,
          jobId: 'job-1',
          rowNumber: 5,
          errorType: ImportErrorType.DUPLICATE,
          errorCode: 'DUPLICATE_IN_FILE',
          errorMessage: 'Mükerrer kayıt',
          rawData: { customerId: 'C2', firstName: '=EVIL()' },
          createdAt: new Date(),
        },
      ])
      .mockResolvedValueOnce([]);

    const mockRepo: IImportErrorRepository = {
      bulkInsert: vi.fn(),
      listByJob: vi.fn(),
      fetchBatchAfterId,
      getErrorBreakdownByJob: vi.fn(),
    };

    const output = new PassThrough();
    const chunks: string[] = [];
    output.on('data', (c) => chunks.push(c.toString('utf8')));

    await streamErrorReportAsCsv(mockRepo, 'job-1', output, undefined, 2);
    output.end();

    const csv = chunks.join('');
    expect(csv.startsWith('\uFEFFRow Number,Error Type')).toBe(true);
    expect(csv).toContain('2,VALIDATION,INVALID_EMAIL,Geçersiz e-posta,C1,Ali');
    expect(csv).toContain("5,DUPLICATE,DUPLICATE_IN_FILE,Mükerrer kayıt,C2,'=EVIL()");
    expect(fetchBatchAfterId).toHaveBeenCalledTimes(2);
  });
});
