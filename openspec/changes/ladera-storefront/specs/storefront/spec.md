# Spec Delta: storefront

## Purpose

Ofrece la experiencia pública de compra de LADERA: descubrir cafés y especialidades, agregar al carrito, pagar y seguir el pedido, con la identidad visual de la marca y en español.

## ADDED Requirements

### Requirement: Página de inicio de marca
El sistema SHALL mostrar una página de inicio con la identidad de LADERA (nombre, tagline y fotografía real), productos destacados, accesos a las categorías, la historia de origen y tueste, y navegación a tienda, carrito y cuenta.

#### Scenario: Home con productos destacados
- **WHEN** una persona visita la página de inicio
- **THEN** ve el hero de LADERA, al menos tres productos destacados con precio y acceso a la tienda

#### Scenario: Navegación principal
- **WHEN** una persona está en cualquier página pública
- **THEN** el encabezado muestra enlaces a Tienda, Carrito (con contador) y Cuenta

### Requirement: Catálogo navegable
El sistema SHALL mostrar `/tienda` con los productos activos en tarjetas con imagen, nombre, notas, precio y estado de stock, y permitir filtrar por categoría, tueste y origen, y buscar por texto.

#### Scenario: Filtrar por categoría
- **WHEN** una persona entra a `/tienda?categoria=cafe`
- **THEN** solo se muestran los cafés y el filtro de categoría aparece seleccionado

#### Scenario: Búsqueda sin resultados
- **WHEN** una persona busca un texto que no coincide con ningún producto
- **THEN** la página muestra un estado vacío con opción de limpiar filtros

#### Scenario: Producto agotado en la grilla
- **WHEN** un producto tiene stock 0
- **THEN** su tarjeta muestra la etiqueta "Agotado"

### Requirement: Detalle de producto y selección de molienda
El sistema SHALL mostrar la ficha completa de un producto en `/producto/<slug>` y permitir elegir molienda cuando sea café, ajustar la cantidad y agregarlo al carrito. Un producto agotado MUST mostrarse sin permitir agregarlo.

#### Scenario: Agregar café al carrito
- **WHEN** una persona elige molienda "V60", cantidad 2 y pulsa "Agregar al carrito"
- **THEN** el carrito suma 2 unidades y el contador del encabezado se actualiza

#### Scenario: Producto agotado
- **WHEN** una persona visita el detalle de un producto con stock 0
- **THEN** ve el estado "Agotado" y el botón de agregar está deshabilitado

### Requirement: Carrito editable
El sistema SHALL mostrar `/carrito` con las líneas del carrito, controles para cambiar cantidades y eliminar líneas, subtotal, avisos de stock y un botón para ir al checkout.

#### Scenario: Cambiar cantidad
- **WHEN** una persona aumenta la cantidad de una línea en el carrito
- **THEN** el total de línea y el subtotal se recalculan con el precio actual

#### Scenario: Línea no disponible
- **WHEN** una línea del carrito corresponde a un producto agotado o inactivo
- **THEN** se muestra un aviso de no disponible y el checkout queda bloqueado hasta corregirlo

### Requirement: Checkout autenticado
El sistema SHALL exigir sesión iniciada para `/checkout`, redirigiendo a la página de cuenta con retorno al checkout. El formulario MUST capturar contacto y dirección de envío, ofrecer las tarjetas de prueba, crear el pedido y redirigir a `/pedido/<id>`.

#### Scenario: Checkout sin sesión
- **WHEN** una persona sin sesión intenta abrir `/checkout`
- **THEN** el sistema la redirige a la página de cuenta con retorno a `/checkout`

#### Scenario: Pago aprobado
- **WHEN** una persona autenticada completa el checkout con la tarjeta de prueba aprobada
- **THEN** se crea el pedido, se procesa el pago y la persona termina en `/pedido/<id>` con estado pagado

#### Scenario: Pago rechazado
- **WHEN** una persona completa el checkout con la tarjeta de prueba de rechazo
- **THEN** el pedido queda en estado `payment_failed` y la página del pedido lo explica

### Requirement: Página de pedido con seguimiento
El sistema SHALL mostrar `/pedido/<id>` con estado, línea de tiempo, líneas, subtotal, envío y total. Mientras el estado sea `pending_payment` MUST consultar el estado periódicamente hasta que cambie. Un pedido ajeno MUST responder 404.

#### Scenario: Pedido en proceso
- **WHEN** una persona llega a `/pedido/<id>` con el pedido en `pending_payment`
- **THEN** la página muestra "Procesando pago" y actualiza el estado al resolverse

#### Scenario: Pedido pagado
- **WHEN** una persona abre un pedido en estado `paid`
- **THEN** ve la confirmación de pago, el detalle de líneas y el total

### Requirement: Cuenta y fusión del carrito
El sistema SHALL permitir registrarse, iniciar sesión, cerrar sesión y ver el historial de pedidos en `/cuenta`. Al iniciar sesión o registrarse con un carrito anónimo existente MUST fusionarlo con el carrito del usuario.

#### Scenario: Login con carrito anónimo
- **WHEN** una persona agrega productos sin sesión y luego inicia sesión
- **THEN** su carrito anónimo se fusiona con el carrito de la cuenta y se muestra el carrito fusionado

#### Scenario: Historial de pedidos
- **WHEN** una persona autenticada abre su cuenta
- **THEN** ve sus pedidos con fecha, estado y total

### Requirement: Proxy de API y sesión
El sistema SHALL exponer las rutas `/api/*` del storefront como proxy hacia el gateway para que el navegador use el mismo origen, reenviando cookies y cabeceras y propagando las cookies de sesión y de carrito.

#### Scenario: Login desde el navegador
- **WHEN** el navegador envía el formulario de login a `/api/auth/login`
- **THEN** el storefront reenvía la petición al gateway y la cookie de sesión queda disponible para el navegador

### Requirement: Identidad visual y calidad de interfaz
El sistema SHALL aplicar la identidad de LADERA (paleta crema, espresso, cereza y salvia; tipografías Fraunces y DM Sans), usar imágenes locales reales de Unsplash con créditos, ser responsive y mostrar estados de carga, vacío y error. Los formularios MUST tener etiquetas accesibles y foco visible.

#### Scenario: Vista móvil
- **WHEN** se abre la tienda en un viewport de 375 px de ancho
- **THEN** la navegación, el catálogo y el carrito son usables sin desplazamiento horizontal

#### Scenario: Error de red en el carrito
- **WHEN** la API del carrito no responde al actualizar una cantidad
- **THEN** la interfaz muestra un mensaje de error comprensible y permite reintentar
