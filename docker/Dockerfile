# syntax=docker/dockerfile:1
# Imagen compartida para todos los servicios, el gateway y el storefront.
# Se construye con --build-arg SERVICE=<user|catalog|cart|order|payment|notification|gateway|storefront>

FROM node:22-alpine AS build
WORKDIR /app
ARG SERVICE=user

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY services/user/package.json services/user/
COPY services/catalog/package.json services/catalog/
COPY services/cart/package.json services/cart/
COPY services/order/package.json services/order/
COPY services/payment/package.json services/payment/
COPY services/notification/package.json services/notification/
COPY apps/gateway/package.json apps/gateway/
COPY apps/storefront/package.json apps/storefront/

RUN npm ci --no-audit --no-fund

COPY . .

RUN npm run build --workspace=@ladera/shared \
 && npm run build --workspace=@ladera/${SERVICE} \
 && mkdir -p apps/gateway/dist apps/storefront/dist \
 && npm prune --omit=dev

FROM node:22-alpine AS runtime
WORKDIR /app
ARG SERVICE=user
ENV NODE_ENV=production
ENV SERVICE=${SERVICE}

RUN addgroup -S ladera && adduser -S ladera -G ladera \
 && mkdir -p /var/log/ladera && chown -R ladera:ladera /var/log/ladera

COPY --chown=ladera:ladera --from=build /app/package.json /app/package-lock.json ./
COPY --chown=ladera:ladera --from=build /app/node_modules ./node_modules
COPY --chown=ladera:ladera --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --chown=ladera:ladera --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --chown=ladera:ladera --from=build /app/services ./services
COPY --chown=ladera:ladera --from=build /app/apps/gateway/package.json ./apps/gateway/package.json
COPY --chown=ladera:ladera --from=build /app/apps/gateway/dist ./apps/gateway/dist
COPY --chown=ladera:ladera --from=build /app/apps/storefront/package.json ./apps/storefront/package.json
COPY --chown=ladera:ladera --from=build /app/apps/storefront/dist ./apps/storefront/dist

# npm prune puede eliminar el symlink del workspace; instalamos @ladera/shared como paquete real.
RUN rm -rf /app/node_modules/@ladera/shared \
 && mkdir -p /app/node_modules/@ladera/shared \
 && cp /app/packages/shared/package.json /app/node_modules/@ladera/shared/package.json \
 && cp -r /app/packages/shared/dist /app/node_modules/@ladera/shared/dist \
 && chown -R ladera:ladera /app/node_modules/@ladera/shared

USER ladera

CMD ["node", "services/user/dist/index.js"]
