# API y worker del CRM (misma imagen; el worker cambia el comando).
#   docker build -f docker/api.Dockerfile -t veltrix-crm-api .
#   docker run veltrix-crm-api                              → HTTP
#   docker run veltrix-crm-api node dist/main.worker.js     → worker
# Base alineada con .nvmrc. Portable: sin dependencias de un proveedor de nube (D31).
FROM node:20.17.0-alpine3.20 AS build
# corepack de Node 20.17 tiene claves de firma vencidas: pnpm se instala con npm (versión fija).
RUN apk add --no-cache openssl && npm install -g pnpm@10.22.0
WORKDIR /repo
COPY . .
# Caché de BuildKit compartida entre las tres imágenes: los paquetes se descargan una sola vez.
ENV npm_config_store_dir=/pnpm/store npm_config_cache_dir=/pnpm/cache
RUN --mount=type=cache,id=veltrix-crm-pnpm,target=/pnpm pnpm install --frozen-lockfile \
 && pnpm --filter @crm/db generate \
 && pnpm exec turbo run build --filter=@crm/api... \
 && pnpm deploy --legacy --filter=@crm/api --prod /out

FROM node:20.17.0-alpine3.20 AS runtime
RUN apk add --no-cache openssl tini
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3001
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "dist/main.http.js"]
