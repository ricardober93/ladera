# Tasks: LADERA — tienda de café con microservicios

## 1. Base del monorepo y paquete compartido

- [x] 1.1 Crear la estructura del monorepo npm workspaces (`apps/`, `services/`, `packages/shared`, `infra/`, `scripts/`, `load/`, `docs/`), `package.json` raíz con scripts de typecheck/test/build, `tsconfig.base.json`, `.gitignore`, `.dockerignore` y `.env.example`; verificar con `npm install` y `npm run typecheck`.
- [x] 1.2 Implementar `packages/shared`: tipos de dominio, esquemas Zod de eventos (`order.created`, `payment.succeeded`, `payment.failed`, `order.status_changed`), utilidades de dinero en centavos/COP, máquina de estados de pedidos, validación Luhn/marca de tarjeta, logger pino, métricas prom-client, helpers de broker/outbox, auth JWT y errores HTTP; verificar con `npm test -w @ladera/shared` cubriendo estados, dinero y Luhn.

## 2. Servicios de dominio

- [x] 2.1 Implementar `services/user`: migración idempotente, registro, login, logout, perfil, JWT en cookie httpOnly, hash scrypt y semilla de `admin@ladera.coffee` y `cliente@ladera.coffee`; verificar con pruebas Vitest (registro, duplicado, login, perfil, rol) y `npm run build -w @ladera/user`.
- [x] 2.2 Implementar `services/catalog`: migración, semilla idempotente de 3 categorías y 16 productos LADERA con imágenes y stock (uno agotado), listado con filtros y búsqueda, detalle por slug, categorías, consulta por lotes, reservas atómicas y liberación idempotente, y `PATCH /api/admin/products/:id`; verificar con pruebas Vitest (filtros, agotado, reserva, stock insuficiente, doble liberación, admin) y `npm run build -w @ladera/catalog`.
- [x] 2.3 Implementar `services/cart` sobre Redis: hash por usuario y anónimo, cookie `ladera_cart`, TTL 30 días, agregar/actualizar/eliminar/vaciar, fusión idempotente al login, hidratación con precios y stock actuales de Catalog, y endpoints internos de lectura y vaciado; verificar con pruebas Vitest (fusión, stock excedido, cantidad cero, hidratación) y `npm run build -w @ladera/cart`.
- [x] 2.4 Implementar `services/order`: creación de pedido con snapshot, envío gratis desde $120.000 COP, idempotencia, reserva de stock, outbox `order.created`, consumo idempotente de `payment.succeeded`/`payment.failed` con vaciado de carrito y compensación de stock, máquina de estados, historial, eventos `order.status_changed`, consultas de cliente y endpoints admin; verificar con pruebas Vitest (creación, carrito vacío, idempotencia, transiciones, compensación) y `npm run build -w @ladera/order`.
- [x] 2.5 Implementar `services/payment`: tokenización Luhn sin almacenar PAN, proveedor `mock` y `stripe` test opcional, consumo idempotente de `order.created`, cobro con clave de idempotencia, registro de pagos, outbox `payment.succeeded`/`payment.failed` y consulta de pago por pedido; verificar con pruebas Vitest (tarjeta aprobada, rechazada, Luhn inválido, evento duplicado) y `npm run build -w @ladera/payment`.
- [x] 2.6 Implementar `services/notification`: consumo de `payment.succeeded`, `payment.failed` y `order.status_changed` (solo `shipped`, `delivered`, `cancelled`), plantillas HTML y texto en español, envío SMTP con Nodemailer/Mailpit, registro `notifications` con unicidad por evento y tipo, y reintento/DLQ; verificar con pruebas Vitest (idempotencia, plantillas, evento sin correo) y `npm run build -w @ladera/notification`.

## 3. API Gateway

- [x] 3.1 Implementar `apps/gateway`: tabla de rutas por prefijo a los seis servicios, validación de JWT desde cookie o Bearer, eliminación de cabeceras `x-user-*` entrantes e inyección de identidad, `x-request-id`, rate limit por IP (más estricto en auth), timeouts con 503 uniforme, proxy de respuestas y `/health`; verificar con pruebas Vitest (ruteo, cabecera falsificada, 429, 503, 401/403 admin) y `npm run build -w @ladera/gateway`.

