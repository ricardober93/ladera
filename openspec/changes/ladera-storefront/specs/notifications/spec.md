# Spec Delta: notifications

## Purpose

Envía correos transaccionales en español ante los eventos del checkout y del pedido, sin bloquear el flujo de compra y sin duplicar mensajes cuando un evento se entrega más de una vez.

## ADDED Requirements

### Requirement: Consumo de eventos de pedido y pago
El sistema SHALL consumir `payment.succeeded`, `payment.failed` y `order.status_changed` desde colas propias del broker. Para `order.status_changed` MUST enviar correo solo cuando el estado nuevo sea `shipped`, `delivered` o `cancelled`.

#### Scenario: Pago confirmado
- **WHEN** llega `payment.succeeded`
- **THEN** el sistema envía un correo de pago confirmado al email del cliente

#### Scenario: Pedido enviado
- **WHEN** llega `order.status_changed` con estado nuevo `shipped`
- **THEN** el sistema envía un correo de pedido en camino

#### Scenario: Cambio sin correo
- **WHEN** llega `order.status_changed` con estado nuevo `processing`
- **THEN** el sistema no envía correo

### Requirement: Plantillas transaccionales en español
El sistema SHALL usar plantillas en español con asunto, saludo, número de pedido y detalle acorde al evento: pago confirmado, pago rechazado, pedido en camino, pedido entregado y pedido cancelado. Las plantillas MUST incluir versión texto plano y HTML.

#### Scenario: Contenido de pago confirmado
- **WHEN** se genera el correo de pago confirmado de un pedido
- **THEN** el asunto y el cuerpo mencionan el número de pedido y el monto pagado en español

#### Scenario: Contenido de pago rechazado
- **WHEN** se genera el correo de pago rechazado
- **THEN** el cuerpo explica que el pago no se pudo procesar e invita a intentarlo de nuevo

### Requirement: Envío por SMTP configurable
El sistema SHALL enviar los correos por SMTP usando las variables de entorno `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` y `APP_URL`. En el entorno local y de demo MUST usar Mailpit, que captura los correos sin enviarlos a internet.

#### Scenario: Correo capturado en Mailpit
- **WHEN** se envía un correo en el entorno de Compose
- **THEN** el correo aparece en la bandeja de Mailpit con el destinatario y el asunto esperados

### Requirement: Idempotencia de notificaciones
El sistema SHALL registrar cada notificación con una restricción única por `eventId` y tipo de plantilla. Un evento repetido MUST NOT generar un segundo correo.

#### Scenario: Evento duplicado
- **WHEN** el mismo evento se entrega dos veces al consumidor
- **THEN** solo existe un registro de notificación y se envía un solo correo

### Requirement: Registro de envíos y fallos
El sistema SHALL persistir cada notificación con destinatario, tipo, asunto, estado `sent` o `failed`, fecha y mensaje de error cuando falle. Un fallo de SMTP MUST provocar reintento o envío a la cola de mensajes muertos tras agotar los intentos.

#### Scenario: Envío exitoso
- **WHEN** el correo se entrega al servidor SMTP
- **THEN** la notificación queda en estado `sent` con la fecha de envío

#### Scenario: SMTP caído
- **WHEN** el servidor SMTP no responde
- **THEN** la notificación queda registrada como `failed` y el mensaje se reintenta o se envía a la cola de muertos

### Requirement: Desacoplamiento del checkout
El sistema SHALL procesar las notificaciones de forma asíncrona. Un fallo en las notificaciones MUST NOT cambiar el estado de un pedido ni bloquear el cobro.

#### Scenario: Notificación falla tras pago aprobado
- **WHEN** el pago de un pedido fue aprobado y el envío del correo falla
- **THEN** el pedido permanece en estado `paid`
