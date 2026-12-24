import { describe, expect, it } from 'vitest';
import {
  adminTransitions,
  formatCop,
  isValidNextPath,
  luhnCheck,
  shippingFor,
  statusLabel,
  stockBadge,
  stockHint,
} from './ui';

describe('helpers de interfaz', () => {
  it('formatea precios en COP sin decimales', () => {
    expect(formatCop(4_200_000)).toBe('$ 42.000');
    expect(formatCop(13_500_000)).toBe('$ 135.000');
    expect(formatCop(950_000)).toBe('$ 9.500');
  });

  it('calcula el envío igual que la API', () => {
    expect(shippingFor(8_000_000)).toBe(1_200_000);
    expect(shippingFor(12_000_000)).toBe(0);
    expect(shippingFor(15_000_000)).toBe(0);
  });

  it('expone solo transiciones de administrador', () => {
    expect(adminTransitions('paid')).toEqual(['processing', 'cancelled']);
    expect(adminTransitions('pending_payment')).toEqual(['cancelled']);
    expect(adminTransitions('processing')).toEqual(['shipped']);
    expect(adminTransitions('delivered')).toEqual([]);
  });

  it('etiqueta estados y stock', () => {
    expect(statusLabel('payment_failed')).toBe('Pago rechazado');
    expect(stockBadge('agotado')).toBe('Agotado');
    expect(stockBadge('ultimas_unidades')).toBe('Últimas unidades');
    expect(stockBadge('disponible')).toBeNull();
    expect(stockHint(3, 'ultimas_unidades')).toContain('3');
  });

  it('valida rutas de retorno seguras', () => {
    expect(isValidNextPath('/checkout')).toBe(true);
    expect(isValidNextPath('https://evil.test')).toBe(false);
    expect(isValidNextPath('//evil.test')).toBe(false);
    expect(isValidNextPath(null)).toBe(false);
  });

  it('valida tarjetas de prueba con Luhn', () => {
    expect(luhnCheck('4242 4242 4242 4242')).toBe(true);
    expect(luhnCheck('4000 0000 0000 0002')).toBe(true);
    expect(luhnCheck('4242 4242 4242 4241')).toBe(false);
  });
});
