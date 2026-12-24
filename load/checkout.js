import http from "k6/http";
import { check, sleep } from "k6";
import { randomUUID } from "https://jslib.k6.io/k6-utils/1.4.0/index.js";

// Flujo de compra completo: registro -> carrito -> tokenización -> pedido -> pago confirmado.
// Uso: BASE_URL=http://localhost:8080 k6 run load/checkout.js
// Cada iteración usa un usuario nuevo y compra 1 unidad de Casa Blend (stock inicial 40).
// Para correrlo contra el gateway local sin que el rate limit de auth lo corte, levántalo con:
//   RATE_LIMIT_AUTH_MAX=100000 RATE_LIMIT_PAYMENT_MAX=100000 docker compose up -d gateway

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";

export const options = {
  scenarios: {
    checkout: {
      executor: "per-vu-iterations",
      vus: 3,
      iterations: 8,
      maxDuration: "2m",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.02"],
    http_req_duration: ["p(95)<1500"],
  },
};

export default function () {
  const suffix = `${__VU}-${__ITER}-${Date.now()}`;
  const email = `load+${suffix}@ladera.coffee`;

  const register = http.post(
    `${BASE_URL}/api/auth/register`,
    JSON.stringify({ name: `Load ${suffix}`, email, password: "loadtest123" }),
    { headers: { "Content-Type": "application/json" } },
  );
  check(register, { "registro 201": (r) => r.status === 201 });

  const add = http.post(
    `${BASE_URL}/api/cart/items`,
    JSON.stringify({ productId: "casa-blend", qty: 1 }),
    { headers: { "Content-Type": "application/json" } },
  );
  check(add, { "carrito 201": (r) => r.status === 201 });

  const method = http.post(
    `${BASE_URL}/api/payments/methods`,
    JSON.stringify({ cardNumber: "4242 4242 4242 4242" }),
    { headers: { "Content-Type": "application/json" } },
  );
  check(method, { "tokenización 201": (r) => r.status === 201 });
  const token = method.json().method.token;

  const order = http.post(
    `${BASE_URL}/api/orders`,
    JSON.stringify({
      contact: { name: `Load ${suffix}`, email, phone: "3000000000" },
      shipping: { address: "Cra 10 # 20-30", city: "Medellín", notes: null },
      paymentMethodToken: token,
      idempotencyKey: `load-${suffix}-${Math.random().toString(36).slice(2, 10)}`,
    }),
    { headers: { "Content-Type": "application/json" } },
  );
  check(order, { "pedido 201": (r) => r.status === 201 });
  const orderId = order.json().order.id;

  let status = "pending_payment";
  for (let i = 0; i < 20 && status === "pending_payment"; i++) {
    sleep(0.5);
    const poll = http.get(`${BASE_URL}/api/orders/${orderId}`);
    if (poll.status === 200) status = poll.json().order.status;
  }
  check(status, { "pedido pagado": (s) => s === "paid" });
}
