# Plataforma Veltrix SIMULADA (sólo desarrollo y CI). Nunca desplegar en producción.
FROM node:20.17.0-alpine3.20 AS build
# corepack de Node 20.17 tiene claves de firma vencidas: pnpm se instala con npm (versión fija).
RUN npm install -g pnpm@10.22.0
WORKDIR /repo
COPY . .
# Caché de BuildKit compartida entre las tres imágenes: los paquetes se descargan una sola vez.
ENV npm_config_store_dir=/pnpm/store npm_config_cache_dir=/pnpm/cache
RUN --mount=type=cache,id=veltrix-crm-pnpm,target=/pnpm pnpm install --frozen-lockfile --filter @crm/dev-platform... \
 && pnpm deploy --legacy --filter=@crm/dev-platform --prod /out

FROM node:20.17.0-alpine3.20
RUN apk add --no-cache tini
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
