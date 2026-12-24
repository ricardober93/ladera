# Pruebas de carga y escalado

Mediciones tomadas el **24 de diciembre de 2026** contra el stack de `docker-compose.yml` en un equipo local (Docker Desktop, VM Linux `aarch64`, 8 GB de RAM, Apple Silicon), con **1 réplica por servicio** salvo donde se indica, sin el perfil de observabilidad activo.

Los scripts viven en `load/` y usan [k6](https://k6.io). Se ejecutaron con la imagen oficial `grafana/k6` para no instalar nada en el host:

```bash
# Catálogo a través del gateway (lectura)
docker run --rm -i -e BASE_URL=http://host.docker.internal:8080 grafana/k6 run - < load/catalog.js

# Checkout completo a través del gateway
docker run --rm -i -e BASE_URL=http://host.docker.internal:8080 grafana/k6 run - < load/checkout.js

# Escalado horizontal del catálogo (directo al servicio, dentro de la red de Compose)
docker run --rm -i --network ladera_default -e BASE_URL=http://catalog:3002 grafana/k6 run - < load/catalog-scale.js
```

> **Rate limit del gateway**: en la demo normal el gateway limita 300 req/min por IP (20/min en auth, 60/min en pagos). Para las pruebas de carga se subieron los límites por variables de entorno, porque todas las peticiones de k6 salen de la misma IP:
>
> ```bash
> RATE_LIMIT_GENERAL_MAX=1000000 RATE_LIMIT_AUTH_MAX=100000 RATE_LIMIT_PAYMENT_MAX=100000 docker compose up -d gateway
> ```
>
> Al terminar, `docker compose up -d gateway` restaura los límites por defecto. La primera corrida de `catalog.js` sin subir límites sirvió como verificación del rate limit: 95,76 % de las peticiones recibieron 429 tras las primeras 300.

## 1. Catálogo a través del gateway (`load/catalog.js`)

Escenario: `ramping-vus` de 0 a 20 VUs en 10 s, 30 s sostenidos y bajada en 10 s. Cada iteración hace 4 peticiones (lista, búsqueda, detalle y categorías) con una pausa de 0,2–0,7 s.

| Métrica           | Resultado             |
| ----------------- | --------------------- |
| Peticiones HTTP   | 6.976 (139,46 req/s)  |
| Iteraciones       | 1.744                 |
| Checks            | 8.720 / 8.720 (100 %) |
| Fallos HTTP       | 0,00 %                |
| Latencia promedio | 2,62 ms               |
| Latencia p95      | 4,74 ms               |
| Latencia máxima   | 42,23 ms              |

**Lectura**: el gateway + catálogo + Postgres responden con latencia de pocos milisegundos a 139 req/s. El escenario es de lazo cerrado (20 VUs con pausas), así que la carga la marca el generador, no el servidor.

## 2. Checkout completo (`load/checkout.js`)

Escenario: 3 VUs × 8 iteraciones (24 checkouts). Cada iteración registra un usuario nuevo, agrega 1 × Casa Blend al carrito, tokeniza una tarjeta de prueba, crea el pedido y consulta el estado hasta que llega a `paid` (evento `payment.succeeded` procesado por Order).

| Métrica               | Resultado                                                                     |
| --------------------- | ----------------------------------------------------------------------------- |
| Checkouts completados | 24 / 24 (todos terminaron en `paid`)                                          |
| Peticiones HTTP       | 120 (24,01 req/s)                                                             |
| Checks                | 120 / 120 (100 %: registro, carrito, tokenización, pedido 201, pedido pagado) |
| Fallos HTTP           | 0,00 %                                                                        |
| Latencia promedio     | 24,49 ms                                                                      |
| Latencia p95          | 77,80 ms                                                                      |
| Latencia máxima       | 99,84 ms                                                                      |
| Duración total        | 5,0 s                                                                         |

**Lectura**: el flujo completo con saga por RabbitMQ + outbox + polling tarda ~200 ms por pedido de punta a punta en local. Los pedidos quedaron persistidos en el backoffice (24 en `paid`).

## 3. Escalado horizontal de `catalog` (`load/catalog-scale.js`)

Escenario: `constant-arrival-rate` de 1.500 iteraciones/s durante 12 s; cada iteración hace 2 peticiones (lista + detalle), es decir **~3.000 req/s**. Se ejecuta directo contra el servicio `catalog` dentro de la red de Compose, con 1 réplica y luego con 3 réplicas (`docker compose up -d --scale catalog=3 catalog`). Así se evita el gateway (instancia única con puerto publicado) y se mide el escalado del servicio en sí; Docker DNS reparte las conexiones entre las réplicas.

| Métrica                        | 1 réplica               | 3 réplicas              |
| ------------------------------ | ----------------------- | ----------------------- |
| Peticiones HTTP                | 36.002                  | 35.792                  |
| Throughput                     | 2.999,84 req/s          | 2.982,30 req/s          |
| Fallos HTTP                    | 0,00 %                  | 0,00 %                  |
| Checks                         | 36.002 / 36.002 (100 %) | 35.792 / 35.792 (100 %) |
| Latencia promedio              | 595,67 µs               | 1,80 ms                 |
| Latencia p95                   | 912,37 µs               | 2,70 ms                 |
| Latencia máxima                | 21,02 ms                | 237,67 ms               |
| Iteraciones descartadas por k6 | 0                       | 105 (8,75/s)            |

Peticiones atendidas por réplica tras la corrida de 3 réplicas (contador `http_requests_total` con estado 200 de `/metrics` en cada contenedor):

| Réplica            | Peticiones 200 acumuladas |
| ------------------ | ------------------------- |
| `ladera-catalog-1` | 94.428                    |
| `ladera-catalog-2` | 10.754                    |
| `ladera-catalog-3` | 11.365                    |

La diferencia de `catalog-1` incluye las corridas anteriores; en la última corrida las tres réplicas recibieron ~11–12 mil peticiones cada una, lo que confirma el reparto por DNS de Docker.

**Lectura honesta**:

- Una sola réplica de `catalog` **no se saturó** ni siquiera a 3.000 req/s (p95 < 1 ms, 0 % de errores): es un servicio de lectura simple con consultas indexadas a Postgres.
- Agregar réplicas **funciona** (el tráfico se reparte y los errores siguen en 0 %), pero no aumentó el throughput porque el cuello de botella estaba en el generador de carga (k6 descartó iteraciones) y en la instancia compartida de Postgres, no en `catalog`.
- El siguiente cuello de botella real de la plataforma es el **gateway de instancia única** (su puerto `8080` está publicado en el host, así que no se escala con `--scale` sin un balanceador delante) y el **rate limit en memoria** por instancia. Para producción: balanceador (Traefik, Nginx, Cloudflare) delante de varias réplicas del gateway, rate limit en Redis o en el borde, y bases de datos separadas por servicio.

## Cómo reproducir el escalado

```bash
# 1 réplica
docker compose up -d --scale catalog=1 catalog
docker run --rm -i --network ladera_default -e BASE_URL=http://catalog:3002 -e RATE=1500 -e DURATION=12s grafana/k6 run - < load/catalog-scale.js

# 3 réplicas
docker compose up -d --scale catalog=3 catalog
docker run --rm -i --network ladera_default -e BASE_URL=http://catalog:3002 -e RATE=1500 -e DURATION=12s grafana/k6 run - < load/catalog-scale.js

# Volver a la normalidad
docker compose up -d --scale catalog=1 catalog
```

`load/catalog-scale.js` acepta `RATE` (iteraciones/s, por defecto 400) y `DURATION` (por defecto `15s`).
