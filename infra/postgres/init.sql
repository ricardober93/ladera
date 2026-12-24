-- Una base lógica por servicio. En producción serían instancias o clusters separados;
-- en la demo comparten instancia para mantener el stack ligero (ver design.md).
CREATE DATABASE user_db;
CREATE DATABASE catalog_db;
CREATE DATABASE order_db;
CREATE DATABASE payment_db;
CREATE DATABASE notification_db;
