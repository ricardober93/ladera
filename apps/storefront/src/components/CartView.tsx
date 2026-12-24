import { useEffect, useState } from 'preact/hooks';
import { api, notifyCartUpdated, type ApiError } from '../lib/client';
import type { CartLine, CartResponse } from '../lib/types';
import { formatCop, shippingFor } from '../lib/ui';

function unavailableMessage(line: CartLine): string {
  switch (line.reason) {
    case 'agotado':
      return 'Este producto se agotó. Elimínalo para continuar.';
    case 'stock_insuficiente':
      return `Solo quedan ${line.stock} unidades. Baja la cantidad para continuar.`;
    case 'inactivo':
    case 'no_encontrado':
    default:
      return 'Este producto ya no está disponible. Elimínalo para continuar.';
  }
}

export default function CartView() {
  const [cart, setCart] = useState<CartResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError('');
    try {
      setCart(await api<CartResponse>('/api/cart'));
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function updateQty(productId: string, qty: number) {
    setBusyId(productId);
    setError('');
    try {
      const next = await api<CartResponse>(`/api/cart/items/${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        body: { qty },
      });
      setCart(next);
      notifyCartUpdated();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusyId(null);
    }
  }

  async function removeLine(productId: string) {
    setBusyId(productId);
    setError('');
    try {
      const next = await api<CartResponse>(`/api/cart/items/${encodeURIComponent(productId)}`, {
        method: 'DELETE',
      });
      setCart(next);
      notifyCartUpdated();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return <div class="loading-block">Cargando tu carrito…</div>;
  }

  if (error && !cart) {
    return (
      <div class="alert alert-error" role="alert">
        {error}{' '}
        <button type="button" class="btn btn-small btn-secondary" onClick={() => void load()}>
          Reintentar
        </button>
      </div>
    );
  }

  if (!cart || cart.items.length === 0) {
    return (
      <div class="empty-state" style="margin-bottom: 64px;">
        <h2>Tu carrito está vacío</h2>
        <p>Todavía no has agregado ningún café ni especialidad. Empieza por nuestra selección de la semana.</p>
        <a class="btn btn-primary" href="/tienda">Explorar la tienda</a>
      </div>
    );
  }

  const shippingCents = shippingFor(cart.subtotalCents);
  const totalCents = cart.subtotalCents + shippingCents;

  return (
    <div class="cart-layout">
      <div>
        {error && (
          <div class="alert alert-error" role="alert">
            {error}
          </div>
        )}
        <div class="cart-lines">
          {cart.items.map((line) => {
            const busy = busyId === line.productId;
            return (
              <article key={line.productId} class={`cart-line${line.available ? '' : ' is-unavailable'}`}>
                <a class="cart-line-media" href={`/producto/${line.slug}`} aria-label={line.name}>
                  {line.imageUrl ? (
                    <img src={line.imageUrl} alt={line.name} width="96" height="96" />
                  ) : (
                    <div class="skeleton" style="width: 96px; height: 96px;" />
                  )}
                </a>
                <div class="cart-line-info">
                  <h3>
                    <a href={`/producto/${line.slug}`}>{line.name}</a>
                  </h3>
                  <span class="price">{formatCop(line.unitPriceCents)} c/u</span>
                  {!line.available && (
                    <div class="alert alert-warn" role="status" style="margin: 10px 0 0; padding: 8px 12px;">
                      {unavailableMessage(line)}
                    </div>
                  )}
                  <div class="cart-line-controls">
                    <div class="qty-stepper">
                      <button
                        type="button"
                        aria-label={`Quitar una unidad de ${line.name}`}
                        disabled={busy || line.qty <= 1}
                        onClick={() => void updateQty(line.productId, line.qty - 1)}
                      >
                        −
                      </button>
                      <span aria-live="polite">{line.qty}</span>
                      <button
                        type="button"
                        aria-label={`Agregar una unidad de ${line.name}`}
                        disabled={busy || (line.stock > 0 && line.qty >= line.stock)}
                        onClick={() => void updateQty(line.productId, line.qty + 1)}
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      class="cart-line-remove"
                      disabled={busy}
                      onClick={() => void removeLine(line.productId)}
                    >
                      {busy ? 'Actualizando…' : 'Eliminar'}
                    </button>
                  </div>
                </div>
                <div class="cart-line-total">{formatCop(line.lineTotalCents)}</div>
              </article>
            );
          })}
        </div>
        <p class="small muted" style="margin-top: 16px;">
          <a class="link-arrow" href="/tienda">← Seguir comprando</a>
        </p>
      </div>

      <aside class="summary-card" aria-label="Resumen del carrito">
        <h2>Resumen</h2>
        <div class="summary-row">
          <span>Subtotal</span>
          <span>{formatCop(cart.subtotalCents)}</span>
        </div>
        <div class="summary-row">
          <span>Envío</span>
          <span>{shippingCents === 0 ? 'Gratis' : formatCop(shippingCents)}</span>
        </div>
        <div class="summary-row total">
          <span>Total</span>
          <span>{formatCop(totalCents)}</span>
        </div>
        <p class="summary-note">
          {shippingCents === 0
            ? 'Tu pedido tiene envío gratis.'
            : 'El envío es gratis en compras desde $120.000.'}
        </p>
        {cart.hasUnavailable ? (
          <>
            <div class="alert alert-warn" role="alert">
              Corrige los productos no disponibles antes de continuar.
            </div>
            <button type="button" class="btn btn-primary btn-block" disabled>
              Ir a pagar
            </button>
          </>
        ) : (
          <a class="btn btn-primary btn-block" href="/checkout">
            Ir a pagar
          </a>
        )}
        <p class="small muted" style="margin-top: 14px; text-align: center;">
          Al pagar te pediremos iniciar sesión para guardar tu carrito en tu cuenta.
        </p>
      </aside>
    </div>
  );
}
