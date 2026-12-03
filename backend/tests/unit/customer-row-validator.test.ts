import { describe, expect, it } from 'vitest';
import { determineFinalJobStatus, ImportJobStatus } from '../../src/domain/entities/import-job';
import {
  resolveCsvHeaderMapping,
  validateCustomerRow,
} from '../../src/domain/validators/customer-row-validator';
import { generateValidTckn } from '../../src/domain/validators/tckn-validator';

describe('CSV Header Resolution', () => {
  it('resolves exact headers including UTF-8 BOM', () => {
    const headers = [
      '\uFEFFCustomer ID',
      'First Name',
      'Last Name',
      'National ID',
      'Email',
      'Phone',
      'Birth Date',
      'Created Date',
    ];
    const { mapping, missingColumns } = resolveCsvHeaderMapping(headers);
    expect(missingColumns).toEqual([]);
    expect(mapping.size).toBe(8);
  });

  it('supports snake_case aliases and detects missing columns', () => {
    const headers = ['customer_id', 'first_name', 'last_name', 'email'];
    const { missingColumns } = resolveCsvHeaderMapping(headers);
    expect(missingColumns).toEqual(['nationalId', 'phone', 'birthDate', 'createdDate']);
  });
});

describe('Customer Row Validator', () => {
  const validTckn = generateValidTckn(314_159_265);
  const referenceDate = new Date('2026-12-03T12:00:00Z');

  it('accepts a valid Turkish customer row and normalizes email & phone', () => {
    const result = validateCustomerRow(
      2,
      {
        customerId: 'CUST-0001',
        firstName: 'Çağlar',
        lastName: 'Şimşek',
        nationalId: validTckn,
        email: '  CAGLAR.Simsek@Example.COM ',
        phone: '0532 123 45 67',
        birthDate: '1993-06-15',
        createdDate: '2025-02-20T14:30:00Z',
      },
      referenceDate,
    );

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.data.email).toBe('caglar.simsek@example.com');
      expect(result.data.phone).toBe('+905321234567');
      expect(result.data.rowNumber).toBe(2);
    }
  });

  it('rejects invalid calendar dates like Feb 31 and createdDate before birthDate', () => {
    const invalidCalendar = validateCustomerRow(
      3,
      {
        customerId: 'CUST-0002',
        firstName: 'Ayşe',
        lastName: 'Kaya',
        nationalId: validTckn,
        email: 'ayse@example.com',
        phone: '+905551112233',
        birthDate: '1995-02-31',
        createdDate: '2025-01-01',
      },
      referenceDate,
    );
    expect(invalidCalendar.valid).toBe(false);

    const badDateOrder = validateCustomerRow(
      4,
      {
        customerId: 'CUST-0003',
        firstName: 'Ayşe',
        lastName: 'Kaya',
        nationalId: validTckn,
        email: 'ayse2@example.com',
        phone: '+905551112233',
        birthDate: '1995-05-10',
        createdDate: '1990-01-01',
      },
      referenceDate,
    );
    expect(badDateOrder.valid).toBe(false);
    if (!badDateOrder.valid) {
      expect(badDateOrder.errorCode).toBe('INVALID_DATE_ORDER');
    }
  });

  it('collects multiple errors when several fields are invalid', () => {
    const result = validateCustomerRow(
      5,
      {
        customerId: '',
        firstName: 'A',
        lastName: '',
        nationalId: '11111111111',
        email: 'not-an-email',
        phone: '123',
        birthDate: '2099-01-01',
        createdDate: 'invalid',
      },
      referenceDate,
    );

    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errorCode).toBe('MULTIPLE_VALIDATION_ERRORS');
      expect(result.errors.length).toBeGreaterThanOrEqual(7);
    }
  });
});

describe('Final Job Status Determination', () => {
  it('returns COMPLETED when all rows succeed', () => {
    expect(determineFinalJobStatus(100, 100, 0, 0)).toBe(ImportJobStatus.COMPLETED);
  });

  it('returns PARTIALLY_COMPLETED when some succeed and some fail or duplicate', () => {
    expect(determineFinalJobStatus(100, 80, 15, 5)).toBe(ImportJobStatus.PARTIALLY_COMPLETED);
    expect(determineFinalJobStatus(100, 99, 0, 1)).toBe(ImportJobStatus.PARTIALLY_COMPLETED);
  });

  it('returns FAILED when 0 rows succeed or file has 0 data rows', () => {
    expect(determineFinalJobStatus(100, 0, 100, 0)).toBe(ImportJobStatus.FAILED);
    expect(determineFinalJobStatus(0, 0, 0, 0)).toBe(ImportJobStatus.FAILED);
  });
});
