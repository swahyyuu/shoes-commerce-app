# syntax=docker/dockerfile:1.7
# Alpha Universal Sneakers — Multi-Stage Non-Root Backend Image
# Supports: customer-api (default), admin-dev-api, worker, and migration runner (zero tsx at runtime)
ARG NODE_IMAGE=node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
ARG PNPM_VERSION=12.30.1

FROM ${NODE_IMAGE} AS build-base
ARG PNPM_VERSION
WORKDIR /app
RUN apk upgrade --no-cache \
 && npm install --no-audit --no-fund -g "pnpm@${PNPM_VERSION}"

FROM build-base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
RUN pnpm install --frozen-lockfile --filter @aus/shared... --filter @aus/backend...

COPY shared/tsconfig.json shared/tsconfig.build.json ./shared/
COPY shared/contracts/ ./shared/contracts/
COPY shared/utils/ ./shared/utils/
COPY shared/fixtures/ ./shared/fixtures/
COPY backend/tsconfig.json ./backend/
COPY backend/src/ ./backend/src/
COPY backend/migrations/ ./backend/migrations/

RUN pnpm --filter @aus/shared build \
 && pnpm --filter @aus/backend build

FROM build-base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter @aus/shared... --filter @aus/backend...

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0

# Patch OS packages and strip npm/npx/corepack to reduce runtime attack surface
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/lib/node_modules/corepack /usr/local/bin/corepack \
 && mkdir -p /app/shared /app/backend /var/lib/aus/uploads \
 && chown -R node:node /app /var/lib/aus \
 && chmod 0700 /var/lib/aus/uploads

WORKDIR /app

COPY --from=prod-deps --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=prod-deps --chown=node:node /app/node_modules/ ./node_modules/
COPY --from=prod-deps --chown=node:node /app/shared/package.json ./shared/
COPY --from=prod-deps --chown=node:node /app/shared/node_modules/ ./shared/node_modules/
COPY --from=builder   --chown=node:node /app/shared/dist/ ./shared/dist/
COPY --from=prod-deps --chown=node:node /app/backend/package.json ./backend/
COPY --from=prod-deps --chown=node:node /app/backend/node_modules/ ./backend/node_modules/
COPY --from=builder   --chown=node:node /app/backend/dist/ ./backend/dist/
COPY --from=builder   --chown=node:node /app/backend/migrations/ ./backend/migrations/

WORKDIR /app/backend
USER node
STOPSIGNAL SIGTERM

EXPOSE 3001 3002

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "const p=process.env.HEALTH_PORT||process.env.CUSTOMER_API_PORT||'3001';fetch('http://127.0.0.1:'+p+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/customer/server.js"]
