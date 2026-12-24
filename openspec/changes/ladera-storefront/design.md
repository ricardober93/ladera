# Design: LADERA — plataforma de microservicios

## Context

Repositorio vacío; el cambio se construye desde cero. Ver `proposal.md` para la motivación y `specs/` para el contrato de comportamiento. Restricciones que moldean el diseño:

- La demo debe levantarse con `docker compose up --build` sin claves externas obligatorias y correr en un VPS pequeño (2–4 GB de RAM).
- El carrito vive en Redis como KVS y debe ser el mismo entre dispositivos al iniciar sesión.
- El proyecto es pieza de portafolio: prima la claridad del código, la documentación y una demo viva sobre la infraestructura innecesaria.
- El volumen de trabajo es SMB: las builds de Docker deben excluir `node_modules` y evitar bind mounts pesados.

## Goals / Non-Goals

**Goals:**
- Seis servicios con responsabilidad única, base de datos propia y comunicación por REST (consultas) y eventos (checkout).
- Checkout confiable: outbox, consumidores idempotentes, DLQ y compensación de stock.
- Un comando para levantar todo; perfil opcional de observabilidad con métricas, logs y trazas.
- Storefront Astro + Preact con identidad LADERA, SSR y componentes interactivos.

**Non-Goals:**
- Kubernetes, Consul, ELK, Jenkins (se documentan como evolución en ADRs/README).
- Pasarela de pago real en producción, envíos reales, cupones, suscripciones, multi-moneda.
- Alta disponibilidad real: una instancia por servicio en Compose; el escalado se demuestra con `--scale` y k6.

## Decisions

### 1. Monorepo TypeScript con npm workspaces y Hono
- **Decisión**: `apps/` (storefront, gateway), `services/` (user, catalog, cart, order, payment, notification) y `packages/shared` (tipos, eventos Zod, logger, métricas, auth, outbox, broker). Hono en todos los servicios HTTP; Node 22; build con `tsc`.
- **Por qué**: consistente con la experiencia previa de Ricardo (Hono en KAMPEON), rápido de desarrollar y revisar, un solo `npm ci` y un Dockerfile compartido.
- **Alternativas**: Go (mejor historia de sistemas, pero no instalado y duplica tiempo de aprendizaje); NestJS (más estructura, más peso); polirepo (peor revisión para reclutadores).

### 2. Una instancia de Postgres con una base por servicio
- **Decisión**: un contenedor `postgres:16-alpine` con bases `user_db`, `catalog_db`, `order_db`, `payment_db`, `notification_db`; cada servicio accede solo a la suya con su propia conexión. Migraciones idempotentes al arrancar (`CREATE TABLE IF NOT EXISTS`).
- **Por qué**: aislamiento lógico (sin tablas compartidas) con bajo consumo de RAM para la demo. El caso de estudio explica el tradeoff y cómo separar instancias en producción.
- **Alternativas**: cuatro contenedores Postgres (más fiel, +300 MB de RAM); SQLite (menos creíble para concurrencia y reservas atómicas).

### 3. Carrito en Redis como hash
- **Decisión**: claves `cart:user:<userId>` y `cart:anon:<cartId>` con `HSET`/`HINCRBY`; TTL de 30 días en anónimos; cookie httpOnly `ladera_cart`; fusión con `POST /api/cart/merge` tras login (suma con `HINCRBY` y borra el anónimo). Redis con `--appendonly yes` y volumen.
- **Por qué**: operaciones atómicas por campo, TTL nativo y lectura rápida. El carrito guarda solo `productId -> cantidad`; el catálogo hidrata precios y stock actuales.
- **Alternativas**: Postgres JSONB (transaccional pero más pesado y sin TTL nativo); cookies firmadas (no sirve cross-device).

### 4. Descubrimiento de servicios por DNS de Compose
- **Decisión**: los servicios se llaman por nombre (`http://catalog:3002`). El gateway tiene una tabla de rutas por prefijo.
- **Por qué**: Compose ya provee DNS y balanceo round-robin; Consul sería un contenedor extra sin beneficio en este despliegue. En K8s el descubrimiento es nativo.
- **Alternativas**: Consul/Eureka (descartado, documentado); Traefik (el gateway en Hono ya cubre auth, rate limit y request-id, y es código propio para mostrar).

