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

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
const NAME_REGEX = /^[\p{L}][\p{L}\s'.-]{0,98}[\p{L}.]?$/u;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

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

export function normalizeHeaderName(rawHeader: string): string {
  return rawHeader.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, ' ');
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

function parseStrictCalendarDate(value: string): Date | null {
  const match = ISO_DATE_REGEX.exec(value);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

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

function parseCreatedDate(value: string): Date | null {
  const dateOnly = parseStrictCalendarDate(value);
  if (dateOnly) {
    return dateOnly;
  }

  // Allow full ISO timestamps like 2025-04-12T10:30:00Z or 2025-04-12 10:30:00
  const normalized = value.includes(' ') && !value.includes('T') ? value.replace(' ', 'T') : value;
  const datePartMatch = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?$/.exec(
    normalized,
  );
  if (!datePartMatch) {
    return null;
  }

  if (!parseStrictCalendarDate(datePartMatch[1])) {
    return null;
  }

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function normalizeAndValidatePhone(rawPhone: string): string | null {
  const trimmed = rawPhone.trim();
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
    // Common mistake: +90 0532... (13 digits with extra trunk 0) -> reject as malformed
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

  const customerId = (rawFields.customerId ?? '').trim();
  const firstName = (rawFields.firstName ?? '').trim();
  const lastName = (rawFields.lastName ?? '').trim();
  const nationalId = (rawFields.nationalId ?? '').trim();
  const emailRaw = (rawFields.email ?? '').trim();
  const phoneRaw = (rawFields.phone ?? '').trim();
  const birthDateRaw = (rawFields.birthDate ?? '').trim();
  const createdDateRaw = (rawFields.createdDate ?? '').trim();

  // 1. Customer ID
  if (!customerId) {
    errors.push('Customer ID alanı zorunludur.');
    errorCodes.push('MISSING_CUSTOMER_ID');
  } else if (customerId.length > 64) {
    errors.push('Customer ID en fazla 64 karakter olabilir.');
    errorCodes.push('INVALID_CUSTOMER_ID');
  }

  // 2. First Name
  if (!firstName) {
    errors.push('First Name alanı zorunludur.');
    errorCodes.push('MISSING_FIRST_NAME');
  } else if (firstName.length < 2 || firstName.length > 100 || !NAME_REGEX.test(firstName)) {
    errors.push('First Name geçerli bir ad formatında değil.');
    errorCodes.push('INVALID_FIRST_NAME');
  }

  // 3. Last Name
  if (!lastName) {
    errors.push('Last Name alanı zorunludur.');
    errorCodes.push('MISSING_LAST_NAME');
  } else if (lastName.length < 2 || lastName.length > 100 || !NAME_REGEX.test(lastName)) {
    errors.push('Last Name geçerli bir soyad formatında değil.');
    errorCodes.push('INVALID_LAST_NAME');
  }

  // 4. National ID (T.C. Kimlik Numarası)
  if (!nationalId) {
    errors.push('National ID (T.C. Kimlik No) alanı zorunludur.');
    errorCodes.push('MISSING_NATIONAL_ID');
  } else if (!isValidTckn(nationalId)) {
    errors.push('National ID geçerli bir T.C. Kimlik Numarası değil.');
    errorCodes.push('INVALID_NATIONAL_ID');
  }

  // 5. Email
  const normalizedEmail = emailRaw.toLowerCase();
  if (!emailRaw) {
    errors.push('Email alanı zorunludur.');
    errorCodes.push('MISSING_EMAIL');
  } else if (normalizedEmail.length > 255 || !EMAIL_REGEX.test(normalizedEmail)) {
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
  let parsedBirthDate: Date | null = null;
  if (!birthDateRaw) {
    errors.push('Birth Date alanı zorunludur.');
    errorCodes.push('MISSING_BIRTH_DATE');
  } else {
    parsedBirthDate = parseStrictCalendarDate(birthDateRaw);
    if (!parsedBirthDate) {
      errors.push('Birth Date YYYY-MM-DD formatında geçerli bir tarih olmalıdır.');
      errorCodes.push('INVALID_BIRTH_DATE');
    } else if (parsedBirthDate.getUTCFullYear() < 1900 || parsedBirthDate > referenceDate) {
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
    parsedCreatedDate = parseCreatedDate(createdDateRaw);
    if (!parsedCreatedDate) {
      errors.push('Created Date geçerli bir ISO tarih formatında olmalıdır (YYYY-MM-DD veya ISO-8601).');
      errorCodes.push('INVALID_CREATED_DATE');
    } else {
      // Allow small clock skew (1 day) for timezone differences
      const maxAllowed = new Date(referenceDate.getTime() + 24 * 60 * 60 * 1000);
      if (parsedCreatedDate > maxAllowed) {
        errors.push('Created Date gelecek bir tarih olamaz.');
        errorCodes.push('INVALID_CREATED_DATE_RANGE');
      } else if (parsedBirthDate && parsedCreatedDate < parsedBirthDate) {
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
      firstName,
      lastName,
      nationalId,
      email: normalizedEmail,
      phone: normalizedPhone!,
      birthDate: birthDateRaw,
      createdDate: parsedCreatedDate!.toISOString(),
      rawData: {
        customerId,
        firstName,
        lastName,
        nationalId,
        email: emailRaw,
        phone: phoneRaw,
        birthDate: birthDateRaw,
        createdDate: createdDateRaw,
      },
    },
  };
}
