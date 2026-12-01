FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/admin/package.json apps/admin/package.json
RUN npm ci --no-audit --no-fund
COPY apps ./apps
RUN npm run build -w apps/api

FROM build AS init
CMD ["sh", "-c", "npm run db:migrate && node apps/api/dist/seed.js"]

FROM build AS frontend
RUN npm run generate:api && npm run build -w apps/admin

FROM build AS pruned
RUN npm prune --omit=dev --workspace apps/api --no-audit --no-fund

FROM node:22-bookworm-slim AS api
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production UPLOAD_DIR=/data/uploads
WORKDIR /app
COPY --from=pruned /app/node_modules ./node_modules
COPY --from=build /app/node_modules/.prisma/client ./node_modules/.prisma/client
COPY --from=build /app/apps/api/dist ./apps/api/dist
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]

FROM caddy:2-alpine AS proxy
COPY --from=frontend /app/apps/admin/dist /srv/admin
COPY deploy/Caddyfile /etc/caddy/Caddyfile