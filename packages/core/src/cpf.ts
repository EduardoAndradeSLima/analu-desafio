function calcCheckDigit(digits: number[]): number {
  const weightStart = digits.length + 1;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    sum += (digits[i] ?? 0) * (weightStart - i);
  }
  const rem = sum % 11;
  return rem < 2 ? 0 : 11 - rem;
}

export function formatCpf(raw: string): string {
  const d = raw.replace(/\D/g, "").slice(0, 11);
  if (d.length !== 11) return raw;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9, 11)}`;
}

export function isValidCpf(raw: string): boolean {
  const d = raw.replace(/\D/g, "");
  if (d.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(d)) return false;
  const nums = Array.from(d, Number);
  const d1 = calcCheckDigit(nums.slice(0, 9));
  const d2 = calcCheckDigit(nums.slice(0, 10));
  return nums[9] === d1 && nums[10] === d2;
}

/**
 * Generates a mathematically valid, deterministic fictional CPF for seeds/tests (LGPD).
 */
export function generateFictionalCpf(seedIndex: number): string {
  const baseNum = 100_000_000 + Math.abs(seedIndex * 7_919_123) % 889_999_999;
  const baseStr = String(baseNum).padStart(9, "0");
  const digits = Array.from(baseStr, Number);
  if (digits.every((x) => x === digits[0])) {
    digits[8] = ((digits[8] ?? 0) + 1) % 10;
  }
  digits.push(calcCheckDigit(digits));
  digits.push(calcCheckDigit(digits));
  return formatCpf(digits.join(""));
}
