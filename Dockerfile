# ---- build stage ----
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.app.json tsconfig.node.json tsconfig.server.json vite.config.ts index.html ./
COPY src ./src
COPY server ./server
RUN npm run build && npm run build:server

# Production-only node_modules for the runtime image
RUN npm prune --omit=dev

# ---- runtime stage ----
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY package.json ./

# Pre-install the DuckDB postgres/mysql scanner extensions so the
# "DuckDB + ATTACH" connection type works without internet access at runtime.
RUN node --input-type=module -e "\
  const { DuckDBInstance } = await import('@duckdb/node-api'); \
  const i = await DuckDBInstance.create(':memory:'); \
  const c = await i.connect(); \
  await c.run('INSTALL postgres; INSTALL mysql;'); \
  console.log('DuckDB extensions installed');"

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://localhost:8080/api/status || exit 1
CMD ["node", "dist-server/index.js"]
