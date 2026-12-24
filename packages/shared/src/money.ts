export const CURRENCY = 'COP' as const;

/** Precios y totales se guardan en centavos de COP (1 COP = 100 centavos). */
export const FREE_SHIPPING_THRESHOLD_CENTS = 120_000 * 100;
export const SHIPPING_CENTS = 12_000 * 100;

/** Convierte pesos colombianos enteros a centavos. */
export function cop(pesos: number): number {
  return Math.round(pesos * 100);
}

export function shippingCentsFor(subtotalCents: number): number {
  return subtotalCents >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : SHIPPING_CENTS;
}

export interface OrderTotals {
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
}

export function orderTotals(subtotalCents: number): OrderTotals {
  const shippingCents = shippingCentsFor(subtotalCents);
  return { subtotalCents, shippingCents, totalCents: subtotalCents + shippingCents };
}

export function formatCop(cents: number): string {
  const pesos = Math.round(cents / 100);
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(pesos);
}
