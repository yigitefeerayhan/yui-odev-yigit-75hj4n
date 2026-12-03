import { ValidatedCustomerRow } from '../entities/customer';
import { isValidTckn } from './tckn-validator';

export const EXPECTED_CSV_HEADERS = [
  'Customer ID',
  'First Name',
  'Last Name',
  'National ID',
  'Email',
  'Phone',
  'Birth Date',
  'Created Date',
] as const;

export type CanonicalColumnKey =
  | 'customerId'
  | 'firstName'
  | 'lastName'
  | 'nationalId'
  | 'email'
  | 'phone'
  | 'birthDate'
  | 'createdDate';

const HEADER_ALIAS_MAP: Record<string, CanonicalColumnKey> = {
  'customer id': 'customerId',
  customer_id: 'customerId',
  customerid: 'customerId',
  'first name': 'firstName',
  first_name: 'firstName',
  firstname: 'firstName',
  'last name': 'lastName',
  last_name: 'lastName',
  lastname: 'lastName',
  'national id': 'nationalId',
  national_id: 'nationalId',
  nationalid: 'nationalId',
  tckn: 'nationalId',
  email: 'email',
  'e-mail': 'email',
  phone: 'phone',
  'phone number': 'phone',
  'birth date': 'birthDate',
  birth_date: 'birthDate',
  birthdate: 'birthDate',
  'created date': 'createdDate',
  created_date: 'createdDate',
  createddate: 'createdDate',
};

const REQUIRED_CANONICAL_KEYS: CanonicalColumnKey[] = [
  'customerId',
  'firstName',
  'lastName',
  'nationalId',
  'email',
  'phone',
  'birthDate',
  'createdDate',
];

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$/;
const NAME_REGEX = /^[\p{L}][\p{L}\s'.-]{0,98}[\p{L}.]?$/u;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const INVISIBLE_SPACES_REGEX = /[\u00A0\u200B-\u200D\uFEFF]/g;

export interface RowValidationSuccess {
  valid: true;
  data: ValidatedCustomerRow;
}

export interface RowValidationFailure {
  valid: false;
  errorCode: string;
  errors: string[];
}

export type RowValidationResult = RowValidationSuccess | RowValidationFailure;

/**
 * Strips NUL bytes (which crash PostgreSQL UTF-8 TEXT/JSONB) and normalizes invisible spaces.
 */
export function sanitizeRawCell(raw: string | undefined): string {
  if (!raw) return '';
  return raw.replace(/\u0000/g, '').replace(INVISIBLE_SPACES_REGEX, ' ').trim();
}

export function normalizeHeaderName(rawHeader: string): string {
  return sanitizeRawCell(rawHeader).toLowerCase().replace(/\s+/g, ' ');
}

export function resolveCsvHeaderMapping(
  rawHeaders: string[],
): { mapping: Map<number, CanonicalColumnKey>; missingColumns: CanonicalColumnKey[] } {
  const mapping = new Map<number, CanonicalColumnKey>();
  const foundKeys = new Set<CanonicalColumnKey>();

  rawHeaders.forEach((rawHeader, index) => {
    const normalized = normalizeHeaderName(rawHeader);
    const canonical = HEADER_ALIAS_MAP[normalized];
    if (canonical && !foundKeys.has(canonical)) {
      mapping.set(index, canonical);
      foundKeys.add(canonical);
    }
  });

  const missingColumns = REQUIRED_CANONICAL_KEYS.filter((key) => !foundKeys.has(key));
  return { mapping, missingColumns };
}

function buildStrictUtcDate(year: number, month: number, day: number): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date;
}

