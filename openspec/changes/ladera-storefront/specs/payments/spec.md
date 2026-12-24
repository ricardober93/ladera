# Spec Delta: payments

## Purpose

Procesa el cobro de los pedidos de forma asíncrona y confiable: tokeniza la tarjeta sin almacenar datos sensibles, cobra con un proveedor simulado o Stripe en modo test y publica el resultado como evento.

## ADDED Requirements

### Requirement: Tokenización de tarjeta
El sistema SHALL aceptar un número de tarjeta de prueba, validarlo con el algoritmo de Luhn y devolver un token de pago con marca, últimos 4 dígitos y resultado esperado. El sistema MUST NOT almacenar ni registrar el número completo de la tarjeta ni el código de seguridad.

#### Scenario: Tarjeta de prueba aprobada
- **WHEN** una persona autenticada envía el número `4242 4242 4242 4242`
- **THEN** el sistema responde con un token, marca `visa`, últimos 4 dígitos `4242` y resultado esperado aprobado

#### Scenario: Tarjeta de rechazo
- **WHEN** una persona envía el número `4000 0000 0000 0002`
- **THEN** el sistema responde con un token cuyo resultado esperado es rechazado

#### Scenario: Número inválido
- **WHEN** una persona envía un número que no pasa la validación de Luhn
- **THEN** el sistema responde 422 sin crear token

### Requirement: Consumo idempotente de pedidos
El sistema SHALL consumir el evento `order.created` del broker y cobrar el pedido asociado. Si ya existe un pago para ese pedido, MUST confirmar el mensaje sin volver a cobrar.

#### Scenario: Primer evento de pedido
- **WHEN** llega `order.created` para un pedido sin pago
- **THEN** el sistema ejecuta el cobro una vez y registra el pago

#### Scenario: Evento redeliverado
- **WHEN** el mismo `order.created` llega de nuevo
- **THEN** el sistema no ejecuta un segundo cobro y confirma el mensaje

### Requirement: Cobro con proveedor configurable
El sistema SHALL cobrar usando el proveedor `mock` por defecto y el proveedor `stripe` en modo test cuando exista `STRIPE_SECRET_KEY`. El cobro MUST usar el identificador del pedido como clave de idempotencia y registrar monto, moneda, proveedor, referencia y motivo de fallo cuando aplique.

#### Scenario: Cobro aprobado con mock
- **WHEN** un pedido con token aprobado se cobra con el proveedor `mock`
- **THEN** se registra un pago `succeeded` con el monto del pedido y una referencia del proveedor

#### Scenario: Cobro rechazado
- **WHEN** un pedido con token de rechazo se cobra
- **THEN** se registra un pago `failed` con el motivo del rechazo y sin reintentar el cobro

#### Scenario: Proveedor Stripe configurado
- **WHEN** el servicio arranca con `STRIPE_SECRET_KEY` de prueba
- **THEN** los cobros se ejecutan contra Stripe en modo test sin cobrar dinero real

### Requirement: Publicación de resultado con outbox
El sistema SHALL registrar en la misma transacción del pago el evento `payment.succeeded` o `payment.failed` y publicarlo en el broker mediante outbox con reintentos. Los eventos MUST incluir `orderId`, `paymentId`, monto, email del cliente y motivo cuando falle.

#### Scenario: Evento de pago aprobado
- **WHEN** un pago se registra como `succeeded`
- **THEN** el evento `payment.succeeded` llega al broker con pedido, pago, monto y email

#### Scenario: Evento de pago rechazado
- **WHEN** un pago se registra como `failed`
- **THEN** el evento `payment.failed` llega al broker con pedido, pago, monto, email y motivo

### Requirement: Consulta de pago del pedido
El sistema SHALL exponer el pago de un pedido a su dueño o a un administrador con estado, monto, marca y últimos 4 dígitos. Un cliente MUST recibir 404 si el pedido no es suyo o no tiene pago.

#### Scenario: Consultar pago propio
- **WHEN** una persona autenticada consulta el pago de su pedido
- **THEN** el sistema responde 200 con estado, monto y últimos 4 dígitos

#### Scenario: Consultar pago ajeno
- **WHEN** un cliente consulta el pago de un pedido de otra persona
- **THEN** el sistema responde 404

### Requirement: Datos sensibles fuera de eventos y logs
El sistema SHALL excluir números completos de tarjeta y códigos de seguridad de los eventos publicados y de los logs estructurados. El token de pago que viaja en `order.created` MUST ser una referencia opaca que no permite reconstruir el número de tarjeta.

#### Scenario: Evento sin datos de tarjeta
- **WHEN** se publica un evento de pago o de pedido
- **THEN** el mensaje no contiene el número de tarjeta ni el código de seguridad, solo la referencia opaca y los últimos 4 dígitos

#### Scenario: Logs sin datos de tarjeta
- **WHEN** se procesa una tokenización o un cobro
- **THEN** los logs estructurados no incluyen el número completo de la tarjeta
