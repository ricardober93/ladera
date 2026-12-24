import { useEffect, useState } from 'preact/hooks';
import { api } from '../lib/client';
import type { CartResponse } from '../lib/types';

export default function HeaderCart() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const cart = await api<CartResponse>('/api/cart');
        if (active) setCount(cart.itemCount);
      } catch {
        // El contador es decorativo; si falla la API no bloquea la navegación.
      }
    };
    void load();
    const onChange = () => void load();
    window.addEventListener('ladera:cart-updated', onChange);
    window.addEventListener('ladera:auth-changed', onChange);
    return () => {
      active = false;
      window.removeEventListener('ladera:cart-updated', onChange);
      window.removeEventListener('ladera:auth-changed', onChange);
    };
  }, []);

  return (
    <span class="cart-count" data-empty={count === 0 ? 'true' : 'false'} aria-live="polite" aria-label={`${count} productos en el carrito`}>
      {count}
    </span>
  );
}