### 5. RabbitMQ con topic exchange, colas por consumidor y DLQ
- **Decisión**: exchange durable `ladera.events` (topic); colas `payment.order-created`, `order.payment-events`, `notifications.events`, cada una con `x-dead-letter-exchange` hacia `ladera.dlx` / `ladera.dlq`. Publicación con confirmación; consumo manual ack; reintento con backoff y `nack` a DLQ tras 3 intentos.
- **Por qué**: RabbitMQ es reconocible, tiene UI de administración para capturas y separa claramente productores y consumidores.
- **Alternativas**: Redis Streams (menos piezas, pero menos estándar en ofertas); Kafka (sobredimensionado para el demo).

### 6. Checkout como saga dirigida por eventos
- **Decisión**:
  1. El navegador tokeniza la tarjeta en Payment (`POST /api/payments/methods`).
  2. `POST /api/orders` lee el carrito (Cart interno), valida y reserva stock (Catalog interno), guarda pedido + líneas + outbox `order.created` en una transacción.
  3. El publicador outbox envía `order.created` al exchange.
  4. Payment consume, cobra con idempotencia por `orderId`, guarda pago + outbox `payment.succeeded|failed`.
  5. Order consume el resultado: `paid` (y vacía el carrito) o `payment_failed` (y libera la reserva en Catalog). Notification consume los mismos eventos y envía correos.
  6. La UI de `/pedido/<id>` hace polling mientras el estado sea `pending_payment`.
- **Por qué**: evita meter datos de tarjeta en eventos, muestra consistencia eventual real y permite compensación de stock. La reserva atómica en Catalog evita sobreventa.
- **Alternativas**: cobro síncrono dentro de `POST /api/orders` (más simple, pero pierde la historia de saga y acopla la latencia del PSP al pedido); pago contra entrega (no aplica).

### 7. Proveedor de pagos conmutables
- **Decisión**: interfaz `PaymentProvider` con `MockProvider` (por defecto) y `StripeProvider` (cuando existe `STRIPE_SECRET_KEY`). La tokenización valida Luhn, detecta marca y resultado esperado (`4242…` aprueba; `4000 0000 0000 0002` y `4000 0000 0000 9995` rechazan) y persiste solo `last4`, marca, resultado y token opaco. Stripe usa PaymentIntents en modo test con `pm_card_visa` / `pm_card_visa_chargeDeclined`.
- **Por qué**: la demo funciona sin cuenta de Stripe y el caso de estudio muestra integración real opcional.
- **Alternativas**: Stripe Checkout con webhook (requiere URL pública y redirect); guardar datos de tarjeta (prohibido).

### 8. Sesión JWT en cookie httpOnly
- **Decisión**: User firma JWT HS256 (7 días) y lo pone en cookie `ladera_session` (HttpOnly, SameSite=Lax). El gateway verifica el token (cookie o `Authorization`), elimina cabeceras `x-user-*` entrantes e inyecta `x-user-id`, `x-user-role`, `x-user-email`. Contraseñas con `scrypt` y salt (`node:crypto`). El storefront reenvía cookies a través de su proxy `/api/*`.
- **Por qué**: sin dependencias nativas, sin sesiones en servidor, compatible con SSR y con llamadas directas al gateway.
- **Alternativas**: sesiones en Redis (más revocables, pero otro almacén); OAuth social (fuera de alcance).

### 9. Storefront Astro SSR + islas Preact
- **Decisión**: Astro 7 con `@astrojs/node` (standalone), `output: 'server'`. Páginas SSR para home, catálogo, producto, pedido y admin; islas Preact para carrito, checkout, login/registro, filtros y tablas del backoffice. Proxy `/api/[...path]` hacia el gateway. Imágenes de Unsplash descargadas a `public/images` (1200 px, JPEG optimizado) con `docs/CREDITS.md`. Fuentes `@fontsource-variable/fraunces` y `@fontsource-variable/dm-sans`.
- **Por qué**: mismo stack que el portafolio, SEO y primera carga útiles, sin CORS ni exponer el gateway en el navegador.
- **Alternativas**: SPA con Vite (peor SEO y más JS); Next.js (fuera del stack de Ricardo).

