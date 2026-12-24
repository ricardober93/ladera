# Spec Delta: cart

## Purpose

Mantiene el carrito de compras en Redis como almacén clave-valor, separado por usuario o por sesión anónima, para que el carrito sea rápido, tenga vencimiento y sea el mismo en cualquier dispositivo al iniciar sesión.

## ADDED Requirements

### Requirement: Almacenamiento en KVS
El sistema SHALL almacenar cada carrito como un hash en Redis que mapea `productId` a cantidad. Los carritos anónimos MUST tener un TTL de 30 días renovado en cada escritura.

#### Scenario: Carrito como hash
- **WHEN** se agrega el producto `casa-blend` con cantidad 2
- **THEN** Redis contiene el campo `casa-blend` con valor 2 en el hash del carrito correspondiente

#### Scenario: Vencimiento de carrito anónimo
- **WHEN** un carrito anónimo recibe una escritura
- **THEN** su clave en Redis tiene un TTL de 30 días

### Requirement: Carrito anónimo
El sistema SHALL crear un carrito anónimo identificado por un `cartId` aleatorio y una cookie httpOnly `ladera_cart` cuando una persona sin sesión agrega su primer producto. El carrito anónimo MUST sobrevivir recargas en el mismo navegador.

#### Scenario: Primer producto sin sesión
- **WHEN** una persona sin sesión agrega un producto al carrito
- **THEN** el sistema crea un `cartId`, establece la cookie `ladera_cart` y responde con el carrito hidratado

#### Scenario: Segunda compra anónima
- **WHEN** la misma persona agrega otro producto con la cookie `ladera_cart`
- **THEN** el sistema usa el mismo carrito y suma la nueva línea

### Requirement: Carrito autenticado entre dispositivos
El sistema SHALL usar el carrito `cart:user:<userId>` cuando hay sesión, sin depender de la cookie de carrito anónimo. El mismo usuario MUST ver el mismo carrito desde cualquier navegador o dispositivo.

#### Scenario: Mismo carrito en dos dispositivos
- **WHEN** una persona autenticada agrega un producto en un dispositivo y consulta el carrito desde otro con la misma cuenta
- **THEN** ambos dispositivos muestran el mismo carrito

### Requirement: Fusión al iniciar sesión
El sistema SHALL fusionar el carrito anónimo con el carrito del usuario al invocar la fusión con sesión y cookie `ladera_cart`, sumando cantidades por producto, eliminando el carrito anónimo y limpiando la cookie. La fusión MUST ser idempotente.

#### Scenario: Fusión con productos repetidos
- **WHEN** el carrito anónimo tiene 2 unidades de un producto y el carrito del usuario tiene 1 del mismo producto
- **THEN** el carrito del usuario queda con 3 unidades, el carrito anónimo se elimina y la cookie se limpia

#### Scenario: Fusión repetida
- **WHEN** se invoca la fusión una segunda vez sin cookie anónima
- **THEN** el sistema responde exitosamente sin modificar el carrito del usuario

### Requirement: Operaciones sobre líneas
El sistema SHALL permitir agregar un producto con cantidad, actualizar la cantidad de una línea, eliminar una línea y vaciar el carrito. Agregar o actualizar MUST validar que el producto esté activo y que la cantidad sea mayor que 0 y no supere el stock actual; si lo supera MUST responder 409.

#### Scenario: Agregar producto agotado
- **WHEN** una persona intenta agregar un producto con stock 0
- **THEN** el sistema responde 409 y no modifica el carrito

#### Scenario: Superar el stock
- **WHEN** una persona intenta actualizar una línea a una cantidad mayor que el stock disponible
- **THEN** el sistema responde 409 con la cantidad máxima disponible

#### Scenario: Cantidad cero
- **WHEN** una persona actualiza una línea a cantidad 0
- **THEN** la línea se elimina del carrito

#### Scenario: Vaciar carrito
- **WHEN** una persona autenticada vacía su carrito
- **THEN** el carrito queda vacío y las consultas posteriores devuelven una lista vacía

### Requirement: Hidratación y validación de precios
El sistema SHALL consultar al catálogo los precios y el stock actuales al devolver el carrito. Cada línea MUST incluir nombre, imagen, precio unitario actual, cantidad, stock, disponibilidad y total de línea; el carrito MUST incluir el subtotal. Un producto inactivo o agotado MUST marcarse como no disponible sin borrarse automáticamente.

#### Scenario: Precio actualizado en catálogo
- **WHEN** un producto cambia de precio después de agregarse al carrito
- **THEN** la consulta del carrito muestra el precio nuevo y recalcula el subtotal

#### Scenario: Producto agotado en el carrito
- **WHEN** un producto del carrito queda con stock 0
- **THEN** la línea aparece marcada como no disponible y el checkout no permite continuar con ella

### Requirement: El carrito no es fuente de verdad
El sistema SHALL tratar el carrito como intención de compra: los precios y el stock definitivos se validan y se guardan como snapshot al crear el pedido, no al agregar al carrito.

#### Scenario: Checkout con precio vigente
- **WHEN** un pedido se crea a partir de un carrito cuyo producto cambió de precio
- **THEN** el pedido se guarda con el precio vigente en el catálogo al momento de crearse

### Requirement: Operaciones internas para pedidos
El sistema SHALL exponer operaciones internas para leer los ítems del carrito de un usuario y para vaciarlo tras un pago exitoso. Vaciar un carrito inexistente MUST responder exitosamente.

#### Scenario: Leer carrito para checkout
- **WHEN** el servicio de pedidos solicita los ítems del carrito de un usuario
- **THEN** el sistema devuelve la lista de `productId` y cantidades

#### Scenario: Vaciar carrito tras pago
- **WHEN** el servicio de pedidos solicita vaciar el carrito de un usuario que pagó
- **THEN** el carrito queda vacío y la operación responde 200
