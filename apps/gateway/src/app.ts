import { Hono } from "hono";
import {
  AppError,
  SESSION_COOKIE,
  bearerToken,
  createMetrics,
  errorPayload,
  parseCookies,
  requestIdOf,
  verifySession,
  type AppEnv,
  type AuthUser,
} from "@ladera/shared";

export interface GatewayServices {
  user: string;
  catalog: string;
  cart: string;
  order: string;
  payment: string;
}

export interface GatewayDeps {
  jwtSecret: string;
  services: GatewayServices;
  fetchImpl?: typeof fetch;
  rateLimits?: {
    generalMax?: number;
    authMax?: number;
    paymentMax?: number;
    windowMs?: number;
  };
  timeoutMs?: number;
  now?: () => number;
  trustProxy?: boolean;
}

function resolveClientIp(c: any, trustProxy: boolean): string {
  const socketIp =
    (c.env?.incoming?.socket?.remoteAddress as string | undefined) ?? undefined;
  const forwarded =
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    c.req.header("x-real-ip");
  if (trustProxy && forwarded) return forwarded;
  return socketIp || forwarded || "unknown";
}

type ServiceName = keyof GatewayServices;
type AuthMode = "public" | "optional" | "required" | "admin";
type RateBucket = "general" | "auth" | "payment";

interface RouteRule {
  prefix: string;
  target: ServiceName;
  auth: AuthMode;
  bucket: RateBucket;
}

const ROUTES: RouteRule[] = [
  { prefix: "/api/auth/login", target: "user", auth: "public", bucket: "auth" },
  {
    prefix: "/api/auth/register",
    target: "user",
    auth: "public",
    bucket: "auth",
  },
  { prefix: "/api/auth", target: "user", auth: "optional", bucket: "general" },
  { prefix: "/api/users", target: "user", auth: "required", bucket: "general" },
  {
    prefix: "/api/products",
    target: "catalog",
    auth: "public",
    bucket: "general",
  },
  {
    prefix: "/api/categories",
    target: "catalog",
    auth: "public",
    bucket: "general",
  },
  { prefix: "/api/cart", target: "cart", auth: "optional", bucket: "general" },
  {
    prefix: "/api/orders",
    target: "order",
    auth: "required",
    bucket: "general",
  },
  {
    prefix: "/api/payments",
    target: "payment",
    auth: "required",
    bucket: "payment",
  },
  {
    prefix: "/api/admin/products",
    target: "catalog",
    auth: "admin",
    bucket: "general",
  },
  {
    prefix: "/api/admin/orders",
    target: "order",
    auth: "admin",
    bucket: "general",
  },
];

function matchRoute(path: string): RouteRule | null {
  let best: RouteRule | null = null;
  for (const rule of ROUTES) {
    if (path === rule.prefix || path.startsWith(`${rule.prefix}/`)) {
      if (!best || rule.prefix.length > best.prefix.length) best = rule;
    }
  }
  return best;
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
]);
const STRIPPED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "x-user-id",
  "x-user-role",
  "x-user-email",
  "x-user-name",
  "x-request-id",
  "x-forwarded-for",
  "x-real-ip",
]);

