# Spec Delta: platform

## Purpose

Hace operable la plataforma: un solo comando levanta todo con Docker Compose, el gateway protege la entrada, la mensajería es confiable, la observabilidad es opcional y el CI verifica cada cambio.

## ADDED Requirements

### Requirement: Arranque con un comando
El sistema SHALL levantarse con `docker compose up --build` incluyendo Postgres, Redis, RabbitMQ, Mailpit, los seis servicios, el gateway y el storefront. Los servicios MUST esperar a sus dependencias saludables, exponer healthchecks y sembrar datos demo de forma idempotente sin requerir claves externas.

#### Scenario: Stack completo desde cero
- **WHEN** una persona ejecuta `docker compose up --build` en un checkout limpio
- **THEN** todos los contenedores base quedan saludables y la tienda responde en el puerto 4321

#### Scenario: Reinicio sin perder datos
- **WHEN** se detiene y vuelve a levantar el stack con los volúmenes existentes
- **THEN** los pedidos y usuarios previos siguen existiendo y la semilla no se duplica

### Requirement: Persistencia de estado
El sistema SHALL usar volúmenes persistentes para Postgres, Redis con AOF habilitado y RabbitMQ, de modo que los datos sobrevivan a reinicios de contenedores.

#### Scenario: Reinicio de Redis
- **WHEN** el contenedor de Redis se reinicia
- **THEN** los carritos guardados antes del reinicio siguen disponibles

### Requirement: API Gateway
El sistema SHALL exponer un único punto de entrada `/api` que enrute por prefijo a cada servicio, valide el JWT, propague identidad mediante `x-user-id`, `x-user-role` y `x-user-email` descartando cabeceras del cliente, agregue `x-request-id`, aplique rate limit, imponga timeouts y devuelva errores JSON uniformes. El gateway MUST exponer `/health`.

#### Scenario: Ruteo a catálogo
- **WHEN** un cliente solicita `/api/products`
- **THEN** el gateway reenvía la petición al servicio de catálogo y devuelve su respuesta

#### Scenario: Rate limit en autenticación
- **WHEN** una IP supera el límite de intentos de autenticación por minuto
- **THEN** el gateway responde 429 con un error JSON

#### Scenario: Servicio caído
- **WHEN** un servicio destino no responde dentro del timeout
- **THEN** el gateway responde 503 con un error JSON uniforme y el request id

### Requirement: Descubrimiento de servicios
El sistema SHALL resolver los servicios por el DNS interno de Docker Compose. La documentación MUST explicar por qué se descarta Consul en este despliegue y cómo se migraría a un descubrimiento dinámico.

#### Scenario: Resolución por nombre de servicio
- **WHEN** el gateway necesita llamar al servicio de catálogo
- **THEN** resuelve el nombre `catalog` por la red de Compose sin configuración adicional

### Requirement: Mensajería confiable
El sistema SHALL usar un exchange de tipo topic con colas durables por consumidor y una cola de mensajes muertos. Order y Payment MUST publicar mediante outbox; los consumidores MUST ser idempotentes y MUST enviar a la cola de muertos un mensaje que falle repetidamente.

#### Scenario: Consumidor falla repetidamente
- **WHEN** un mensaje agota sus reintentos en un consumidor
- **THEN** el mensaje queda en la cola de mensajes muertos y no bloquea la cola principal

#### Scenario: Publicación desde outbox
- **WHEN** el publicador outbox publica un evento con éxito
- **THEN** la fila de outbox queda marcada como publicada y no se reenvía

### Requirement: Observabilidad opcional
El sistema SHALL emitir logs JSON con servicio y request id, exponer métricas Prometheus en `/metrics` de cada servicio y exportar trazas OpenTelemetry cuando `OTEL_EXPORTER_OTLP_ENDPOINT` esté definido. El perfil `observability` de Compose MUST levantar Prometheus, Grafana con datasources y dashboard provisionados, Loki con Alloy y Tempo.

#### Scenario: Perfil de observabilidad apagado
- **WHEN** se ejecuta `docker compose up` sin perfiles
- **THEN** los servicios base arrancan sin necesitar Prometheus, Grafana, Loki ni Tempo

#### Scenario: Métricas disponibles
- **WHEN** se consulta `/metrics` de un servicio en ejecución
- **THEN** la respuesta incluye métricas HTTP y de proceso en formato Prometheus

#### Scenario: Traza de un checkout
- **WHEN** el perfil de observabilidad está activo y se completa un checkout
- **THEN** la traza aparece en Tempo y es consultable desde Grafana

### Requirement: Integración continua
El sistema SHALL incluir un workflow de GitHub Actions que en cada push y pull request instale dependencias, verifique tipos, ejecute pruebas unitarias, compile los paquetes y valide `docker compose config`. En la rama `main` MUST construir y publicar las imágenes de cada servicio en GHCR.

#### Scenario: Pull request
- **WHEN** se abre un pull request
- **THEN** el workflow corre tipos, pruebas, build y validación de Compose, y falla si algo no pasa

#### Scenario: Push a main
- **WHEN** se hace merge a `main`
- **THEN** además se construyen y publican las imágenes con el tag del commit

### Requirement: Pruebas y smoke test
El sistema SHALL incluir pruebas unitarias de la lógica de negocio (eventos, máquina de estados, carrito, pagos) y un script de smoke test que recorra registro, catálogo, carrito, checkout, pago, pedido pagado, envío por administración y correo en Mailpit contra el stack levantado.

#### Scenario: Smoke test completo
- **WHEN** se ejecuta el smoke test contra el stack de Compose
- **THEN** todas las etapas pasan y el script termina con código 0

### Requirement: Documentación y evidencia de carga
El sistema SHALL incluir un README con arquitectura, comandos, usuarios demo, tarjetas de prueba, decisiones y tradeoffs, créditos de imágenes y un script k6 para medir catálogo y checkout, con evidencia de escalado horizontal de al menos un servicio.

#### Scenario: Persona nueva levanta el proyecto
- **WHEN** una persona sigue el README desde cero
- **THEN** puede levantar el stack, iniciar sesión con el usuario demo y completar una compra de prueba
