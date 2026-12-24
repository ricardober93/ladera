#!/usr/bin/env bash
# Despliegue de la demo pública de LADERA en el servidor (NAS) usando las imágenes de GHCR.
# Uso (en el servidor, desde la raíz del repo):
#   ./scripts/deploy-prod.sh
# Requiere un .env con POSTGRES_PASSWORD, RABBITMQ_PASSWORD y JWT_SECRET.
# Si CLOUDFLARE_TUNNEL_TOKEN tiene valor, levanta además el contenedor cloudflared
# (perfil "tunnel"); si está vacío, asume que un cloudflared existente apunta a
# http://localhost:4321 (storefront queda publicado en 127.0.0.1:4321).
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

if [ ! -f .env ]; then
  echo "Falta .env. Crea uno a partir de .env.example con los secretos de producción." >&2
  exit 1
fi

for var in POSTGRES_PASSWORD RABBITMQ_PASSWORD JWT_SECRET; do
  if ! grep -qE "^${var}=.+" .env; then
    echo "Falta ${var} en .env" >&2
    exit 1
  fi
done

if grep -qE '^CLOUDFLARE_TUNNEL_TOKEN=.+' .env; then
  COMPOSE+=(--profile tunnel)
  echo "▶ Túnel propio activado (perfil tunnel)"
else
  echo "▶ Sin CLOUDFLARE_TUNNEL_TOKEN: se asume un cloudflared existente hacia http://localhost:4321"
fi

echo "▶ Descargando imágenes de GHCR..."
"${COMPOSE[@]}" pull

echo "▶ Levantando el stack..."
"${COMPOSE[@]}" up -d --no-build --remove-orphans --wait --wait-timeout 240

echo "▶ Estado de los contenedores:"
"${COMPOSE[@]}" ps