### 10. Observabilidad con OpenTelemetry + stack Grafana
- **Decisión**: `pino` con `service`, `requestId` y `traceId`; `prom-client` con `/metrics` en cada servicio; `@opentelemetry/sdk-node` + auto-instrumentaciones exportando OTLP HTTP a Tempo (`http://tempo:4318`) solo si `OTEL_EXPORTER_OTLP_ENDPOINT` está definido. Perfil `observability`: Prometheus, Grafana (datasources y dashboard provisionados), Loki + Alloy (logs de contenedores), Tempo.
- **Por qué**: métricas, logs y trazas correlacionadas en un solo Grafana; el perfil apagado mantiene la demo ligera.
- **Alternativas**: ELK (pesado para un VPS); solo logs (pierde la historia de trazas distribuidas).

### 11. Docker y CI
- **Decisión**: un `docker/Dockerfile` multi-stage con `ARG SERVICE` que compila el workspace indicado y reutiliza caché de dependencias; `docker-compose.yml` con healthchecks, `depends_on: condition: service_healthy`, redes internas y volúmenes. GitHub Actions: job de calidad (install, typecheck, test, build, `docker compose config`) y job de imágenes (matriz por servicio, push a GHCR en `main`).
- **Por qué**: una sola definición de build evita divergencia entre servicios; el CI refleja lo que se prueba localmente.
- **Alternativas**: un Dockerfile por servicio (duplicación); Nix/Bazel (sobredimensionado).

### 12. Pruebas
- **Decisión**: Vitest para lógica pura (máquina de estados, cálculo de envío, Luhn/tokenización, eventos, carrito) y para handlers con dobles; `scripts/smoke.mjs` end-to-end contra Compose (registro → catálogo → carrito → merge → checkout → pago → pedido pagado → admin envía → Mailpit); `load/*.js` con k6 para catálogo y checkout.
- **Por qué**: las pruebas unitarias dan confianza rápida; el smoke test prueba la integración real (broker, Redis, Postgres) que los mocks no cubren.

## Risks / Trade-offs

- **Una sola instancia de Postgres** → bases y usuarios separados por servicio, sin joins cruzados; el README documenta cómo separar instancias. Aceptado por consumo de RAM en la demo.
- **Consistencia eventual en checkout** → estados explícitos (`pending_payment`, `paid`, `payment_failed`), polling con timeout en la UI, idempotencia por `orderId`/`eventId` y compensación de stock. El smoke test verifica el flujo completo.
- **Duplicados de eventos (at-least-once)** → tablas `processed_events`/restricciones únicas en Order, Payment y Notification; consumidores idempotentes.
- **Broker caído** → outbox en Order y Payment con reintentos; los pedidos no se pierden y los eventos se publican al recuperarse.
- **Rate limit en memoria del gateway** → suficiente para una instancia; documentado que en producción iría a Redis o al borde.
- **Imágenes de Unsplash** → se descargan al repo (la demo no depende de la red), se excluyen fotos con marcas visibles y se guardan créditos; licencia Unsplash permite uso comercial.
- **Volumen SMB** → `.dockerignore` excluye `node_modules`, `dist`, `.git`; sin bind mounts de código en Compose; las pruebas se ejecutan sobre el repo pero las builds ocurren dentro de Docker.
- **Stripe test no verificable sin clave** → el proveedor `mock` es el camino por defecto y está cubierto por pruebas; Stripe se prueba cuando hay clave y se documenta.
- **Tamaño del stack** → 10 contenedores base; perfil de observabilidad apagado por defecto; imágenes `alpine` y builds multi-stage.

## Migration Plan

Proyecto nuevo: no hay datos ni sistemas previos. Orden de despliegue: estructura del monorepo y `shared` → servicios con migraciones y semilla → gateway → storefront → Compose → pruebas → observabilidad → CI y documentación. Rollback: `docker compose down -v` elimina contenedores y volúmenes; al ser greenfield no hay migración de datos.

## Open Questions

Ninguna que bloquee la implementación. El despliegue a un VPS y el dominio público de la demo se resuelven después con la guía del README.
