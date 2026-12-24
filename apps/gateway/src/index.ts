import "./tracing.js";
import { serve } from "@hono/node-server";
import { createLogger } from "@ladera/shared";
import { createGatewayApp } from "./app.js";

const logger = createLogger("gateway");
const port = Number(process.env.PORT ?? 8080);
const jwtSecret =
  process.env.JWT_SECRET ?? "dev-secret-cambia-esto-en-produccion";

const app = createGatewayApp({
  jwtSecret,
  services: {
    user: process.env.USER_URL ?? "http://localhost:3001",
    catalog: process.env.CATALOG_URL ?? "http://localhost:3002",
    cart: process.env.CART_URL ?? "http://localhost:3003",
    order: process.env.ORDER_URL ?? "http://localhost:3004",
    payment: process.env.PAYMENT_URL ?? "http://localhost:3005",
  },
  rateLimits: {
    generalMax: Number(process.env.RATE_LIMIT_GENERAL_MAX ?? 300),
    authMax: Number(process.env.RATE_LIMIT_AUTH_MAX ?? 20),
    paymentMax: Number(process.env.RATE_LIMIT_PAYMENT_MAX ?? 60),
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000),
  },
  // Detrás de Cloudflare Tunnel / proxy inverso se confía en X-Forwarded-For.
  trustProxy: process.env.TRUST_PROXY === "true",
});

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, (info) => {
  logger.info({ port: info.port }, "API Gateway escuchando");
});
