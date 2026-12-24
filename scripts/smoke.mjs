#!/usr/bin/env node
// Smoke test end-to-end contra el stack de Docker Compose.
// Recorre: registro -> catálogo -> carrito anónimo -> fusión -> checkout -> pago ->
// pedido pagado -> correo en Mailpit -> envío por admin -> pago rechazado con devolución de stock.
//
// Uso: node scripts/smoke.mjs
// Variables opcionales: SMOKE_BASE_URL (default http://localhost:4321), MAILPIT_URL (default http://localhost:8025)

const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:4321';
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const ADMIN = { email: 'admin@ladera.coffee', password: 'admin1234' };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let passed = 0;

function step(title) {
  console.log(`\n▶ ${title}`);
}

function ok(condition, message) {
  if (!condition) throw new Error(`FALLÓ: ${message}`);
  passed += 1;
  console.log(`  ✓ ${message}`);
}

async function waitFor(fn, { timeoutMs = 30000, intervalMs = 500, label = 'condición' } = {}) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timeout esperando ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

class Client {
  constructor(base = BASE) {
    this.base = base;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  storeCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair, ...attrs] = raw.split(';');
      const index = pair.indexOf('=');
      if (index === -1) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      const maxAge = attrs.map((attr) => attr.trim().toLowerCase()).find((attr) => attr.startsWith('max-age='));
      if (maxAge && Number(maxAge.split('=')[1]) <= 0) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(path, { method = 'GET', body } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    const cookie = this.cookieHeader();
    if (cookie) headers.cookie = cookie;
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    this.storeCookies(res);
    return res;
  }

  async json(path, opts) {
    const res = await this.request(path, opts);
    let data = null;
    try {
      data = await res.json();
    } catch {
      // sin JSON
    }
    return { status: res.status, data, res };
  }
}

async function mailpitMessages() {
  const res = await fetch(`${MAILPIT}/api/v1/messages?limit=100`);
  if (!res.ok) throw new Error(`Mailpit respondió ${res.status}`);
  const data = await res.json();
  return data.messages ?? [];
}

async function waitForEmail(to, subjectPart) {
  return waitFor(
    async () => {
      const messages = await mailpitMessages();
      return (
        messages.find(
          (message) =>
            (message.Subject ?? '').includes(subjectPart) &&
            (message.To ?? []).some((recipient) => (recipient.Address ?? '').toLowerCase() === to.toLowerCase()),
        ) ?? null
      );
    },
    { label: `correo "${subjectPart}" para ${to}` },
  );
}

