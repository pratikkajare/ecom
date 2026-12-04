FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
ARG APP
RUN test -n "$APP" && pnpm --filter "$APP" build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 COREPACK_HOME=/opt/corepack
ARG APP
ENV ECOM_APP=$APP HOST=0.0.0.0
RUN corepack enable && corepack install --global pnpm@10.17.1 && chmod -R a+rX /opt/corepack
COPY --from=build --chown=node:node /app /app
USER node
ENTRYPOINT ["sh", "/app/scripts/container-start.sh"]
