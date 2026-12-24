export type CardBrand = 'visa' | 'mastercard' | 'amex' | 'desconocida';
export type CardOutcome = 'approved' | 'declined';

export const TEST_CARDS = {
  approved: '4242424242424242',
  declined: '4000000000000002',
  declinedFunds: '4000000000009995',
} as const;

export function normalizeCardNumber(input: string): string {
  return input.replace(/[\s-]/g, '');
}

export function luhnCheck(input: string): boolean {
  const digits = normalizeCardNumber(input);
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

export function detectBrand(input: string): CardBrand {
  const digits = normalizeCardNumber(input);
  if (digits.startsWith('4')) return 'visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'mastercard';
  if (/^3[47]/.test(digits)) return 'amex';
  return 'desconocida';
}

export function cardLast4(input: string): string {
  return normalizeCardNumber(input).slice(-4);
}

/** En modo demo solo las tarjetas de rechazo conocidas se rechazan. */
export function expectedOutcome(input: string): CardOutcome {
  const digits = normalizeCardNumber(input);
  return digits === TEST_CARDS.declined || digits === TEST_CARDS.declinedFunds ? 'declined' : 'approved';
}
