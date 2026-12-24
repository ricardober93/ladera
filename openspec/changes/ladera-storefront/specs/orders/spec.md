# Spec Delta: orders

## Purpose

Gestiona el ciclo de vida de los pedidos: crea el pedido con snapshot de precios, reserva stock, coordina el pago mediante eventos y mantiene un historial de estados confiable y auditable.

## ADDED Requirements

### Requirement: Creación de pedido
El sistema SHALL crear un pedido autenticado a partir del carrito del usuario con contacto, dirección de envío, token de pago y clave de idempotencia. El pedido MUST guardar un snapshot de nombre, precio unitario, cantidad e imagen de cada línea, calcular subtotal, envío y total, y quedar en estado `pending_payment`.

#### Scenario: Pedido exitoso
- **WHEN** una persona autenticada con carrito válido envía contacto, envío, token de pago y clave de idempotencia
- **THEN** el sistema reserva stock, crea el pedido en `pending_payment` con snapshot de líneas y responde 201

#### Scenario: Carrito vacío
- **WHEN** una persona autenticada intenta crear un pedido con el carrito vacío
- **THEN** el sistema responde 422 con el error `cart_empty`

#### Scenario: Stock insuficiente al crear
- **WHEN** uno de los productos del carrito ya no tiene stock suficiente
- **THEN** el sistema responde 409 con el error `insufficient_stock`, no crea el pedido y no descuenta stock

#### Scenario: Idempotencia al reintentar
- **WHEN** la misma persona envía la misma clave de idempotencia dos veces
- **THEN** el sistema devuelve el pedido existente sin crear otro ni reservar stock de nuevo

### Requirement: Cálculo de envío
El sistema SHALL cobrar envío de $12.000 COP cuando el subtotal sea menor a $120.000 COP y SHALL ofrecer envío gratis desde $120.000 COP. El total MUST ser subtotal más envío.

#### Scenario: Envío gratuito
- **WHEN** el subtotal del pedido es de $150.000 COP
- **THEN** el envío es $0 y el total es $150.000 COP

#### Scenario: Envío cobrado
- **WHEN** el subtotal del pedido es de $80.000 COP
- **THEN** el envío es $12.000 COP y el total es $92.000 COP

### Requirement: Evento order.created con outbox
El sistema SHALL registrar el evento `order.created` en la misma transacción que crea el pedido y publicarlo en el broker mediante un publicador outbox con reintentos. El evento MUST incluir `orderId`, `userId`, email del cliente, total en centavos, moneda, token de pago, líneas y clave de idempotencia.

#### Scenario: Evento publicado tras crear pedido
- **WHEN** un pedido se crea correctamente
- **THEN** existe una fila de outbox y el evento `order.created` llega al broker al menos una vez

#### Scenario: Broker caído temporalmente
- **WHEN** el broker no está disponible al crear el pedido
- **THEN** el pedido queda creado y el publicador reintenta hasta publicar el evento

### Requirement: Confirmación de pago
El sistema SHALL consumir `payment.succeeded` y pasar el pedido de `pending_payment` a `paid`, vaciar el carrito del usuario y registrar la transición en el historial. El consumo MUST ser idempotente por evento.

#### Scenario: Pago aprobado
- **WHEN** llega `payment.succeeded` para un pedido en `pending_payment`
- **THEN** el pedido pasa a `paid`, se agrega la transición al historial y el carrito del usuario queda vacío

#### Scenario: Evento repetido
- **WHEN** el mismo `payment.succeeded` llega dos veces
- **THEN** el pedido permanece en `paid` y no se duplica la transición

### Requirement: Rechazo de pago y compensación de stock
El sistema SHALL consumir `payment.failed`, pasar el pedido de `pending_payment` a `payment_failed` y liberar en el catálogo la reserva de stock del pedido. La compensación MUST ejecutarse una sola vez.

#### Scenario: Pago rechazado
- **WHEN** llega `payment.failed` para un pedido en `pending_payment`
- **THEN** el pedido pasa a `payment_failed` y el stock reservado se devuelve al catálogo

#### Scenario: Rechazo repetido
- **WHEN** el mismo `payment.failed` llega dos veces
- **THEN** el stock se libera una sola vez y el pedido permanece en `payment_failed`

### Requirement: Máquina de estados del pedido
El sistema SHALL permitir solo las transiciones `pending_payment -> paid`, `pending_payment -> payment_failed`, `pending_payment -> cancelled`, `paid -> processing`, `paid -> cancelled`, `processing -> shipped`, `shipped -> delivered`. Cualquier otra transición MUST responder 409.

#### Scenario: Avance normal
- **WHEN** un administrador cambia un pedido de `paid` a `processing` y luego a `shipped`
- **THEN** ambas transiciones se aceptan y quedan en el historial

#### Scenario: Transición inválida
- **WHEN** un administrador intenta pasar un pedido de `pending_payment` directamente a `delivered`
- **THEN** el sistema responde 409 y el estado no cambia

#### Scenario: Cancelar pedido pagado
- **WHEN** un administrador cancela un pedido en `paid`
- **THEN** el pedido pasa a `cancelled` y se libera la reserva de stock

### Requirement: Eventos de cambio de estado
El sistema SHALL registrar en outbox y publicar `order.status_changed` cuando un administrador cambia el estado de un pedido, con `orderId`, email del cliente, estado anterior, estado nuevo y resumen de líneas.

#### Scenario: Pedido enviado
- **WHEN** un administrador cambia un pedido a `shipped`
- **THEN** se publica `order.status_changed` con el estado anterior y el nuevo

### Requirement: Consulta e historial de pedidos
El sistema SHALL listar los pedidos de la persona autenticada y exponer el detalle de un pedido propio o de administración con líneas, totales y línea de tiempo de estados. Un pedido ajeno MUST responder 404 para un cliente.

#### Scenario: Historial propio
- **WHEN** una persona autenticada consulta sus pedidos
- **THEN** el sistema devuelve sus pedidos ordenados del más reciente al más antiguo

#### Scenario: Pedido de otra persona
- **WHEN** un cliente consulta el pedido de otro usuario
- **THEN** el sistema responde 404

#### Scenario: Línea de tiempo
- **WHEN** se consulta un pedido con pagos y cambios de estado
- **THEN** el detalle incluye la línea de tiempo ordenada de transiciones con fecha y estado

### Requirement: Administración de pedidos
El sistema SHALL permitir a un administrador listar todos los pedidos con filtro opcional por estado y cambiar el estado de un pedido. Los clientes MUST recibir 403.

#### Scenario: Filtrar pedidos por estado
- **WHEN** un administrador consulta los pedidos con estado `paid`
- **THEN** el sistema devuelve solo los pedidos en `paid`

#### Scenario: Cliente intenta cambiar estado
- **WHEN** un cliente llama al endpoint de cambio de estado
- **THEN** el sistema responde 403