export function createGatewayApp(deps: GatewayDeps) {
  const app = new Hono<AppEnv>();
  const metrics = createMetrics("gateway");
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 5000;
  const now = deps.now ?? (() => Date.now());
  const trustProxy = deps.trustProxy ?? false;
  const windowMs = deps.rateLimits?.windowMs ?? 60_000;
  const limits: Record<RateBucket, number> = {
    general: deps.rateLimits?.generalMax ?? 300,
    auth: deps.rateLimits?.authMax ?? 20,
    payment: deps.rateLimits?.paymentMax ?? 60,
  };
  const hits = new Map<string, number[]>();

  function checkRateLimit(
    bucket: RateBucket,
    ip: string,
  ): { allowed: boolean; retryAfterSeconds: number } {
    const key = `${bucket}:${ip}`;
    const current = now();
    const recent = (hits.get(key) ?? []).filter(
      (ts) => current - ts < windowMs,
    );
    if (recent.length >= limits[bucket]) {
      hits.set(key, recent);
      const oldest = recent[0] ?? current;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((windowMs - (current - oldest)) / 1000),
        ),
      };
    }
    recent.push(current);
    hits.set(key, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  app.use("*", async (c, next) => {
    const requestId = c.req.header("x-request-id") || crypto.randomUUID();
    c.set("requestId", requestId);
    c.header("x-request-id", requestId);
    await next();
  });
  app.use("*", metrics.middleware);

  app.onError((err, c) => {
    const { status, body } = errorPayload(err, requestIdOf(c));
    if (status >= 500) console.error(err);
    return c.json(body, status as 500);
  });

  app.notFound((c) =>
    c.json(
      {
        error: { code: "not_found", message: "Ruta no encontrada" },
        requestId: requestIdOf(c),
      },
      404,
    ),
  );

  app.get("/metrics", metrics.handler);

  app.get("/health", async (c) => {
    const entries = await Promise.all(
      (Object.entries(deps.services) as Array<[ServiceName, string]>).map(
        async ([name, baseUrl]) => {
          try {
            const res = await fetchImpl(`${baseUrl}/health`, {
              signal: AbortSignal.timeout(1500),
            });
            return [name, res.ok ? "ok" : "down"] as const;
          } catch {
            return [name, "down"] as const;
          }
        },
      ),
    );
    const services = Object.fromEntries(entries);
    const healthy = entries.every(([, status]) => status === "ok");
    return c.json(
      { status: healthy ? "ok" : "degraded", services },
      healthy ? 200 : 503,
    );
  });

  app.all("/api/*", async (c) => {
    const requestId = requestIdOf(c);
    const path = c.req.path;
    const method = c.req.method;
    const ip = resolveClientIp(c, trustProxy);

    const rule = matchRoute(path);
    if (!rule) {
      throw new AppError(404, "not_found", "Ruta no encontrada");
    }

    const limit = checkRateLimit(rule.bucket, ip);
    if (!limit.allowed) {
      c.header("Retry-After", String(limit.retryAfterSeconds));
      throw new AppError(
        429,
        "rate_limited",
        "Demasiadas peticiones; intenta de nuevo en un momento",
      );
    }

    const cookies = parseCookies(c.req.header("cookie"));
    const token =
      cookies[SESSION_COOKIE] ?? bearerToken(c.req.header("authorization"));
    const user: AuthUser | null = token
      ? await verifySession(token, deps.jwtSecret)
      : null;

    if (rule.auth === "required" && !user) {
      throw new AppError(
        401,
        "unauthenticated",
        "Inicia sesión para continuar",
      );
    }
    if (rule.auth === "admin") {
      if (!user)
        throw new AppError(
          401,
          "unauthenticated",
          "Inicia sesión para continuar",
        );
      if (user.role !== "admin")
        throw new AppError(
          403,
          "forbidden",
          "Se requiere rol de administrador",
        );
    }

    const upstreamHeaders = new Headers();
    for (const [key, value] of c.req.raw.headers.entries()) {
      if (STRIPPED_REQUEST_HEADERS.has(key.toLowerCase())) continue;
      upstreamHeaders.set(key, value);
    }
    upstreamHeaders.set("x-request-id", requestId);
    upstreamHeaders.set("x-forwarded-for", ip);
    if (user) {
      upstreamHeaders.set("x-user-id", user.id);
      upstreamHeaders.set("x-user-role", user.role);
      upstreamHeaders.set("x-user-email", user.email);
      upstreamHeaders.set("x-user-name", encodeURIComponent(user.name));
    }

    const search = new URL(c.req.url).search;
    const targetUrl = `${deps.services[rule.target]}${path}${search}`;
    const init: RequestInit = {
      method,
      headers: upstreamHeaders,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    };
    if (method !== "GET" && method !== "HEAD") {
      init.body = await c.req.arrayBuffer();
    }

    let upstream: Response;
    try {
      upstream = await fetchImpl(targetUrl, init);
    } catch {
      throw new AppError(
        503,
        "service_unavailable",
        "El servicio no está disponible en este momento",
        {
          service: rule.target,
        },
      );
    }

    const responseHeaders = new Headers();
    upstream.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (HOP_BY_HOP.has(lower) || lower === "set-cookie") return;
      responseHeaders.set(key, value);
    });
    const setCookies =
      typeof upstream.headers.getSetCookie === "function"
        ? upstream.headers.getSetCookie()
        : [];
    for (const cookie of setCookies)
      responseHeaders.append("set-cookie", cookie);
    responseHeaders.set("x-request-id", requestId);

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  });

  return app;
}
