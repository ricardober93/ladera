# LADERA — tienda de café de especialidad con microservicios

[![CI](https://github.com/ricardober93/ladera/actions/workflows/ci.yml/badge.svg)](https://github.com/ricardober93/ladera/actions/workflows/ci.yml)

LADERA es una tienda ficticia de **café de especialidad y especialidades de la casa** construida como pieza de portafolio para demostrar experiencia real en sistemas distribuidos, fullstack y producto. Se levanta completa con un solo comando:

```bash
docker compose up --build -d
```

- **Demo pública:** <https://ladera.ricardober.world> (NAS + Cloudflare Tunnel; ver [Despliegue](#despliegue))
- Tienda local: <http://localhost:4321>
- API Gateway: <http://localhost:8080> (`/health`, `/metrics`)
- Mailpit (correos capturados): <http://localhost:8025>
- RabbitMQ (gestión): <http://localhost:15672> (`ladera` / `ladera`)
- Grafana (perfil `observability`): <http://localhost:3000> (`admin` / `ladera`)

La demo pública usa el proveedor de pagos mock con tarjetas de prueba y datos ficticios: no hay cobros reales. Usuarios de demo: `admin@ladera.coffee` / `admin1234` y `cliente@ladera.coffee` / `cliente1234`.

## Capturas

| Home                                         | Catálogo                                        |
| -------------------------------------------- | ----------------------------------------------- |
| ![Home de LADERA](docs/screenshots/home.png) | ![Catálogo LADERA](docs/screenshots/tienda.png) |

| Detalle de producto                                   | Carrito                                  |
| ----------------------------------------------------- | ---------------------------------------- |
| ![Detalle de producto](docs/screenshots/producto.png) | ![Carrito](docs/screenshots/carrito.png) |

| Checkout                                   | Pedido con seguimiento                 |
| ------------------------------------------ | -------------------------------------- |
| ![Checkout](docs/screenshots/checkout.png) | ![Pedido](docs/screenshots/pedido.png) |

| Backoffice                                | Home móvil                                      |
| ----------------------------------------- | ----------------------------------------------- |
| ![Backoffice](docs/screenshots/admin.png) | ![Home móvil](docs/screenshots/home-mobile.png) |

Más capturas en [`docs/screenshots/`](docs/screenshots) (incluye tienda y producto en móvil).

## Diagramas

![Arquitectura de LADERA](docs/diagrams/arquitectura.png)

- [Arquitectura del sistema](docs/diagrams/arquitectura.png)
- [Checkout: la saga paso a paso](docs/diagrams/checkout-saga.png)
- [RabbitMQ: eventos, reintentos y DLQ](docs/diagrams/rabbitmq.png)

---

## Arquitectura

```
   Navegador
       |
       v
 +-------------------------------+        +-----------------------------+
 | Storefront (Astro + Preact)   | :4321  | API Gateway (Hono)          | :8080
 | SSR + islas + proxy /api/*    | -----> | JWT, rate limit, request-id |
 +-------------------------------+        | ruteo por prefijo, timeouts |
                                          +----+------+------+------+---+
                                               |      |      |      |
                    +--------------------------+      |      |      +-------------------------+
                    |                                 |      |                                |
                    v                                 v      v                                v
              +-----------+                    +-----------+ +-----------+             +-----------+
              | user      |                    | catalog   | | cart      |             | order     |
              | Postgres  |                    | Postgres  | | Redis KVS |             | Postgres  |
              +-----------+                    +-----------+ +-----------+             +-----+-----+
                                                                                              |
                                                                       outbox order.created   |
                                                                                              v
                                                                                    +-------------------+
                                                                                    | RabbitMQ          |
                                                                                    | ladera.events     |
                                                                                    | (topic) + DLQ     |
                                                                                    +----+---------+----+
                                                                                         |         |
                                                     payment.succeeded / failed          |         | payment.* + order.status_changed
                                                                                         v         v
                                                                                  +-----------+ +----------------+
                                                                                  | payment   | | notification   | --> Mailpit / SMTP
                                                                                  | Postgres  | | Postgres       |
                                                                                  +-----+-----+ +----------------+
                                                                                        |
                                                                        outbox payment.succeeded / failed
                                                                                        v
                                                                                    RabbitMQ --> order / notification
```

| Servicio       | Responsabilidad                                                                         | Puerto       | Almacén                      |
| -------------- | --------------------------------------------------------------------------------------- | ------------ | ---------------------------- |
| `storefront`   | Tienda SSR (Astro 7 + Preact 11), proxy `/api/*` al gateway, backoffice `/admin`        | 4321         | —                            |
| `gateway`      | Punto de entrada `/api`, valida JWT, inyecta identidad, rate limit, timeouts, `/health` | 8080         | —                            |
| `user`         | Registro, login, perfil, roles y JWT en cookie httpOnly                                 | 3001         | `user_db` (Postgres)         |
| `catalog`      | 16 productos, 3 categorías, filtros, búsqueda, reservas atómicas de stock               | 3002         | `catalog_db` (Postgres)      |
| `cart`         | Carrito en Redis como hash, anónimo y por usuario, fusión al login, TTL                 | 3003         | Redis (AOF + volumen)        |
| `order`        | Pedidos con snapshot, envío, saga de checkout, historial, outbox, compensación          | 3004         | `order_db` (Postgres)        |
| `payment`      | Tokenización (Luhn), cobro mock o Stripe test, idempotencia, outbox                     | 3005         | `payment_db` (Postgres)      |
| `notification` | Correos transaccionales en español por eventos, idempotencia, reintentos                | 3006         | `notification_db` (Postgres) |
| `postgres`     | Una instancia con una base lógica por servicio                                          | —            | volumen `pgdata`             |
| `rabbitmq`     | Exchange topic `ladera.events`, colas durables, reintentos con backoff y DLQ            | 5672 / 15672 | volumen `rabbitmqdata`       |
| `mailpit`      | Servidor SMTP de captura para la demo                                                   | 8025         | —                            |

---

## Inicio rápido

Requisitos: Docker Desktop (o Docker Engine + Compose v2). No hace falta Node para levantar el stack; sí para correr pruebas locales (Node >= 22.12).

```bash
git clone git@github.com:ricardober93/ladera.git
cd ladera
docker compose up --build -d
docker compose ps          # espera a que todos los servicios estén healthy
node scripts/smoke.mjs     # recorrido end-to-end (registro, carrito, pago, correo, admin)
```

La primera construcción compila el monorepo dentro de Docker y tarda unos minutos. Para reiniciar de cero:

```bash
docker compose down -v
```

### Usuarios demo

| Rol           | Email                   | Contraseña    |
| ------------- | ----------------------- | ------------- |
| Administrador | `admin@ladera.coffee`   | `admin1234`   |
| Cliente       | `cliente@ladera.coffee` | `cliente1234` |

### Tarjetas de prueba

| Tarjeta               | Resultado               |
| --------------------- | ----------------------- |
| `4242 4242 4242 4242` | Pago aprobado           |
| `4000 0000 0000 0002` | Pago rechazado          |
| `4000 0000 0000 9995` | Pago rechazado (fondos) |

No se almacena el número completo ni el CVC: solo marca, últimos 4 dígitos y un token opaco. Sin `STRIPE_SECRET_KEY` el proveedor es `mock`; con una clave de prueba de Stripe se usa `PaymentIntents` en modo test (ver [Pagos](#pagos)).

### Recorrido de demo (5 minutos)

1. Entra a <http://localhost:4321>, agrega un café y una especialidad al carrito sin iniciar sesión.
2. Ve a **Cuenta**, inicia sesión con `cliente@ladera.coffee` / `cliente1234`: el carrito anónimo se fusiona con el de la cuenta.
3. Paga en **Checkout** con `4242 4242 4242 4242`. La página del pedido pasa de "Procesando pago" a **Pagado** en segundos.
4. Abre <http://localhost:8025> y mira el correo "Pago confirmado".
5. Cierra sesión e inicia con `admin@ladera.coffee` / `admin1234`, entra a **Admin**, cambia el pedido a _En preparación_ y luego _En camino_. Llega un segundo correo.
6. Prueba un pago rechazado con `4000 0000 0000 0002`: el pedido queda en _Pago rechazado_, el stock vuelve a la bodega y el carrito conserva los productos para reintentar.

---

## Flujo de checkout (saga por eventos)

```
Navegador        Order            Catalog          RabbitMQ         Payment        Notification
   |               |                |                 |                |               |
   |-- POST /api/payments/methods --> (tokeniza tarjeta, sin guardar PAN)              |
   |-- POST /api/orders -----------> |                 |                |               |
   |               |-- reserva stock->|                 |                |               |
   |               |-- tx: pedido + items + snapshot + outbox order.created              |
   |               |---- publica order.created ------->|                |               |
   |               |                |                 |-- order.created->|               |
   |               |                |                 |                |-- cobra ----->|
   |               |                |                 |                |-- tx: pago + outbox payment.succeeded
   |               |                |                 |<-- payment.succeeded -----------|
   |               |<--------------- payment.succeeded-|                |               |
   |               |-- vacía carrito (Cart)            |                |               |
   |               |-- paid + historial                 |                |               |
   |               |                |                 |-- payment.succeeded ------------>|--> correo
   |-- GET /api/orders/:id (polling hasta que cambia de pending_payment)                |
```

- **Pago rechazado**: Payment publica `payment.failed`; Order pasa a `payment_failed` y llama a Catalog para **liberar la reserva** (compensación idempotente). Notification envía "No pudimos procesar tu pago".
- **Outbox**: Order y Payment escriben el evento en la misma transacción que el cambio de estado; un publicador con `FOR UPDATE SKIP LOCKED` publica con confirmación de RabbitMQ y marca `published_at`. Si el broker cae, el evento no se pierde.
- **Consumidores idempotentes**: tablas `processed_events` y restricciones únicas (`payments.order_id`, `notifications(event_id, type)`). Entrega _at-least-once_.
- **Reintentos**: cada cola tiene una cola `.retry` con TTL de 3 s y, tras 3 intentos, el mensaje va a `ladera.dlq`.

---

## Carrito en Redis (KVS)

- Claves: `cart:user:<userId>` y `cart:anon:<cartId>`, hashes `productId -> cantidad` (`HSET` / `HINCRBY`).
- Carrito anónimo: cookie httpOnly `ladera_cart`, TTL de 30 días renovado en cada escritura.
- Al iniciar sesión, el storefront llama a `POST /api/cart/merge`: suma cantidades en el carrito del usuario, borra el anónimo y limpia la cookie. Es idempotente.
- El carrito guarda **solo cantidades**: en cada lectura consulta precios y stock actuales a Catalog. No es la fuente de verdad del pedido; al crear el pedido, Order guarda un snapshot.
- **Mismo carrito en otro PC**: funciona porque el carrito `cart:user:<userId>` vive en el backend desplegado y se identifica con la sesión, no por la cookie del navegador. Si corres el stack solo en tu máquina, un PC nuevo arranca con Redis vacío; ambos equipos deben apuntar al mismo backend.
- Persistencia: `redis-server --appendonly yes --appendfsync everysec` + volumen `redisdata`.

---

## Decisiones y tradeoffs

El detalle está en [`openspec/changes/ladera-storefront/design.md`](openspec/changes/ladera-storefront/design.md). Resumen:

| Decisión                                                 | Por qué                                                                                             | Alternativa descartada                                 |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Monorepo TypeScript, Hono, Node 22                       | Consistente con el portafolio, rápido de revisar, un Dockerfile compartido                          | Go, NestJS, polirepo                                   |
| Una instancia de Postgres con una base por servicio      | Aislamiento lógico sin gastar RAM en 4 instancias para la demo                                      | Un Postgres por servicio (documentado para producción) |
| Carrito en Redis                                         | Operaciones atómicas por campo, TTL nativo, lectura rápida                                          | JSONB en Postgres, cookie firmada                      |
| DNS de Docker Compose                                    | Compose ya provee descubrimiento y round-robin; Consul sería un contenedor extra sin beneficio aquí | Consul / Eureka                                        |
| RabbitMQ + outbox + DLQ                                  | Historia distribuida reconocible, UI de gestión, entrega confiable                                  | Redis Streams, Kafka, REST síncrono                    |
| Pago en dos pasos (tokenizar → evento)                   | Evita meter datos de tarjeta en eventos y permite compensar stock                                   | Cobro síncrono dentro de `POST /api/orders`            |
| Proveedor `mock` por defecto + Stripe test opcional      | `docker compose up` funciona sin claves; integración real opcional                                  | Stripe obligatorio                                     |
| JWT en cookie httpOnly, identidad por cabeceras internas | Sin sesiones en servidor; gateway elimina `x-user-*` del cliente                                    | Sesiones en Redis                                      |
| Astro SSR + islas Preact + proxy same-origin             | Mismo stack del portafolio, SEO, sin CORS                                                           | SPA con Vite, Next.js                                  |
| Observabilidad en perfil opcional                        | La demo base queda ligera; el perfil agrega métricas, logs y trazas                                 | ELK siempre encendido                                  |
| GitHub Actions + GHCR                                    | Gratis en repo público, sin servidor que mantener                                                   | Jenkins, GitLab CI                                     |

**Fuera de alcance**: Kubernetes, Consul, ELK, Jenkins, cupones, envíos reales, multi-moneda, reseñas, suscripciones recurrentes, autenticación social.

---

## Observabilidad

El perfil `observability` agrega Prometheus, Grafana (datasources y dashboard provisionados), Loki + Alloy (logs) y Tempo (trazas OTLP):

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://tempo:4318 docker compose --profile observability up -d
```

- Grafana: <http://localhost:3000> (`admin` / `ladera`) → carpeta **LADERA** → dashboard **LADERA — Plataforma** (peticiones/s, p95, errores 5xx, rutas lentas).
- Prometheus: <http://localhost:9090>; cada servicio expone `/metrics` con `http_requests_total` y `http_request_duration_seconds`.
- Tempo: datasource **Tempo** en Grafana → Explore → busca por `service.name` (`gateway`, `order`, `payment`, …) para ver una traza de checkout.
- Loki: datasource **Loki**; los servicios escriben logs JSON con `service`, `requestId` y `trace_id` en el volumen compartido `/var/log/ladera/*.log`, y Alloy los envía a Loki.
- Sin el perfil, los servicios arrancan igual: las trazas OTLP solo se inicializan si `OTEL_EXPORTER_OTLP_ENDPOINT` está definido.

---

## Pruebas y calidad

```bash
npm ci
npm run build -w @ladera/shared
npm run typecheck
npm test
npm run build
docker compose config -q
```

- **Unitarias (Vitest)**: `packages/shared` (dinero, estados, Luhn, eventos, JWT), `user` (registro, login, perfil), `catalog` (filtros, reservas, liberación, admin), `cart` (anónimo, fusión, stock, hidratación), `order` (snapshot, idempotencia, saga, compensación, transiciones), `payment` (tokenización, mock, Stripe, redelivery), `notification` (plantillas, idempotencia, reintentos), `gateway` (ruteo, cabeceras falsificadas, rate limit, 503) y `storefront` (helpers de UI).
- **Smoke end-to-end**: `node scripts/smoke.mjs` contra el stack real (storefront → gateway → servicios → Postgres/Redis/RabbitMQ → Mailpit).
- **Carga (k6)**: ver [`docs/LOAD_TEST.md`](docs/LOAD_TEST.md).

---

## Carga y escalado

```bash
# Catálogo (lectura)
k6 run load/catalog.js

# Checkout completo (registro -> pago confirmado)
k6 run load/checkout.js

# Escalar un servicio sin puertos fijos en el host
docker compose up -d --scale catalog=3
```

Resultados medidos y notas de escalado en [`docs/LOAD_TEST.md`](docs/LOAD_TEST.md). Resumen:

- **Catálogo vía gateway** (20 VUs, 50 s): 6.976 peticiones, 139,5 req/s, 0 % errores, p95 4,74 ms.
- **Checkout completo** (24 compras): 24/24 pedidos pagados, 0 % errores, p95 77,8 ms.
- **Escalado de `catalog`** (directo, ~3.000 req/s): 1 réplica no se saturó (p95 0,91 ms); con 3 réplicas el tráfico se repartió por DNS de Docker con 0 % errores. El gateway de instancia única y la instancia compartida de Postgres son los siguientes cuellos de botella documentados.

---

## CI/CD

`.github/workflows/ci.yml`:

1. **quality** (push y PR): `npm ci`, build de `@ladera/shared`, `npm run typecheck`, `npm test`, `npm run build` y `docker compose config -q`.
2. **images** (solo `main`): matriz por servicio que construye `docker/Dockerfile` con `SERVICE=<nombre>` y publica en GHCR:
   - `ghcr.io/ricardober93/ladera-<user|catalog|cart|order|payment|notification|gateway|storefront>:<sha|latest>`

---

## Despliegue

La demo pública corre en un NAS con Docker (2–4 GB de RAM libres) detrás de **Cloudflare Tunnel**, que es gratuito y no requiere abrir puertos en el router. El stack es el mismo `docker-compose.yml` más el override `docker-compose.prod.yml`, que usa las imágenes ya publicadas en GHCR (`ghcr.io/ricardober93/ladera-*:latest`), no publica el gateway ni las bases de datos y añade el contenedor `cloudflared`.

### 1. Crear el túnel con el CLI de Cloudflare

```bash
cloudflared tunnel login                                   # autoriza el dominio en el navegador
cloudflared tunnel create ladera-nas
cloudflared tunnel route dns ladera-nas ladera.ricardober.world
cloudflared tunnel token ladera-nas                        # token -> CLOUDFLARE_TUNNEL_TOKEN en .env
```

El contenedor `cloudflared` del override usa ese token, corre en `network_mode: host` y apunta a `http://127.0.0.1:4321` (donde el override publica el storefront), así que no hace falta configurar ingress en el dashboard. El modo host es necesario en NAS donde los contenedores en red bridge no tienen salida a internet. Si prefieres un túnel gestionado desde el dashboard, crea el public hostname apuntando a `http://localhost:4321` y usa igualmente su token.

### 2. Desplegar en el NAS

```bash
# En el NAS, con Docker y Docker Compose >= 2.24
git clone https://github.com/ricardober93/ladera.git /opt/ladera
cd /opt/ladera
cp .env.example .env
# Editar .env: POSTGRES_PASSWORD, RABBITMQ_PASSWORD, JWT_SECRET (openssl rand -hex 32),
# CLOUDFLARE_TUNNEL_TOKEN, APP_URL=https://ladera.ricardober.world y TRUST_PROXY=true
./scripts/deploy-prod.sh
```

El script descarga las imágenes de GHCR y levanta los 13 contenedores (incluido `cloudflared`). Solo `storefront` (4321) y `mailpit` (8025) quedan publicados en `127.0.0.1`; el tráfico público entra por el túnel a `http://127.0.0.1:4321`. En el NAS los contenedores en red bridge no tienen salida a internet, por eso `cloudflared` corre en `network_mode: host` igual que el otro túnel del servidor. Para vaciar el stock de la demo (o reponerlo): `docker exec ladera-postgres-1 psql -U ladera -d catalog_db -c "UPDATE products SET stock = 500 WHERE stock > 0;"`.

### Alternativa: VPS pequeño

Si no hay NAS disponible, el mismo override funciona en un VPS de 2–4 GB (Hetzner CX23, OVHcloud, Contabo) con Docker y el token del túnel en `.env`. La demo no necesita construir imágenes en el servidor.

Recomendaciones para producción real (fuera del alcance de la demo):

- Bases de datos gestionadas o instancias separadas por servicio (no compartir instancia).
- Stripe con Stripe Elements y webhooks firmados en lugar del cobro server-side de prueba.
- Secretos en un gestor (SSM, Vault, Doppler) y HTTPS obligatorio (`COOKIE_SECURE`).
- Rate limit distribuido en Redis o en el borde (Cloudflare WAF) y más de una réplica del gateway.
- Imágenes inmutables por tag de commit (las publica el job `images`) en lugar de `--build` en el VPS.

---

## Estructura del repositorio

```
.
├── apps/
│   ├── gateway/              # API Gateway (Hono)
│   └── storefront/           # Astro 7 SSR + islas Preact + imágenes Unsplash
├── services/
│   ├── user/                 # cuentas, JWT, perfil
│   ├── catalog/              # catálogo, stock, reservas
│   ├── cart/                 # carrito en Redis
│   ├── order/                # pedidos, saga, outbox
│   ├── payment/              # tokenización, proveedor mock/Stripe, outbox
│   └── notification/         # plantillas y correo SMTP
├── packages/shared/          # eventos Zod, dinero, estados, broker, outbox, auth, métricas, tracing
├── docker/Dockerfile         # imagen multi-stage compartida (ARG SERVICE)
├── docker-compose.yml        # stack completo + perfil observability
├── infra/                    # init de Postgres y configuración de Prometheus/Grafana/Loki/Tempo/Alloy
├── load/                     # scripts k6
├── scripts/smoke.mjs         # smoke test end-to-end
├── docs/                     # créditos de imágenes, resultados de carga, capturas
├── openspec/                 # propuesta, diseño, specs y tareas del cambio ladera-storefront
└── .github/workflows/ci.yml  # CI + publicación de imágenes a GHCR
```

---

## OpenSpec

El cambio que originó el proyecto vive en `openspec/changes/ladera-storefront/` (propuesta, diseño, 9 specs de capacidad y tareas). Para validarlo:

```bash
openspec validate ladera-storefront --strict
openspec status --change ladera-storefront
```

Cuando el cambio esté completo y revisado se puede archivar con `/opsx-archive`.

---

## Créditos

- Fotografías reales de Unsplash descargadas al repositorio; fuente y licencia por archivo en [`docs/CREDITS.md`](docs/CREDITS.md).
- Tipografías Fraunces y DM Sans vía Fontsource (SIL Open Font License).
- LADERA, sus fincas, productos y precios son ficticios; los pagos son de prueba y no generan cobros reales.
