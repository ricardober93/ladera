# Proposal: LADERA — tienda de café de especialidad con microservicios

## Why

Ricardo necesita una pieza de portafolio que demuestre experiencia real en sistemas distribuidos mientras aplica a roles de fullstack y product builder. Un tutorial de microservicios CRUD no alcanza: hace falta un producto completo, con una demo viva y decisiones de sistema defendibles en entrevista. LADERA es una tienda ficticia de café de especialidad y especialidades de la casa, dockerizada y levantable con un solo comando.

## What Changes

- Se crea desde cero un monorepo TypeScript con seis microservicios (user, catalog, cart, order, payment, notification), un API Gateway y un storefront Astro + Preact.
- El carrito vive en Redis como KVS (`cart:user:*` / `cart:anon:*`), con TTL y fusión al iniciar sesión.
- El checkout es una saga dirigida por eventos con patrón outbox: `order.created` → cobro → `payment.succeeded` / `payment.failed` → actualización de pedido, liberación de stock y correo.
- Se agrega un backoffice mínimo para gestionar pedidos e inventario.
- Se dockeriza todo con Docker Compose (Postgres, Redis, RabbitMQ, Mailpit, servicios, gateway, storefront) y un perfil opcional de observabilidad (Prometheus, Grafana, Loki, Tempo, Alloy).
- Se incluye pipeline de GitHub Actions, pruebas unitarias y un smoke test end-to-end.
- Se siembra la tienda LADERA con 16 productos, categorías, imágenes reales de Unsplash (guardadas en el repo con créditos) y usuarios demo.

## Capabilities

### New Capabilities

- `accounts`: registro, inicio de sesión, sesión JWT en cookie httpOnly, perfil y roles (`customer` / `admin`).
- `catalog`: catálogo de productos y categorías, búsqueda y filtros, stock, reservas atómicas y liberación de stock.
- `cart`: carrito en Redis como KVS, carrito anónimo y de usuario, fusión al iniciar sesión, validación de stock y precios contra catálogo.
- `orders`: creación de pedido con snapshot de precios, saga de checkout por eventos, máquina de estados, historial y compensación de stock.
- `payments`: tokenización simulada de tarjeta, cobro con proveedor `mock` o `stripe` (test), idempotencia y publicación de eventos.
- `notifications`: correos transaccionales disparados por eventos, plantillas en español, registro de envíos y reintentos.
- `storefront`: tienda pública LADERA (home, catálogo, detalle, carrito, checkout, cuenta, pedido) en español.
- `backoffice`: panel de administración para pedidos (cambiar estado) e inventario (stock, precio, disponibilidad).
- `platform`: Docker Compose de un comando, API Gateway con autenticación y rate limit, broker con outbox y DLQ, observabilidad y CI.

### Modified Capabilities

- Ninguna. El repositorio no tenía capacidades previas.

## Impact

- **Nuevo código**: `apps/` (storefront, gateway), `services/` (user, catalog, cart, order, payment, notification), `packages/shared`, `infra/`, `load/`, `scripts/`, `.github/workflows/`.
- **Dependencias nuevas**: Node 22, Hono, Astro + Preact, `pg`, `ioredis`, `amqplib`, `pino`, `prom-client`, OpenTelemetry, `nodemailer`, `zod`, `vitest`.
- **Infraestructura**: Docker Compose con Postgres, Redis, RabbitMQ, Mailpit y perfil de observabilidad. Sin servicios en la nube obligatorios; Stripe test es opcional.
- **Datos**: catálogo semilla ficticio de LADERA e imágenes reales de Unsplash (licencia Unsplash, créditos en `docs/CREDITS.md`).
- **Fuera de alcance**: cupones, envíos reales, multi-moneda, reseñas, suscripciones recurrentes, Kubernetes y despliegue automatizado a un VPS (documentado como evolución).
