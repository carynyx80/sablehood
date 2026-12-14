# syntax=docker/dockerfile:1
# Railway service "btc-watcher". Build context: the REPOSITORY ROOT (Railway root directory = repo root),
# Dockerfile path: apps/btc-watcher/Dockerfile. Only this app and the workspace packages it depends on are
# installed and built (pnpm filter "@sablehold/btc-watcher...").
FROM node:22-bookworm-slim
ENV NODE_ENV=production PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --prod=false --filter "@sablehold/btc-watcher..." \
 && pnpm --filter "@sablehold/btc-watcher..." run --if-present build
USER node
EXPOSE 8080
CMD ["node", "apps/btc-watcher/dist/main.js"]
