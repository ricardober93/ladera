# Spec Delta: catalog

## Purpose

Mantiene el catálogo de cafés de especialidad y especialidades de la casa: productos, categorías, precios, disponibilidad y reservas de stock confiables para el carrito y los pedidos.

## ADDED Requirements

### Requirement: Listado y filtros del catálogo
El sistema SHALL exponer el catálogo público de productos activos con filtros combinables por categoría, texto de búsqueda, nivel de tueste, origen y destacados. La búsqueda MUST cubrir nombre, notas de cata y origen.

#### Scenario: Filtrar por categoría
- **WHEN** se consulta el catálogo con una categoría válida
- **THEN** el sistema devuelve solo productos activos de esa categoría

#### Scenario: Buscar por notas de cata
- **WHEN** se busca el texto "chocolate"
- **THEN** el sistema devuelve los productos cuyo nombre, notas u origen incluyen "chocolate"

#### Scenario: Productos inactivos
- **WHEN** un producto está marcado como inactivo
- **THEN** el catálogo público no lo incluye

### Requirement: Detalle de producto
El sistema SHALL exponer el detalle de un producto activo por slug con categoría, precio, stock, imagen, notas de cata, origen, proceso, altitud, tueste y opciones de molienda cuando aplique. Un slug inexistente o inactivo MUST responder 404.

#### Scenario: Detalle existente
- **WHEN** se consulta el slug de un producto activo
- **THEN** el sistema responde 200 con la ficha completa del producto

#### Scenario: Slug inexistente
- **WHEN** se consulta un slug que no existe
- **THEN** el sistema responde 404

### Requirement: Categorías
El sistema SHALL exponer las categorías con su slug, nombre, descripción y cantidad de productos activos.

#### Scenario: Listar categorías
- **WHEN** se consultan las categorías
- **THEN** el sistema devuelve las tres categorías de LADERA con su conteo de productos activos

### Requirement: Semilla del catálogo LADERA
El sistema SHALL sembrar de forma idempotente 16 productos en tres categorías (`cafe`, `especialidades`, `para-preparar`) con precios en COP, stock inicial y la asignación de imágenes locales. Un producto MUST iniciar con stock 0 para representar el estado agotado.

#### Scenario: Primera carga
- **WHEN** el servicio de catálogo arranca sobre una base vacía
- **THEN** existen 16 productos activos, 3 categorías y exactamente un producto con stock 0

#### Scenario: Reinicio
- **WHEN** el servicio se reinicia con el catálogo ya sembrado
- **THEN** no se duplican productos ni categorías

### Requirement: Estado de disponibilidad
El sistema SHALL derivar el estado de cada producto de su stock: `agotado` con stock 0, `ultimas_unidades` con stock de 1 a 5 y `disponible` con stock mayor a 5. Un producto agotado MUST NOT poder reservarse.

#### Scenario: Producto agotado
- **WHEN** un producto tiene stock 0
- **THEN** el catálogo lo marca como `agotado` y una reserva sobre él responde 409

#### Scenario: Últimas unidades
- **WHEN** un producto tiene stock 3
- **THEN** el catálogo lo marca como `ultimas_unidades`

### Requirement: Reserva atómica de stock
El sistema SHALL reservar stock para un pedido de forma atómica: o descuenta todos los ítems o no descuenta ninguno. La operación MUST ser idempotente por `orderId` y responder 409 con el producto en falta cuando no hay stock suficiente.

#### Scenario: Reserva exitosa
- **WHEN** llega una reserva de 2 unidades de un producto con stock 10 para un pedido nuevo
- **THEN** el stock queda en 8 y la reserva se registra como activa

#### Scenario: Stock insuficiente
- **WHEN** una reserva pide 5 unidades de un producto con stock 3
- **THEN** el sistema responde 409 indicando ese producto y ningún stock se modifica

#### Scenario: Reserva repetida
- **WHEN** llega dos veces la misma reserva para el mismo `orderId`
- **THEN** el stock se descuenta una sola vez y ambas respuestas son exitosas

### Requirement: Liberación de reserva
El sistema SHALL liberar una reserva activa devolviendo el stock reservado una sola vez. La liberación MUST ser idempotente y no fallar si la reserva ya fue liberada o no existe.

#### Scenario: Liberar reserva activa
- **WHEN** se libera la reserva de un pedido que tenía 2 unidades reservadas
- **THEN** el stock aumenta en 2 y la reserva queda como liberada

#### Scenario: Liberar dos veces
- **WHEN** se libera la misma reserva por segunda vez
- **THEN** el stock no cambia y el sistema responde exitosamente

### Requirement: Consulta interna por lotes
El sistema SHALL exponer una consulta interna que devuelve nombre, precio actual, stock, imagen y estado activo de una lista de productos, para hidratar el carrito y calcular pedidos.

#### Scenario: Consulta de varios productos
- **WHEN** el carrito solicita los productos de sus líneas
- **THEN** el sistema devuelve solo los productos existentes con su precio y stock actuales

### Requirement: Administración de inventario
El sistema SHALL permitir a un administrador actualizar stock, precio y disponibilidad de un producto. El stock y el precio MUST ser valores no negativos y los cambios MUST reflejarse de inmediato en el catálogo público.

#### Scenario: Actualizar stock y precio
- **WHEN** un administrador cambia el stock de 8 a 20 y el precio de un producto
- **THEN** el sistema responde 200 con el producto actualizado y el catálogo público refleja los nuevos valores

#### Scenario: Valor inválido
- **WHEN** un administrador envía stock negativo o precio negativo
- **THEN** el sistema responde 422 y no modifica el producto

#### Scenario: Desactivar producto
- **WHEN** un administrador marca un producto como inactivo
- **THEN** el producto desaparece del catálogo público pero sigue visible en el listado de administración