async function main() {
  console.log(`Smoke test LADERA → ${BASE}`);

  // 1. Disponibilidad
  step('1. Stack disponible y storefront renderizando');
  await waitFor(
    async () => {
      const res = await fetch(`${BASE}/api/products`);
      return res.status === 200;
    },
    { label: 'API de catálogo' },
  );
  const home = await fetch(`${BASE}/`);
  const homeHtml = await home.text();
  ok(home.status === 200 && homeHtml.includes('LADERA'), 'la home del storefront responde 200 con la marca LADERA');
  const shop = await fetch(`${BASE}/tienda`);
  const shopHtml = await shop.text();
  ok(shop.status === 200 && shopHtml.includes('Casa Blend'), 'el catálogo renderiza productos');
  const detailPage = await fetch(`${BASE}/producto/casa-blend`);
  ok(detailPage.status === 200 && (await detailPage.text()).includes('Casa Blend'), 'el detalle de producto renderiza');

  // 2. Catálogo
  step('2. Catálogo LADERA');
  const anon = new Client();
  const productsRes = await anon.json('/api/products');
  ok(productsRes.status === 200, 'GET /api/products responde 200');
  const products = productsRes.data.products;
  ok(products.length === 16, `el catálogo tiene 16 productos (recibidos: ${products.length})`);
  const soldOut = products.filter((p) => p.stockState === 'agotado');
  ok(soldOut.length >= 1, 'hay al menos un producto agotado');
  const casa = products.find((p) => p.id === 'casa-blend');
  const finca = products.find((p) => p.id === 'finca-la-esperanza');
  ok(Boolean(casa && finca), 'Casa Blend y Finca La Esperanza existen');
  const casaStockBefore = casa.stock;
  const fincaStockBefore = finca.stock;

  // 3. Carrito anónimo
  step('3. Carrito anónimo en Redis (KVS)');
  const addAnon = await anon.json('/api/cart/items', { method: 'POST', body: { productId: 'casa-blend', qty: 2 } });
  ok(addAnon.status === 201, 'agregar 2 × Casa Blend sin sesión responde 201');
  ok(anon.cookies.has('ladera_cart'), 'se creó la cookie ladera_cart');
  ok(addAnon.data.itemCount === 2 && addAnon.data.subtotalCents === casa.priceCents * 2, 'el carrito anónimo calcula cantidades y subtotal');

  // 4. Registro y fusión del carrito
  step('4. Registro de cliente y fusión del carrito anónimo');
  const customer = new Client();
  customer.cookies = anon.cookies;
  const email = `smoke+${Date.now()}@ladera.coffee`;
  const register = await customer.json('/api/auth/register', {
    method: 'POST',
    body: { name: 'Smoke Test', email, password: 'smoke12345' },
  });
  ok(register.status === 201, 'registro de cliente responde 201');
  ok(customer.cookies.has('ladera_session'), 'se creó la cookie de sesión');
  const merge = await customer.json('/api/cart/merge', { method: 'POST' });
  ok(merge.status === 200, 'fusión de carrito responde 200');
  ok(merge.data.items.length === 1 && merge.data.items[0].qty === 2, 'el carrito del usuario conserva las 2 unidades anónimas');
  ok(!customer.cookies.has('ladera_cart'), 'la cookie del carrito anónimo se limpió');

  // 5. Checkout aprobado
  step('5. Checkout con tarjeta de prueba aprobada');
  const addMore = await customer.json('/api/cart/items', { method: 'POST', body: { productId: 'finca-la-esperanza', qty: 2 } });
  ok(addMore.status === 201, 'agregar 2 × Finca La Esperanza responde 201');
  const subtotal = casa.priceCents * 2 + finca.priceCents * 2;
  ok(addMore.data.subtotalCents === subtotal && subtotal >= 12_000_000, 'el subtotal supera $120.000 (envío gratis)');
  const method = await customer.json('/api/payments/methods', {
    method: 'POST',
    body: { cardNumber: '4242 4242 4242 4242', holder: 'Smoke Test' },
  });
  ok(method.status === 201 && method.data.method.last4 === '4242', 'tokenización de tarjeta aprobada');
  const idempotencyKey = crypto.randomUUID();
  const orderBody = {
    contact: { name: 'Smoke Test', email, phone: '3001234567' },
    shipping: { address: 'Cra 10 # 20-30, apto 201', city: 'Medellín', notes: 'Prueba smoke' },
    paymentMethodToken: method.data.method.token,
    idempotencyKey,
  };
  const created = await customer.json('/api/orders', { method: 'POST', body: orderBody });
  ok(created.status === 201, 'crear pedido responde 201');
  const order = created.data.order;
  ok(order.status === 'pending_payment', 'el pedido nace en pending_payment');
  ok(order.shippingCents === 0 && order.totalCents === subtotal, 'envío gratis aplicado y total correcto');
  const retry = await customer.json('/api/orders', { method: 'POST', body: orderBody });
  ok(retry.status === 200 && retry.data.order.id === order.id, 'reintento con la misma clave de idempotencia devuelve el mismo pedido');

  const paid = await waitFor(
    async () => {
      const res = await customer.json(`/api/orders/${order.id}`);
      if (res.status !== 200) return null;
      return res.data.order.status === 'pending_payment' ? null : res.data.order;
    },
    { label: 'pedido en estado paid' },
  );
  ok(paid.status === 'paid', 'el evento payment.succeeded deja el pedido en paid');
  ok(paid.history.some((entry) => entry.status === 'paid'), 'el historial registra la transición a paid');

  const cartAfter = await customer.json('/api/cart');
  ok(cartAfter.data.items.length === 0, 'el carrito se vació tras el pago');

  const casaAfter = await anon.json('/api/products/casa-blend');
  const fincaAfter = await anon.json('/api/products/finca-la-esperanza');
  ok(casaAfter.data.product.stock === casaStockBefore - 2, 'el stock de Casa Blend bajó en 2');
  ok(fincaAfter.data.product.stock === fincaStockBefore - 2, 'el stock de Finca La Esperanza bajó en 2');

  // 6. Correo de pago confirmado
  step('6. Notificación por correo (Mailpit)');
  const paidEmail = await waitForEmail(email, 'Pago confirmado');
  ok(Boolean(paidEmail), 'Mailpit recibió el correo "Pago confirmado"');

  // 7. Backoffice
  step('7. Backoffice: el admin marca el pedido como enviado');
  const forbidden = await customer.json(`/api/admin/orders/${order.id}/status`, {
    method: 'PATCH',
    body: { status: 'shipped' },
  });
  ok(forbidden.status === 403, 'un cliente no puede cambiar el estado de un pedido');
  const internal = await anon.json('/api/internal/carts/cualquiera');
  ok(internal.status === 404, 'el gateway no expone endpoints internos');
  const admin = new Client();
  const adminLogin = await admin.json('/api/auth/login', { method: 'POST', body: ADMIN });
  ok(adminLogin.status === 200 && adminLogin.data.user.role === 'admin', 'login del administrador demo');
  const toProcessing = await admin.json(`/api/admin/orders/${order.id}/status`, {
    method: 'PATCH',
    body: { status: 'processing' },
  });
  ok(toProcessing.status === 200 && toProcessing.data.order.status === 'processing', 'paid -> processing');
  const toShipped = await admin.json(`/api/admin/orders/${order.id}/status`, {
    method: 'PATCH',
    body: { status: 'shipped' },
  });
  ok(toShipped.status === 200 && toShipped.data.order.status === 'shipped', 'processing -> shipped');
  const invalidTransition = await admin.json(`/api/admin/orders/${order.id}/status`, {
    method: 'PATCH',
    body: { status: 'processing' },
  });
  ok(invalidTransition.status === 409, 'una transición inválida responde 409');
  const shippedEmail = await waitForEmail(email, 'va en camino');
  ok(Boolean(shippedEmail), 'Mailpit recibió el correo "Tu pedido va en camino"');

  // 8. Pago rechazado y compensación de stock
  step('8. Pago rechazado con tarjeta de prueba y devolución de stock');
  const stockBeforeReject = (await anon.json('/api/products/casa-blend')).data.product.stock;
  const addReject = await customer.json('/api/cart/items', { method: 'POST', body: { productId: 'casa-blend', qty: 1 } });
  ok(addReject.status === 201, 'agregar 1 × Casa Blend para el intento rechazado');
  const declineMethod = await customer.json('/api/payments/methods', {
    method: 'POST',
    body: { cardNumber: '4000 0000 0000 0002', holder: 'Smoke Test' },
  });
  ok(declineMethod.status === 201, 'tokenización de tarjeta de rechazo');
  const declinedOrder = await customer.json('/api/orders', {
    method: 'POST',
    body: { ...orderBody, paymentMethodToken: declineMethod.data.method.token, idempotencyKey: crypto.randomUUID() },
  });
  ok(declinedOrder.status === 201, 'crear pedido con tarjeta de rechazo responde 201');
  const failedOrder = await waitFor(
    async () => {
      const res = await customer.json(`/api/orders/${declinedOrder.data.order.id}`);
      if (res.status !== 200) return null;
      return res.data.order.status === 'pending_payment' ? null : res.data.order;
    },
    { label: 'pedido en estado payment_failed' },
  );
  ok(failedOrder.status === 'payment_failed', 'el pedido queda en payment_failed');
  const stockAfterReject = (await anon.json('/api/products/casa-blend')).data.product.stock;
  ok(stockAfterReject === stockBeforeReject, 'la compensación devolvió el stock reservado');
  const cartAfterReject = await customer.json('/api/cart');
  ok(cartAfterReject.data.items.some((item) => item.productId === 'casa-blend'), 'el carrito conserva el producto para reintentar');
  const failedEmail = await waitForEmail(email, 'No pudimos procesar tu pago');
  ok(Boolean(failedEmail), 'Mailpit recibió el correo "No pudimos procesar tu pago"');

  console.log(`\n✅ Smoke test completo: ${passed} verificaciones pasaron.`);
}

main().catch((err) => {
  console.error(`\n❌ ${err.message}`);
  process.exit(1);
});
