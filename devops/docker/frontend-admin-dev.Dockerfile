# syntax=docker/dockerfile:1.7
# Alpha Universal Sneakers — Admin / Manager / Developer Operations SPA (ops.*)
ARG NODE_IMAGE=node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.29-alpine@sha256:0c79d56aee561a1d81c63f00eee5fb5fe29279560cdc55e91425133104c7fbe6
ARG PNPM_VERSION=12.30.1

FROM ${NODE_IMAGE} AS builder
ARG PNPM_VERSION
ARG VITE_OPS_API_BASE_URL=/api/ops
ARG VITE_APP_ENV=production
ARG VITE_MAP_TILE_URL=https://tile.openstreetmap.org/{z}/{x}/{y}.png

ENV VITE_USE_MOCKS=false \
    VITE_OPS_API_BASE_URL=${VITE_OPS_API_BASE_URL} \
    VITE_APP_ENV=${VITE_APP_ENV} \
    VITE_MAP_TILE_URL=${VITE_MAP_TILE_URL}

WORKDIR /app
RUN apk upgrade --no-cache \
 && npm install --no-audit --no-fund -g "pnpm@${PNPM_VERSION}"

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
RUN pnpm install --frozen-lockfile --filter @aus/shared... --filter @aus/frontend...

COPY shared/tsconfig.json shared/tsconfig.build.json ./shared/
COPY shared/contracts/ ./shared/contracts/
COPY shared/utils/ ./shared/utils/
COPY shared/fixtures/ ./shared/fixtures/
COPY frontend/tsconfig.json frontend/vite.admin-dev.config.ts ./frontend/
COPY frontend/public/admin-dev/ ./frontend/public/admin-dev/
COPY frontend/src/common/ ./frontend/src/common/
COPY frontend/src/admin-dev/ ./frontend/src/admin-dev/

RUN pnpm --filter @aus/shared build \
 && pnpm --filter @aus/frontend build:admin

FROM ${NGINX_IMAGE} AS runtime
USER root
RUN apk upgrade --no-cache \
 && rm -rf /usr/share/nginx/html/*
COPY --chown=101:101 devops/docker/nginx-spa.conf /etc/nginx/nginx.conf
COPY --from=builder --chown=101:101 /app/frontend/dist/admin-dev/ /usr/share/nginx/html/

USER 101:101
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
