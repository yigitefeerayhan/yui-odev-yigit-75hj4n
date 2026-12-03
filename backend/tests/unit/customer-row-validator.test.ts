import { describe, expect, it } from 'vitest';
import { determineFinalJobStatus, ImportJobStatus } from '../../src/domain/entities/import-job';
import {
  normalizeAndValidateEmail,
  normalizeAndValidateName,
  normalizeAndValidateNationalId,
  normalizeAndValidatePhone,
  parseAndNormalizeCalendarDate,
  parseAndNormalizeCreatedDate,
  resolveCsvHeaderMapping,
  sanitizeRawCell,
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

describe('Phone Normalization & Validation (E.164)', () => {
  it('normalizes all common Turkish mobile and landline formats to E.164 (+90XXXXXXXXXX)', () => {
    expect(normalizeAndValidatePhone('+905321234567')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('+90 532 123 45 67')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('(+90) 532-123-45-67')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('0090 532 123 45 67')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('905321234567')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('05321234567')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('0532 123 45 67')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('0(532) 123.45.67')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('5321234567')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('532 123 45 67')).toBe('+905321234567');
    expect(normalizeAndValidatePhone('0212 345 67 89')).toBe('+902123456789');
    expect(normalizeAndValidatePhone('0850 222 00 00')).toBe('+908502220000');
  });

  it('accepts valid international E.164 phone numbers', () => {
    expect(normalizeAndValidatePhone('+44 7911 123456')).toBe('+447911123456');
    expect(normalizeAndValidatePhone('+1 (415) 555-2671')).toBe('+14155552671');
    expect(normalizeAndValidatePhone('0049 170 1234567')).toBe('+491701234567');
  });

  it('rejects malformed, short, fake repeated, or double-zero Turkish numbers', () => {
    expect(normalizeAndValidatePhone('')).toBeNull();
    expect(normalizeAndValidatePhone('12345')).toBeNull();
    expect(normalizeAndValidatePhone('0000000000')).toBeNull();
    expect(normalizeAndValidatePhone('5555555555')).toBeNull();
    expect(normalizeAndValidatePhone('+9005321234567')).toBeNull(); // extra trunk 0 after +90
    expect(normalizeAndValidatePhone('+90532123')).toBeNull(); // too short for TR
    expect(normalizeAndValidatePhone('0532abc4567')).toBeNull();
    expect(normalizeAndValidatePhone('++905321234567')).toBeNull();
    expect(normalizeAndValidatePhone('01234567890')).toBeNull(); // invalid TR area code starting with 01
  });
});

describe('All-Field Normalization & Hardening (Names, TCKN, Email, Dates, NUL Bytes)', () => {
  it('strips NUL bytes and collapses invisible/repeated spaces in names', () => {
    expect(sanitizeRawCell('  CUST\u0000-01\u00A0 ')).toBe('CUST-01');
    expect(normalizeAndValidateName('  Mehmet   Ali  ')).toBe('Mehmet Ali');
    expect(normalizeAndValidateName('Çağlar-Şahin')).toBe('Çağlar-Şahin');
    expect(normalizeAndValidateName('A')).toBeNull();
    expect(normalizeAndValidateName('Ahmet123')).toBeNull();
  });

  it('normalizes spaced or hyphenated valid TCKN and rejects non-digit garbage', () => {
    const valid = generateValidTckn(246_813_579);
    const spaced = `${valid.slice(0, 3)} ${valid.slice(3, 6)} ${valid.slice(6, 9)} ${valid.slice(9)}`;
    const hyphenated = `${valid.slice(0, 3)}-${valid.slice(3, 6)}-${valid.slice(6)}`;

    expect(normalizeAndValidateNationalId(spaced)).toBe(valid);
    expect(normalizeAndValidateNationalId(hyphenated)).toBe(valid);
    expect(normalizeAndValidateNationalId(`${valid}X`)).toBeNull();
  });

  it('enforces strict email rules (rejects double dots, Turkish İ, 1-char TLD, >64 local part)', () => {
    expect(normalizeAndValidateEmail('  Ali.Veli+tag@Example.COM.TR ')).toBe(
      'ali.veli+tag@example.com.tr',
    );
    expect(normalizeAndValidateEmail('ali..veli@test.com')).toBeNull();
    expect(normalizeAndValidateEmail('.ali@test.com')).toBeNull();
    expect(normalizeAndValidateEmail('ali.@test.com')).toBeNull();
    expect(normalizeAndValidateEmail('ali@test.c')).toBeNull();
    expect(normalizeAndValidateEmail('ALİ@test.com')).toBeNull();
    expect(normalizeAndValidateEmail(`${'a'.repeat(65)}@test.com`)).toBeNull();
  });

  it('normalizes ISO and Turkish/European calendar & timestamp dates while rejecting fake dates', () => {
    expect(parseAndNormalizeCalendarDate('1993-06-15')?.isoYmd).toBe('1993-06-15');
    expect(parseAndNormalizeCalendarDate('15.06.1993')?.isoYmd).toBe('1993-06-15');
    expect(parseAndNormalizeCalendarDate('15/06/1993')?.isoYmd).toBe('1993-06-15');
    expect(parseAndNormalizeCalendarDate('1993/06/15')?.isoYmd).toBe('1993-06-15');
    expect(parseAndNormalizeCalendarDate('31.02.1993')).toBeNull();
    expect(parseAndNormalizeCalendarDate('29.02.2023')).toBeNull(); // non-leap year
    expect(parseAndNormalizeCalendarDate('29.02.2024')?.isoYmd).toBe('2024-02-29'); // leap year

    expect(parseAndNormalizeCreatedDate('15.06.2024 14:30:45')?.toISOString()).toBe(
      '2024-06-15T14:30:45.000Z',
    );
    expect(parseAndNormalizeCreatedDate('15/06/2024 09:15')?.toISOString()).toBe(
      '2024-06-15T09:15:00.000Z',
    );
    expect(parseAndNormalizeCreatedDate('15.06.2024 25:00:00')).toBeNull();
  });
});
