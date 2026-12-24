# Spec Delta: accounts

## Purpose

Gestiona la identidad, la sesión y los roles de clientes y administradores de LADERA, para que el carrito, los pedidos y el backoffice sepan quién actúa en cada petición.

## ADDED Requirements

### Requirement: Registro de clientes
El sistema SHALL permitir registrar una cuenta con nombre, email y contraseña, crear el usuario con rol `customer` y responder con una sesión iniciada. El email MUST ser único y la contraseña MUST tener al menos 8 caracteres.

#### Scenario: Registro exitoso
- **WHEN** una persona envía nombre, email nuevo y contraseña de 8 o más caracteres
- **THEN** el sistema responde 201 con el usuario (sin hash de contraseña) y establece la cookie de sesión httpOnly

#### Scenario: Email ya registrado
- **WHEN** una persona intenta registrarse con un email que ya existe
- **THEN** el sistema responde 409 con un error de email duplicado

#### Scenario: Contraseña demasiado corta
- **WHEN** una persona envía una contraseña de menos de 8 caracteres
- **THEN** el sistema responde 422 con un error de validación

### Requirement: Inicio y cierre de sesión
El sistema SHALL autenticar con email y contraseña, emitir un JWT firmado con expiración de 7 días en una cookie httpOnly `ladera_session` y permitir cerrar sesión limpiando la cookie.

#### Scenario: Login válido
- **WHEN** una persona envía credenciales correctas
- **THEN** el sistema responde 200 con el usuario y establece la cookie de sesión httpOnly, SameSite=Lax

#### Scenario: Credenciales inválidas
- **WHEN** una persona envía un email o contraseña incorrectos
- **THEN** el sistema responde 401 con un mensaje genérico que no revela si el email existe

#### Scenario: Cierre de sesión
- **WHEN** una persona autenticada solicita cerrar sesión
- **THEN** el sistema responde 200 y expira la cookie de sesión

### Requirement: Perfil de la persona autenticada
El sistema SHALL exponer el perfil de la persona autenticada y permitir actualizar nombre, teléfono y dirección. Las peticiones sin sesión válida MUST responder 401.

#### Scenario: Consultar perfil
- **WHEN** una persona autenticada consulta su perfil
- **THEN** el sistema responde 200 con id, nombre, email, rol, teléfono y dirección

#### Scenario: Actualizar perfil
- **WHEN** una persona autenticada envía un nombre o teléfono nuevos
- **THEN** el sistema persiste los cambios y responde 200 con el perfil actualizado

#### Scenario: Perfil sin sesión
- **WHEN** una petición sin cookie de sesión consulta el perfil
- **THEN** el sistema responde 401

### Requirement: Roles y autorización de administración
El sistema SHALL asignar a cada usuario el rol `customer` o `admin`. Los endpoints bajo `/api/admin/` MUST rechazar a clientes con 403 y a peticiones sin sesión con 401.

#### Scenario: Cliente intenta acceder al backoffice
- **WHEN** una persona con rol `customer` llama a un endpoint `/api/admin/`
- **THEN** el sistema responde 403

#### Scenario: Administrador accede al backoffice
- **WHEN** una persona con rol `admin` llama a un endpoint `/api/admin/`
- **THEN** el sistema permite la operación

#### Scenario: Petición anónima al backoffice
- **WHEN** una petición sin sesión llama a un endpoint `/api/admin/`
- **THEN** el sistema responde 401

### Requirement: Seguridad de credenciales y cabeceras de identidad
El sistema SHALL almacenar las contraseñas con hash y salt (nunca en texto plano) y MUST validar el JWT en el gateway. El gateway MUST descartar cualquier cabecera `x-user-*` enviada por el cliente y reemplazarla por la identidad derivada del token.

#### Scenario: Cliente falsifica cabecera de rol
- **WHEN** una petición envía `x-user-role: admin` sin un JWT de administrador válido
- **THEN** el gateway ignora la cabecera falsificada y trata la petición como anónima o `customer`

#### Scenario: Contraseña almacenada
- **WHEN** se registra una cuenta nueva
- **THEN** la base de datos guarda un hash con salt y nunca la contraseña original

### Requirement: Usuarios demo
El sistema SHALL sembrar de forma idempotente un administrador y un cliente de demostración documentados en el README.

#### Scenario: Semilla en base nueva
- **WHEN** el servicio arranca sobre una base de datos vacía
- **THEN** existen `admin@ladera.coffee` con rol `admin` y `cliente@ladera.coffee` con rol `customer`, y un segundo arranque no los duplica
