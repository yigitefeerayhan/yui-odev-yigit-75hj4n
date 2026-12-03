import { Writable } from 'stream';
import { ImportErrorTypeValue } from '../../domain/entities/import-error';
import { IImportErrorRepository } from '../../domain/repositories/interfaces';

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

/**
 * Escapes CSV values per RFC 4180 and neutralizes CSV formula injection
 * (cells starting with =, +, -, @, tab, or CR).
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str = String(value);
  if (FORMULA_PREFIX_REGEX.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

async function writeChunkWithBackpressure(stream: Writable, chunk: string): Promise<void> {
  if (!stream.write(chunk, 'utf8')) {
    await new Promise<void>((resolve, reject) => {
      const onDrain = () => {
        stream.off('error', onError);
        resolve();
      };
      const onError = (err: Error) => {
        stream.off('drain', onDrain);
        reject(err);
      };
      stream.once('drain', onDrain);
      stream.once('error', onError);
    });
  }
}

export async function streamErrorReportAsCsv(
  errorRepo: IImportErrorRepository,
  jobId: string,
  targetStream: Writable,
  errorType?: ImportErrorTypeValue,
  batchSize: number = 2000,
): Promise<void> {
  // UTF-8 BOM for seamless Turkish character display in Microsoft Excel
  const header =
    '\uFEFFRow Number,Error Type,Error Code,Error Message,Customer ID,First Name,Last Name,National ID,Email,Phone,Birth Date,Created Date\r\n';
  await writeChunkWithBackpressure(targetStream, header);

  let lastId = 0;

  while (true) {
    const batch = await errorRepo.fetchBatchAfterId(jobId, lastId, batchSize, errorType);
    if (batch.length === 0) {
      break;
    }

    const lines: string[] = new Array(batch.length);
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      const raw = item.rawData ?? {};
      lines[i] = [
        escapeCsvCell(item.rowNumber),
        escapeCsvCell(item.errorType),
        escapeCsvCell(item.errorCode),
        escapeCsvCell(item.errorMessage),
        escapeCsvCell(raw.customerId),
        escapeCsvCell(raw.firstName),
        escapeCsvCell(raw.lastName),
        escapeCsvCell(raw.nationalId),
        escapeCsvCell(raw.email),
        escapeCsvCell(raw.phone),
        escapeCsvCell(raw.birthDate),
        escapeCsvCell(raw.createdDate),
      ].join(',');
    }

    await writeChunkWithBackpressure(targetStream, `${lines.join('\r\n')}\r\n`);
    lastId = batch[batch.length - 1].id;

    if (batch.length < batchSize) {
      break;
    }
  }
}
