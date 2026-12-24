import { useState } from 'preact/hooks';
import { api, notifyCartUpdated, type ApiError } from '../lib/client';
import type { CartResponse, StockState } from '../lib/types';
import { stockHint } from '../lib/ui';

interface Props {
  productId: string;
  stock: number;
  stockState: StockState;
  grindOptions: string[];
}

export default function AddToCart({ productId, stock, stockState, grindOptions }: Props) {
  const soldOut = stockState === 'agotado';
  const [grind, setGrind] = useState(grindOptions[0] ?? '');
  const [qty, setQty] = useState(1);
  const [status, setStatus] = useState<'idle' | 'loading' | 'added' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const maxQty = Math.max(1, Math.min(stock, 99));

  async function addToCart() {
    setStatus('loading');
    setMessage('');
    try {
      await api<CartResponse>('/api/cart/items', { method: 'POST', body: { productId, qty } });
      setStatus('added');
      notifyCartUpdated();
    } catch (err) {
      const error = err as ApiError;
      setStatus('error');
      setMessage(error.message);
    }
  }

  return (
    <div class="buy-box">
      {grindOptions.length > 0 && (
        <div class="option-group">
          <span class="option-label" id="grind-label">Molienda</span>
          <div class="option-pills" role="radiogroup" aria-labelledby="grind-label">
            {grindOptions.map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={grind === option}
                class={`option-pill${grind === option ? ' selected' : ''}`}
                onClick={() => setGrind(option)}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      )}

      <div class="option-group">
        <span class="option-label">Cantidad</span>
        <div class="buy-row">
          <div class="qty-stepper">
            <button
              type="button"
              aria-label="Quitar una unidad"
              disabled={soldOut || qty <= 1}
              onClick={() => setQty((value) => Math.max(1, value - 1))}
            >
              −
            </button>
            <span aria-live="polite">{qty}</span>
            <button
              type="button"
              aria-label="Agregar una unidad"
              disabled={soldOut || qty >= maxQty}
              onClick={() => setQty((value) => Math.min(maxQty, value + 1))}
            >
              +
            </button>
          </div>
          <button
            type="button"
            class="btn btn-primary"
            disabled={soldOut || status === 'loading'}
            onClick={() => void addToCart()}
          >
            {soldOut ? 'Agotado' : status === 'loading' ? 'Agregando…' : 'Agregar al carrito'}
          </button>
        </div>
        <span class="stock-hint">{stockHint(stock, stockState)}</span>
      </div>

      {status === 'added' && (
        <div class="alert alert-success" role="status" style="margin-bottom: 0;">
          Listo: agregamos {qty} × {grindOptions.length > 0 ? grind.toLowerCase() : 'producto'} a tu carrito.{' '}
          <a href="/carrito" style="text-decoration: underline; font-weight: 600;">Ir al carrito</a>
        </div>
      )}
      {status === 'error' && (
        <div class="alert alert-error" role="alert" style="margin-bottom: 0;">
          {message}
        </div>
      )}
    </div>
  );
}