function formatUtcDateYmd(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parses and normalizes calendar dates from ISO (YYYY-MM-DD, YYYY/MM/DD)
 * or Turkish/European formats (DD.MM.YYYY, DD/MM/YYYY) into canonical YYYY-MM-DD.
 */
export function parseAndNormalizeCalendarDate(value: string): { date: Date; isoYmd: string } | null {
  const cleaned = sanitizeRawCell(value);
  if (!cleaned) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(cleaned);
  if (isoMatch) {
    const d = buildStrictUtcDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    return d ? { date: d, isoYmd: formatUtcDateYmd(d) } : null;
  }

  // DD.MM.YYYY or DD/MM/YYYY (common Turkish Excel / CRM export format)
  const trMatch = /^(\d{2})[./](\d{2})[./](\d{4})$/.exec(cleaned);
  if (trMatch) {
    const d = buildStrictUtcDate(Number(trMatch[3]), Number(trMatch[2]), Number(trMatch[1]));
    return d ? { date: d, isoYmd: formatUtcDateYmd(d) } : null;
  }

  return null;
}

/**
 * Parses and normalizes timestamps from:
 *  - YYYY-MM-DD / YYYY/MM/DD / DD.MM.YYYY / DD/MM/YYYY (date-only -> 00:00:00Z)
 *  - YYYY-MM-DD[T ]HH:mm(:ss(.sss))(Z|±HH:MM)
 *  - DD.MM.YYYY HH:mm(:ss) or DD/MM/YYYY HH:mm(:ss)
 */
export function parseAndNormalizeCreatedDate(value: string): Date | null {
  const cleaned = sanitizeRawCell(value);
  if (!cleaned) return null;

  const dateOnly = parseAndNormalizeCalendarDate(cleaned);
  if (dateOnly) {
    return dateOnly.date;
  }

  // ISO timestamp: YYYY-MM-DD[T ]HH:mm(:ss(.ffffff))?(Z|±HH:MM)?
  const isoTsMatch =
    /^(\d{4})[-/](\d{2})[-/](\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      cleaned,
    );
  if (isoTsMatch) {
    const year = Number(isoTsMatch[1]);
    const month = Number(isoTsMatch[2]);
    const day = Number(isoTsMatch[3]);
    const hour = Number(isoTsMatch[4]);
    const minute = Number(isoTsMatch[5]);
    const second = Number(isoTsMatch[6] ?? '0');

    if (hour > 23 || minute > 59 || second > 59) return null;
    if (!buildStrictUtcDate(year, month, day)) return null;

    const tz = isoTsMatch[8] ?? 'Z';
    const frac = isoTsMatch[7] ? `.${isoTsMatch[7].slice(0, 3).padEnd(3, '0')}` : '';
    const isoStr = `${isoTsMatch[1]}-${isoTsMatch[2]}-${isoTsMatch[3]}T${isoTsMatch[4]}:${isoTsMatch[5]}:${String(second).padStart(2, '0')}${frac}${tz}`;
    const parsed = new Date(isoStr);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  // Turkish timestamp: DD.MM.YYYY HH:mm(:ss)? or DD/MM/YYYY HH:mm(:ss)?
  const trTsMatch = /^(\d{2})[./](\d{2})[./](\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(cleaned);
  if (trTsMatch) {
    const day = Number(trTsMatch[1]);
    const month = Number(trTsMatch[2]);
    const year = Number(trTsMatch[3]);
    const hour = Number(trTsMatch[4]);
    const minute = Number(trTsMatch[5]);
    const second = Number(trTsMatch[6] ?? '0');

    if (hour > 23 || minute > 59 || second > 59) return null;
    if (!buildStrictUtcDate(year, month, day)) return null;

    return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  }

  return null;
}

export function normalizeAndValidateEmail(rawEmail: string): string | null {
  const cleaned = sanitizeRawCell(rawEmail);
  if (!cleaned || CONTROL_CHARS_REGEX.test(cleaned) || /\s/.test(cleaned)) {
    return null;
  }

  // Strictly ASCII email before lowercasing (avoids Turkish 'İ' -> 'i\u0307' combining mark trap)
  if (!/^[\x21-\x7E]+$/.test(cleaned)) {
    return null;
  }

  const normalized = cleaned.toLowerCase();
  if (normalized.length > 255 || !EMAIL_REGEX.test(normalized)) {
    return null;
  }

  const atIndex = normalized.indexOf('@');
  const localPart = normalized.slice(0, atIndex);
  const domainPart = normalized.slice(atIndex + 1);

  if (localPart.length === 0 || localPart.length > 64) {
    return null;
  }
  if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return null;
  }
  if (domainPart.includes('..') || domainPart.startsWith('-') || domainPart.endsWith('-')) {
    return null;
  }

  return normalized;
}

export function normalizeAndValidateNationalId(rawNationalId: string): string | null {
  const cleaned = sanitizeRawCell(rawNationalId);
  if (!cleaned) return null;

  // Allow optional spaces or hyphens between digits (e.g. "246 813 579 02" or "246-813-579-02")
  if (!/^[\d\s-]+$/.test(cleaned)) {
    return null;
  }

  const digits = cleaned.replace(/[\s-]/g, '');
  return isValidTckn(digits) ? digits : null;
}

export function normalizeAndValidateName(rawName: string): string | null {
  const cleaned = sanitizeRawCell(rawName).replace(/\s+/g, ' ');
  if (!cleaned || CONTROL_CHARS_REGEX.test(cleaned)) {
    return null;
  }
  if (cleaned.length < 2 || cleaned.length > 100) {
    return null;
  }
  if (!NAME_REGEX.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function normalizeAndValidatePhone(rawPhone: string): string | null {
  const trimmed = sanitizeRawCell(rawPhone);
  if (!trimmed) {
    return null;
  }

  // Allow optional leading +, parentheses, spaces, dashes, dots (e.g. (+90) 532 123-45.67)
  if (!/^\(?(\+|00)?[\d\s\-().]{9,25}$/.test(trimmed)) {
    return null;
  }

  // Reject multiple '+' signs or '+' appearing after digits
  const plusMatches = trimmed.match(/\+/g);
  if (plusMatches && plusMatches.length > 1) {
    return null;
  }
  if (plusMatches && !/^\(?\+/.test(trimmed)) {
    return null;
  }

  const hasExplicitInternational = /^\(?\+/.test(trimmed) || trimmed.startsWith('00');
  let digits = trimmed.replace(/\D/g, '');

  // Convert international '00' prefix (e.g. 00905321234567) to pure digits without 00
  if (trimmed.startsWith('00') && digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Reject obvious fake sequences like 0000000000 or 1111111111
  if (/^(.)\1+$/.test(digits)) {
    return null;
  }

  // Turkish 10-digit local without leading 0 (mobile 5xx or landline/special 2xx-8xx)
  if (!hasExplicitInternational && digits.length === 10 && /^[2-9]\d{9}$/.test(digits)) {
    return `+90${digits}`;
  }

  // Turkish 11-digit local with leading 0 (e.g. 0532..., 0212..., 0312..., 0850...)
  if (!hasExplicitInternational && digits.length === 11 && /^0[2-9]\d{9}$/.test(digits)) {
    return `+90${digits.slice(1)}`;
  }

  // Turkish E.164 with country code 90 (with or without +, e.g. +90532..., 90532..., 0090532...)
  if (digits.startsWith('90')) {
    if (digits.length === 12 && /^90[2-9]\d{9}$/.test(digits)) {
      return `+${digits}`;
    }
    return null;
  }

  // General international E.164 format (+CC + subscriber number, 10 to 15 total digits, non-zero start)
  if (hasExplicitInternational && digits.length >= 10 && digits.length <= 15 && /^[1-9]/.test(digits)) {
    return `+${digits}`;
  }

  return null;
}

export function validateCustomerRow(
  rowNumber: number,
  rawFields: Record<CanonicalColumnKey, string>,
  referenceDate: Date = new Date(),
): RowValidationResult {
  const errors: string[] = [];
  const errorCodes: string[] = [];

  const customerId = sanitizeRawCell(rawFields.customerId);
  const firstNameRaw = sanitizeRawCell(rawFields.firstName);
  const lastNameRaw = sanitizeRawCell(rawFields.lastName);
  const nationalIdRaw = sanitizeRawCell(rawFields.nationalId);
  const emailRaw = sanitizeRawCell(rawFields.email);
  const phoneRaw = sanitizeRawCell(rawFields.phone);
  const birthDateRaw = sanitizeRawCell(rawFields.birthDate);
  const createdDateRaw = sanitizeRawCell(rawFields.createdDate);

  // 1. Customer ID
  if (!customerId) {
    errors.push('Customer ID alanı zorunludur.');
    errorCodes.push('MISSING_CUSTOMER_ID');
  } else if (customerId.length > 64 || CONTROL_CHARS_REGEX.test(customerId)) {
    errors.push('Customer ID 1-64 karakter olmalı ve kontrol karakteri içermemelidir.');
    errorCodes.push('INVALID_CUSTOMER_ID');
  }

  // 2. First Name
  const normalizedFirstName = normalizeAndValidateName(firstNameRaw);
  if (!firstNameRaw) {
    errors.push('First Name alanı zorunludur.');
    errorCodes.push('MISSING_FIRST_NAME');
  } else if (!normalizedFirstName) {
    errors.push('First Name geçerli bir ad formatında değil.');
    errorCodes.push('INVALID_FIRST_NAME');
  }

  // 3. Last Name
  const normalizedLastName = normalizeAndValidateName(lastNameRaw);
  if (!lastNameRaw) {
    errors.push('Last Name alanı zorunludur.');
    errorCodes.push('MISSING_LAST_NAME');
  } else if (!normalizedLastName) {
    errors.push('Last Name geçerli bir soyad formatında değil.');
    errorCodes.push('INVALID_LAST_NAME');
  }

  // 4. National ID (T.C. Kimlik Numarası)
  const normalizedNationalId = normalizeAndValidateNationalId(nationalIdRaw);
  if (!nationalIdRaw) {
    errors.push('National ID (T.C. Kimlik No) alanı zorunludur.');
    errorCodes.push('MISSING_NATIONAL_ID');
  } else if (!normalizedNationalId) {
    errors.push('National ID geçerli bir T.C. Kimlik Numarası değil.');
    errorCodes.push('INVALID_NATIONAL_ID');
  }

  // 5. Email
  const normalizedEmail = normalizeAndValidateEmail(emailRaw);
  if (!emailRaw) {
    errors.push('Email alanı zorunludur.');
    errorCodes.push('MISSING_EMAIL');
  } else if (!normalizedEmail) {
    errors.push('Email geçerli bir e-posta formatında değil.');
    errorCodes.push('INVALID_EMAIL');
  }

  // 6. Phone
  const normalizedPhone = normalizeAndValidatePhone(phoneRaw);
  if (!phoneRaw) {
    errors.push('Phone alanı zorunludur.');
    errorCodes.push('MISSING_PHONE');
  } else if (!normalizedPhone) {
    errors.push('Phone geçerli bir telefon numarası formatında değil.');
    errorCodes.push('INVALID_PHONE');
  }

  // 7. Birth Date
  let parsedBirth: { date: Date; isoYmd: string } | null = null;
  if (!birthDateRaw) {
    errors.push('Birth Date alanı zorunludur.');
    errorCodes.push('MISSING_BIRTH_DATE');
  } else {
    parsedBirth = parseAndNormalizeCalendarDate(birthDateRaw);
    if (!parsedBirth) {
      errors.push('Birth Date geçerli bir tarih olmalıdır (YYYY-MM-DD veya DD.MM.YYYY).');
      errorCodes.push('INVALID_BIRTH_DATE');
    } else if (parsedBirth.date.getUTCFullYear() < 1900 || parsedBirth.date > referenceDate) {
      errors.push('Birth Date 1900 yılından sonra ve bugünden önce olmalıdır.');
      errorCodes.push('INVALID_BIRTH_DATE_RANGE');
    }
  }

  // 8. Created Date
  let parsedCreatedDate: Date | null = null;
  if (!createdDateRaw) {
    errors.push('Created Date alanı zorunludur.');
    errorCodes.push('MISSING_CREATED_DATE');
  } else {
    parsedCreatedDate = parseAndNormalizeCreatedDate(createdDateRaw);
    if (!parsedCreatedDate) {
      errors.push(
        'Created Date geçerli bir tarih formatında olmalıdır (ISO-8601, YYYY-MM-DD veya DD.MM.YYYY).',
      );
      errorCodes.push('INVALID_CREATED_DATE');
    } else {
      const maxAllowed = new Date(referenceDate.getTime() + 24 * 60 * 60 * 1000);
      if (parsedCreatedDate > maxAllowed) {
        errors.push('Created Date gelecek bir tarih olamaz.');
        errorCodes.push('INVALID_CREATED_DATE_RANGE');
      } else if (parsedBirth && parsedCreatedDate < parsedBirth.date) {
        errors.push('Created Date, Birth Date tarihinden önce olamaz.');
        errorCodes.push('INVALID_DATE_ORDER');
      }
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errorCode: errorCodes.length === 1 ? errorCodes[0] : 'MULTIPLE_VALIDATION_ERRORS',
      errors,
    };
  }

  return {
    valid: true,
    data: {
      rowNumber,
      customerId,
      firstName: normalizedFirstName!,
      lastName: normalizedLastName!,
      nationalId: normalizedNationalId!,
      email: normalizedEmail!,
      phone: normalizedPhone!,
      birthDate: parsedBirth!.isoYmd,
      createdDate: parsedCreatedDate!.toISOString(),
      rawData: {
        customerId,
        firstName: firstNameRaw,
        lastName: lastNameRaw,
        nationalId: nationalIdRaw,
        email: emailRaw,
        phone: phoneRaw,
        birthDate: birthDateRaw,
        createdDate: createdDateRaw,
      },
    },
  };
}
