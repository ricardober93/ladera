import { useEffect, useRef, useState } from 'preact/hooks';
import { api, notifyCartUpdated, type ApiError } from '../lib/client';
import type { CartResponse, Order, User } from '../lib/types';
import { formatCop, shippingFor } from '../lib/ui';

interface Props {
  user: User;
}

const TEST_CARDS = [
  {
    id: 'approved',
    title: 'Visa de prueba · aprobada',
    number: '4242 4242 4242 4242',
    hint: 'El pago se aprueba al instante',
  },
  {
    id: 'declined',
    title: 'Visa de prueba · rechazada',
    number: '4000 0000 0000 0002',
    hint: 'Simula un pago rechazado',
  },
] as const;

export default function CheckoutForm({ user }: Props) {
  const [cart, setCart] = useState<CartResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [address, setAddress] = useState(user.address ?? '');
  const [city, setCity] = useState('');
  const [notes, setNotes] = useState('');
  const [cardId, setCardId] = useState<(typeof TEST_CARDS)[number]['id']>('approved');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const idempotencyKey = useRef<string>('');

  useEffect(() => {
    idempotencyKey.current = crypto.randomUUID();
    const load = async () => {
      try {
        setCart(await api<CartResponse>('/api/cart'));
      } catch (err) {
        setLoadError((err as ApiError).message);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  function validate(): boolean {
    const errors: Record<string, string> = {};
    if (name.trim().length < 2) errors.name = 'Escribe tu nombre completo';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = 'Escribe un email válido';
    if (address.trim().length < 5) errors.address = 'Escribe la dirección de entrega';
    if (city.trim().length < 2) errors.city = 'Escribe la ciudad';
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(event: Event) {
    event.preventDefault();
    setSubmitError('');
    if (!cart || cart.items.length === 0 || cart.hasUnavailable) return;
    if (!validate()) return;

    setSubmitting(true);
    try {
      const card = TEST_CARDS.find((item) => item.id === cardId)!;
      const methodRes = await api<{ method: { token: string } }>('/api/payments/methods', {
        method: 'POST',
        body: { cardNumber: card.number, holder: name.trim() },
      });
      const orderRes = await api<{ order: Order }>('/api/orders', {
        method: 'POST',
        body: {
          contact: { name: name.trim(), email: email.trim().toLowerCase(), phone: phone.trim() || null },
          shipping: { address: address.trim(), city: city.trim(), notes: notes.trim() || null },
          paymentMethodToken: methodRes.method.token,
          idempotencyKey: idempotencyKey.current,
        },
      });
      notifyCartUpdated();
      window.location.href = `/pedido/${orderRes.order.id}`;
    } catch (err) {
      const error = err as ApiError;
      if (error.status === 401) {
        window.location.href = '/cuenta?next=/checkout';
        return;
      }
      setSubmitError(error.message);
      setSubmitting(false);
      if (error.code === 'cart_empty' || error.code === 'insufficient_stock') {
        try {
          setCart(await api<CartResponse>('/api/cart'));
        } catch {
          // se conserva el mensaje original
        }
      }
    }
  }

  if (loading) {
    return <div class="loading-block">Preparando tu checkout…</div>;
  }

  if (loadError) {
    return (
      <div class="alert alert-error" role="alert">
        {loadError}{' '}
        <a class="link-arrow" href="/carrito">Volver al carrito</a>
      </div>
    );
  }

  if (!cart || cart.items.length === 0) {
    return (
      <div class="empty-state" style="margin-bottom: 64px;">
        <h2>Tu carrito está vacío</h2>
        <p>Agrega productos antes de ir a pagar.</p>
        <a class="btn btn-primary" href="/tienda">Explorar la tienda</a>
      </div>
    );
  }

  const shippingCents = shippingFor(cart.subtotalCents);
  const totalCents = cart.subtotalCents + shippingCents;
  const blocked = cart.hasUnavailable;

  return (
    <form class="checkout-layout" onSubmit={handleSubmit} noValidate>
      <div class="checkout-form">
        {submitError && (
          <div class="alert alert-error" role="alert">
            {submitError}
          </div>
        )}
        {blocked && (
          <div class="alert alert-warn" role="alert">
            Hay productos no disponibles en tu carrito.{' '}
            <a href="/carrito" style="text-decoration: underline; font-weight: 600;">Revisar el carrito</a>
          </div>
        )}

        <section class="form-section">
          <h2 class="form-section-title"><span class="form-step">1</span> Contacto</h2>
          <div class="form-grid">
            <div class="field">
              <label for="checkout-name">Nombre completo</label>
              <input
                class="input"
                id="checkout-name"
                name="name"
                autocomplete="name"
                value={name}
                onInput={(e) => setName((e.target as HTMLInputElement).value)}
                aria-invalid={fieldErrors.name ? 'true' : undefined}
              />
              {fieldErrors.name && <span class="small" style="color: var(--error);">{fieldErrors.name}</span>}
            </div>
            <div class="field">
              <label for="checkout-email">Email</label>
              <input
                class="input"
                id="checkout-email"
                name="email"
                type="email"
                autocomplete="email"
                value={email}
                onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
                aria-invalid={fieldErrors.email ? 'true' : undefined}
              />
              {fieldErrors.email && <span class="small" style="color: var(--error);">{fieldErrors.email}</span>}
            </div>
            <div class="field">
              <label for="checkout-phone">Teléfono (opcional)</label>
              <input
                class="input"
                id="checkout-phone"
                name="phone"
                type="tel"
                autocomplete="tel"
                value={phone}
                onInput={(e) => setPhone((e.target as HTMLInputElement).value)}
              />
            </div>
          </div>
        </section>

        <section class="form-section">
          <h2 class="form-section-title"><span class="form-step">2</span> Envío</h2>
          <div class="form-grid">
            <div class="field span-2">
              <label for="checkout-address">Dirección</label>
              <input
                class="input"
                id="checkout-address"
                name="address"
                autocomplete="street-address"
                placeholder="Cra 10 # 20-30, apto 201"
                value={address}
                onInput={(e) => setAddress((e.target as HTMLInputElement).value)}
                aria-invalid={fieldErrors.address ? 'true' : undefined}
              />
              {fieldErrors.address && <span class="small" style="color: var(--error);">{fieldErrors.address}</span>}
            </div>
            <div class="field">
              <label for="checkout-city">Ciudad</label>
              <input
                class="input"
                id="checkout-city"
                name="city"
                autocomplete="address-level2"
                placeholder="Medellín"
                value={city}
                onInput={(e) => setCity((e.target as HTMLInputElement).value)}
                aria-invalid={fieldErrors.city ? 'true' : undefined}
              />
              {fieldErrors.city && <span class="small" style="color: var(--error);">{fieldErrors.city}</span>}
            </div>
            <div class="field">
              <label for="checkout-notes">Notas para la entrega (opcional)</label>
              <input
                class="input"
                id="checkout-notes"
                name="notes"
                placeholder="Dejar en portería"
                value={notes}
                onInput={(e) => setNotes((e.target as HTMLInputElement).value)}
              />
            </div>
          </div>
        </section>

        <section class="form-section">
          <h2 class="form-section-title"><span class="form-step">3</span> Pago</h2>
          <p class="small muted" style="margin-bottom: 14px;">
            Esta es una tienda de demostración: usa una tarjeta de prueba. No se cobra dinero real ni se guarda
            el número completo de la tarjeta.
          </p>
          <div class="card-options" role="radiogroup" aria-label="Tarjeta de prueba">
            {TEST_CARDS.map((card) => (
              <label key={card.id} class={`card-option${cardId === card.id ? ' selected' : ''}`}>
                <input
                  type="radio"
                  name="test-card"
                  value={card.id}
                  checked={cardId === card.id}
                  onChange={() => setCardId(card.id)}
                />
                <span>
                  <strong>{card.title}</strong>
                  <span class="test-card">{card.number}</span>
                  <span style="display: block;">{card.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </section>
      </div>

      <aside class="summary-card" aria-label="Resumen del pedido">
        <h2>Tu pedido</h2>
        <div class="checkout-summary-lines">
          {cart.items.map((line) => (
            <div key={line.productId} class="checkout-summary-line">
              <span>{line.qty} × {line.name}</span>
              <span>{formatCop(line.lineTotalCents)}</span>
            </div>
          ))}
        </div>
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
          Al confirmar, reservamos tus productos y procesamos el pago. Recibirás la confirmación por correo.
        </p>
        <button type="submit" class="btn btn-primary btn-block" disabled={submitting || blocked}>
          {submitting ? 'Procesando pago…' : `Pagar ${formatCop(totalCents)}`}
        </button>
        <p class="small muted" style="margin-top: 14px; text-align: center;">
          <a class="link-arrow" href="/carrito">← Volver al carrito</a>
        </p>
      </aside>
    </form>
  );
}