## 4. Storefront y backoffice

- [x] 4.1 Descargar y optimizar las imágenes reales de Unsplash a `apps/storefront/public/images`, documentar fotógrafos y licencias en `docs/CREDITS.md`, y crear tokens de diseño LADERA (paleta, Fraunces + DM Sans, layout, header/footer); verificar que todas las imágenes referenciadas por la semilla existen y que `docs/CREDITS.md` lista cada una.
- [x] 4.2 Crear `apps/storefront` con Astro SSR (`@astrojs/node`), proxy `/api/[...path]` al gateway y páginas Home, `/tienda` con filtros y búsqueda, y `/producto/[slug]` con selección de molienda y agregar al carrito; verificar con `npm run build -w @ladera/storefront` y prueba unitaria de los helpers de formato/stock.
- [x] 4.3 Implementar las islas Preact de carrito (`/carrito` y contador del header), checkout (`/checkout` con redirección a cuenta, tarjetas de prueba, creación de pedido y pago), cuenta (`/cuenta` con login, registro, logout e historial y fusión de carrito) y pedido (`/pedido/[id]` con polling mientras esté `pending_payment`); verificar con pruebas Vitest de la lógica de checkout y `npm run build -w @ladera/storefront`.
- [x] 4.4 Implementar el backoffice `/admin` con pestañas de Pedidos (filtro por estado y cambio de estado con transiciones válidas) e Inventario (edición de stock/precio y activar/desactivar), protegido por rol admin; verificar con `npm run build -w @ladera/storefront` y prueba unitaria de las transiciones disponibles.

## 5. Docker Compose y operación

- [x] 5.1 Crear `docker/Dockerfile` multi-stage con `ARG SERVICE`, `docker-compose.yml` con Postgres (init de bases por servicio), Redis con AOF, RabbitMQ, Mailpit, los seis servicios, gateway y storefront, healthchecks, `depends_on` saludable y volúmenes; verificar con `docker compose config` y `docker compose up --build -d` hasta que todos los contenedores base estén `healthy`.
- [x] 5.2 Implementar la instrumentación OpenTelemetry en `packages/shared` y el perfil `observability` (Prometheus, Grafana con datasources y dashboard provisionados, Loki + Alloy, Tempo); verificar que `docker compose --profile observability up -d` levanta el perfil, que `/metrics` responde y que Grafana muestra el dashboard y una traza de checkout en Tempo.
- [x] 5.3 Crear `scripts/smoke.mjs` que recorra registro, catálogo, carrito anónimo, fusión al login, checkout con tarjeta aprobada, espera de pedido `paid`, envío por admin y correo en Mailpit, más el caso de tarjeta rechazada con devolución de stock; verificar ejecutándolo contra el stack y obteniendo código 0.
- [x] 5.4 Crear `.github/workflows/ci.yml` con jobs de calidad (install, typecheck, test, build, `docker compose config`) y de imágenes (matriz por servicio, build y push a GHCR en `main`); verificar la sintaxis YAML y ejecutar localmente los mismos comandos del job de calidad.
- [x] 5.5 Crear scripts k6 en `load/` para catálogo y checkout, ejecutar una corrida de humo y una prueba de escalado horizontal de `catalog` o `cart` con `--scale`, y registrar los resultados en `docs/LOAD_TEST.md`; verificar que los scripts existen y que el documento incluye comandos y cifras obtenidas.
- [x] 5.6 Escribir `README.md` (arquitectura con diagrama, inicio rápido, usuarios demo, tarjetas de prueba, decisiones y tradeoffs, evolución a Kubernetes, estructura del repo) y `docs/` de apoyo; verificar siguiendo el inicio rápido desde un stack limpio (`docker compose down -v` y `up --build`).

## 6. Verificación de integración

- [x] 6.1 Ejecutar la verificación completa: `npm run typecheck`, `npm test`, `npm run build`, `openspec validate ladera-storefront --strict` (o el comando válido) y el smoke test contra el stack; corregir cualquier fallo.
- [x] 6.2 Revisar visualmente la tienda (home, catálogo, producto, carrito, checkout, pedido, cuenta y admin) en desktop y móvil, guardar capturas en `docs/screenshots/` y corregir problemas de layout o accesibilidad detectados.
