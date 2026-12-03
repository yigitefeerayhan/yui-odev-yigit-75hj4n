/**
 * Validates Turkish Republic Identification Number (T.C. Kimlik Numarası)
 * using the official 11-digit checksum algorithm:
 *  1. Must be 11 ASCII digits and cannot start with '0'.
 *  2. 10th digit = (((sum of digits 1,3,5,7,9) * 7) - (sum of digits 2,4,6,8)) mod 10.
 *  3. 11th digit = (sum of first 10 digits) mod 10.
 */
export function isValidTckn(value: string): boolean {
  if (!/^\d{11}$/.test(value)) {
    return false;
  }

  if (value.charCodeAt(0) === 48) {
    // Starts with '0'
    return false;
  }

  const d: number[] = new Array<number>(11);
  for (let i = 0; i < 11; i++) {
    d[i] = value.charCodeAt(i) - 48;
  }

  const oddSum = d[0] + d[2] + d[4] + d[6] + d[8];
  const evenSum = d[1] + d[3] + d[5] + d[7];

  const expectedTenth = (((oddSum * 7 - evenSum) % 10) + 10) % 10;
  if (d[9] !== expectedTenth) {
    return false;
  }

  let firstTenSum = 0;
  for (let i = 0; i < 10; i++) {
    firstTenSum += d[i];
  }

  const expectedEleventh = firstTenSum % 10;
  return d[10] === expectedEleventh;
}

/**
 * Generates a mathematically valid 11-digit T.C. Kimlik Numarası from a 9-digit base seed.
 * Useful for deterministic test data and sample CSV generation.
 */
export function generateValidTckn(baseNineDigits: number): string {
  const normalizedBase = 100_000_000 + (Math.abs(Math.floor(baseNineDigits)) % 899_999_999);
  const str = String(normalizedBase);
  const d = str.split('').map(Number);

  const oddSum = d[0] + d[2] + d[4] + d[6] + d[8];
  const evenSum = d[1] + d[3] + d[5] + d[7];
  const tenth = (((oddSum * 7 - evenSum) % 10) + 10) % 10;
  const eleventh = (oddSum + evenSum + tenth) % 10;

  return `${str}${tenth}${eleventh}`;
}
