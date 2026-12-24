import { useEffect, useState } from 'preact/hooks';
import { api, notifyAuthChanged, notifyCartUpdated, type ApiError } from '../lib/client';
import type { Order, User } from '../lib/types';
import { formatCop, formatDate, isValidNextPath, shortId, statusLabel } from '../lib/ui';

interface Props {
  initialUser: User | null;
  next?: string;
}

export default function AccountView({ initialUser, next }: Props) {
  const [user, setUser] = useState<User | null>(initialUser);
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState('');
  const [profileName, setProfileName] = useState(initialUser?.name ?? '');
  const [profilePhone, setProfilePhone] = useState(initialUser?.phone ?? '');
  const [profileAddress, setProfileAddress] = useState(initialUser?.address ?? '');
  const [profileMessage, setProfileMessage] = useState('');
  const [profileError, setProfileError] = useState('');

  async function loadOrders() {
    setOrdersLoading(true);
    setOrdersError('');
    try {
      const res = await api<{ orders: Order[] }>('/api/orders');
      setOrders(res.orders);
    } catch (err) {
      setOrdersError((err as ApiError).message);
    } finally {
      setOrdersLoading(false);
    }
  }

  useEffect(() => {
    if (user) void loadOrders();
  }, [user?.id]);

  async function afterAuth(nextUser: User) {
    notifyAuthChanged();
    try {
      await api('/api/cart/merge', { method: 'POST' });
      notifyCartUpdated();
    } catch {
      // La fusión del carrito es best-effort; no bloquea el inicio de sesión.
    }
    setUser(nextUser);
    setProfileName(nextUser.name);
    setProfilePhone(nextUser.phone ?? '');
    setProfileAddress(nextUser.address ?? '');
    if (isValidNextPath(next)) {
      window.location.href = next;
    }
  }

  async function handleLogin(event: Event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api<{ user: User }>('/api/auth/login', {
        method: 'POST',
        body: { email: loginEmail.trim(), password: loginPassword },
      });
      await afterAuth(res.user);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRegister(event: Event) {
    event.preventDefault();
    setError('');
    if (regPassword.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ user: User }>('/api/auth/register', {
        method: 'POST',
        body: { name: regName.trim(), email: regEmail.trim(), password: regPassword },
      });
      await afterAuth(res.user);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    setBusy(true);
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // aunque falle la API, limpiamos el estado local
    }
    notifyAuthChanged();
    notifyCartUpdated();
    setUser(null);
    setOrders([]);
    setBusy(false);
    setLoginPassword('');
  }

  async function handleProfileSave(event: Event) {
    event.preventDefault();
    setProfileMessage('');
    setProfileError('');
    try {
      const res = await api<{ user: User }>('/api/users/me', {
        method: 'PATCH',
        body: {
          name: profileName.trim(),
          phone: profilePhone.trim() || null,
          address: profileAddress.trim() || null,
        },
      });
      setUser(res.user);
      setProfileMessage('Perfil actualizado.');
    } catch (err) {
      setProfileError((err as ApiError).message);
    }
  }

  if (!user) {
    return (
      <div class="container" style="padding-bottom: 72px;">
        <div class="auth-card" style="max-width: 480px; margin: 0 auto;">
          <span class="eyebrow">Tu cuenta LADERA</span>
          <h1>{tab === 'login' ? 'Hola de nuevo' : 'Crea tu cuenta'}</h1>
          <p>
            {next === '/checkout'
              ? 'Inicia sesión para continuar con tu pago. Tu carrito se conservará.'
              : 'Guarda tus pedidos y tu carrito para encontrarlo en cualquier dispositivo.'}
          </p>

          <div class="tabs" role="tablist" aria-label="Ingresar o registrarse">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'login'}
              class={`tab${tab === 'login' ? ' active' : ''}`}
              onClick={() => {
                setTab('login');
                setError('');
              }}
            >
              Ingresar
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'register'}
              class={`tab${tab === 'register' ? ' active' : ''}`}
              onClick={() => {
                setTab('register');
                setError('');
              }}
            >
              Crear cuenta
            </button>
          </div>

          {error && <div class="alert alert-error" role="alert">{error}</div>}

          {tab === 'login' ? (
            <form class="form-stack" onSubmit={handleLogin}>
              <div class="field">
                <label for="login-email">Email</label>
                <input
                  class="input"
                  id="login-email"
                  type="email"
                  autocomplete="email"
                  required
                  value={loginEmail}
                  onInput={(e) => setLoginEmail((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label for="login-password">Contraseña</label>
                <input
                  class="input"
                  id="login-password"
                  type="password"
                  autocomplete="current-password"
                  required
                  value={loginPassword}
                  onInput={(e) => setLoginPassword((e.target as HTMLInputElement).value)}
                />
              </div>
              <button type="submit" class="btn btn-primary btn-block" disabled={busy}>
                {busy ? 'Ingresando…' : 'Ingresar'}
              </button>
              <p class="small muted" style="text-align: center;">
                Demo: <strong>cliente@ladera.coffee</strong> / <strong>cliente1234</strong>
              </p>
            </form>
          ) : (
            <form class="form-stack" onSubmit={handleRegister}>
              <div class="field">
                <label for="reg-name">Nombre completo</label>
                <input
                  class="input"
                  id="reg-name"
                  autocomplete="name"
                  required
                  minLength={2}
                  value={regName}
                  onInput={(e) => setRegName((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label for="reg-email">Email</label>
                <input
                  class="input"
                  id="reg-email"
                  type="email"
                  autocomplete="email"
                  required
                  value={regEmail}
                  onInput={(e) => setRegEmail((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label for="reg-password">Contraseña (mínimo 8 caracteres)</label>
                <input
                  class="input"
                  id="reg-password"
                  type="password"
                  autocomplete="new-password"
                  required
                  minLength={8}
                  value={regPassword}
                  onInput={(e) => setRegPassword((e.target as HTMLInputElement).value)}
                />
              </div>
              <button type="submit" class="btn btn-primary btn-block" disabled={busy}>
                {busy ? 'Creando cuenta…' : 'Crear cuenta'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div class="container">
      <div class="account-layout">
        <div>
          <section class="panel">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;">
              <div>
                <span class="eyebrow">Tu cuenta</span>
                <h2 style="margin-top: 4px;">{user.name}</h2>
                <p class="small muted">{user.email}</p>
              </div>
              {user.role === 'admin' && <span class="badge badge-featured">Admin</span>}
            </div>
            <p style="margin: 14px 0 18px;">
              <a class="link-arrow" href="/cuenta">← Volver al inicio de la cuenta</a>
            </p>
            <div style="display: flex; gap: 10px; flex-wrap: wrap;">
              {user.role === 'admin' && <a class="btn btn-secondary btn-small" href="/admin">Ir al backoffice</a>}
              <button type="button" class="btn btn-ghost btn-small" disabled={busy} onClick={() => void handleLogout()}>
                Cerrar sesión
              </button>
            </div>
          </section>

          <section class="panel">
            <h2>Datos de contacto</h2>
            {profileMessage && <div class="alert alert-success" role="status">{profileMessage}</div>}
            {profileError && <div class="alert alert-error" role="alert">{profileError}</div>}
            <form class="form-stack" onSubmit={handleProfileSave}>
              <div class="field">
                <label for="profile-name">Nombre</label>
                <input
                  class="input"
                  id="profile-name"
                  value={profileName}
                  onInput={(e) => setProfileName((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label for="profile-phone">Teléfono</label>
                <input
                  class="input"
                  id="profile-phone"
                  type="tel"
                  value={profilePhone}
                  onInput={(e) => setProfilePhone((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field">
                <label for="profile-address">Dirección</label>
                <input
                  class="input"
                  id="profile-address"
                  value={profileAddress}
                  onInput={(e) => setProfileAddress((e.target as HTMLInputElement).value)}
                />
              </div>
              <button type="submit" class="btn btn-primary btn-small">
                Guardar cambios
              </button>
            </form>
          </section>
        </div>

        <section class="panel">
          <h2>Mis pedidos</h2>
          {ordersLoading && <div class="loading-block">Cargando pedidos…</div>}
          {ordersError && (
            <div class="alert alert-error" role="alert">
              {ordersError}{' '}
              <button type="button" class="btn btn-small btn-secondary" onClick={() => void loadOrders()}>
                Reintentar
              </button>
            </div>
          )}
          {!ordersLoading && !ordersError && orders.length === 0 && (
            <div class="empty-state" style="padding: 36px 18px;">
              <h2 style="font-size: 1.35rem;">Todavía no tienes pedidos</h2>
              <p>Cuando compres algo, lo verás aquí con su estado y seguimiento.</p>
              <a class="btn btn-primary" href="/tienda">Explorar la tienda</a>
            </div>
          )}
          {orders.map((order) => (
            <div key={order.id} class="order-row">
              <div>
                <a class="order-link" href={`/pedido/${order.id}`}>Pedido #{shortId(order.id)}</a>
                <div class="small muted">
                  {formatDate(order.createdAt)} · {order.items.reduce((sum, item) => sum + item.qty, 0)} productos
                </div>
              </div>
              <div style="display: flex; align-items: center; gap: 12px;">
                <span class={`status-badge status-${order.status}`}>{statusLabel(order.status)}</span>
                <strong>{formatCop(order.totalCents)}</strong>
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
