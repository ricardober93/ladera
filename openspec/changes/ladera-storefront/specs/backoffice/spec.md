# Spec Delta: backoffice

## Purpose

Da a los administradores de LADERA un panel para operar la tienda: gestionar el estado de los pedidos y mantener actualizado el inventario y los precios.

## ADDED Requirements

### Requirement: Acceso restringido al panel
El sistema SHALL mostrar el panel `/admin` solo a personas autenticadas con rol `admin`. Una persona `customer` MUST recibir 403 en las acciones de administración y ser redirigida fuera del panel.

#### Scenario: Cliente abre el panel
- **WHEN** una persona con rol `customer` navega a `/admin`
- **THEN** el sistema la redirige a su cuenta y no muestra datos de administración

#### Scenario: Administrador abre el panel
- **WHEN** una persona con rol `admin` navega a `/admin`
- **THEN** ve el panel con las secciones Pedidos e Inventario

### Requirement: Listado y filtro de pedidos
El sistema SHALL listar los pedidos en el panel con número, cliente, fecha, total y estado, y permitir filtrar por estado.

#### Scenario: Filtrar por estado pagado
- **WHEN** un administrador filtra por estado `paid`
- **THEN** la tabla muestra solo pedidos pagados y el filtro queda seleccionado

#### Scenario: Sin pedidos
- **WHEN** no hay pedidos para el filtro seleccionado
- **THEN** la tabla muestra un estado vacío claro

### Requirement: Cambio de estado desde el panel
El sistema SHALL permitir a un administrador cambiar el estado de un pedido seleccionando solo transiciones válidas y mostrar un error comprensible si la transición es rechazada.

#### Scenario: Marcar como enviado
- **WHEN** un administrador cambia un pedido de `processing` a `shipped`
- **THEN** el pedido se actualiza, se registra en el historial y el estado nuevo aparece en la tabla

#### Scenario: Transición inválida
- **WHEN** la API rechaza un cambio de estado con 409
- **THEN** el panel muestra el mensaje de error y conserva el estado anterior

### Requirement: Gestión de inventario
El sistema SHALL listar todos los productos, incluidos los inactivos, con nombre, categoría, stock, precio y estado activo, y permitir editar stock y precio y activar o desactivar un producto.

#### Scenario: Editar stock
- **WHEN** un administrador cambia el stock de un producto de 8 a 20 y guarda
- **THEN** el panel confirma el cambio y el catálogo público muestra el stock nuevo

#### Scenario: Desactivar producto
- **WHEN** un administrador desactiva un producto
- **THEN** el producto deja de aparecer en la tienda pública y sigue apareciendo en el panel como inactivo

#### Scenario: Valor inválido
- **WHEN** un administrador intenta guardar un stock o precio negativo
- **THEN** el panel muestra el error de validación y no guarda el cambio

### Requirement: Reflejo inmediato en la tienda
El sistema SHALL reflejar de inmediato en la tienda pública los cambios de inventario, precio y disponibilidad, y en la página del pedido los cambios de estado.

#### Scenario: Precio actualizado
- **WHEN** un administrador actualiza el precio de un café
- **THEN** el catálogo y el detalle público muestran el precio nuevo en la siguiente carga
