import { useEffect, useState } from 'preact/hooks';
import { api } from '../lib/client';
import type { Order, OrderStatus } from '../lib/types';
import { statusLabel } from '../lib/ui';

interface Props {
  orderId: string;
  initialStatus: OrderStatus;
}

/**
 * Mientras el pedido está en pending_payment, consulta el estado hasta que el pago
 * se resuelve (evento payment.succeeded / payment.failed procesado por Order).
 */
export default function OrderStatus({ orderId, initialStatus }: Props) {
  const [status, setStatus] = useState<OrderStatus>(initialStatus);
  const [attempts, setAttempts] = useState(0);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (initialStatus !== 'pending_payment') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const maxAttempts = 20;

    const poll = async () => {
      try {
        const res = await api<{ order: Order }>(`/api/orders/${orderId}`);
        if (cancelled) return;
        if (res.order.status !== 'pending_payment') {
          window.location.reload();
          return;
        }
      } catch {
        // Un fallo puntual no detiene el sondeo.
      }
      if (cancelled) return;
      setAttempts((value) => {
        const next = value + 1;
        if (next >= maxAttempts) {
          setTimedOut(true);
          return value;
        }
        timer = setTimeout(() => void poll(), 1000);
        return next;
      });
    };

    timer = setTimeout(() => void poll(), 800);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [orderId, initialStatus]);

  if (initialStatus !== 'pending_payment') {
    return <span class={`status-badge status-${status}`}>{statusLabel(status)}</span>;
  }

  return (
    <>
      <span class={`status-badge status-${status}`}>{statusLabel(status)}</span>
      <div class="poller" role="status" aria-live="polite" style="margin-top: 16px; width: 100%;">
        <span class="spinner" aria-hidden="true" />
        <div>
          <strong>Estamos confirmando tu pago…</strong>
          <div class="small">
            {timedOut
              ? 'Está tomando más de lo normal. Recarga la página en unos segundos o revisa tu correo.'
              : 'Esto suele tardar unos segundos. No cierres esta ventana.'}
          </div>
        </div>
      </div>
    </>
  );
}
