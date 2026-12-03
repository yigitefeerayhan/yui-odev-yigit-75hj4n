import { describe, expect, it } from 'vitest';
import { generateValidTckn, isValidTckn } from '../../src/domain/validators/tckn-validator';

describe('TCKN Validator', () => {
  it('validates generated mathematically valid TCKN values', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const tckn = generateValidTckn(100_000_000 + seed * 137);
      expect(tckn).toHaveLength(11);
      expect(isValidTckn(tckn)).toBe(true);
    }
  });

  it('rejects TCKN starting with 0', () => {
    expect(isValidTckn('01234567890')).toBe(false);
  });

  it('rejects TCKN with non-numeric characters or wrong length', () => {
    expect(isValidTckn('1234567890')).toBe(false);
    expect(isValidTckn('123456789012')).toBe(false);
    expect(isValidTckn('1234567890A')).toBe(false);
    expect(isValidTckn('')).toBe(false);
  });

  it('rejects TCKN with corrupted 10th or 11th checksum digit', () => {
    const valid = generateValidTckn(246_813_579);
    const badTenth =
      valid.slice(0, 9) + String((Number(valid[9]) + 1) % 10) + valid.slice(10);
    const badEleventh = valid.slice(0, 10) + String((Number(valid[10]) + 1) % 10);

    expect(isValidTckn(valid)).toBe(true);
    expect(isValidTckn(badTenth)).toBe(false);
    expect(isValidTckn(badEleventh)).toBe(false);
  });
});
