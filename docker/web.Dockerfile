# Web + BFF (Next.js, salida standalone).
#   docker build -f docker/web.Dockerfile -t veltrix-crm-web .
FROM node:20.17.0-alpine3.20 AS build
# corepack de Node 20.17 tiene claves de firma vencidas: pnpm se instala con npm (versión fija).
RUN npm install -g pnpm@10.22.0
WORKDIR /repo
COPY . .
ENV NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
# Caché de BuildKit compartida entre las tres imágenes: los paquetes se descargan una sola vez.
ENV npm_config_store_dir=/pnpm/store npm_config_cache_dir=/pnpm/cache
RUN --mount=type=cache,id=veltrix-crm-pnpm,target=/pnpm pnpm install --frozen-lockfile \
 && pnpm exec turbo run build --filter=@crm/web...

FROM node:20.17.0-alpine3.20 AS runtime
RUN apk add --no-cache tini
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "apps/web/server.js"]
