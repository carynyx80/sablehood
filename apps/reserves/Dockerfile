# syntax=docker/dockerfile:1
# Railway service "reserves". Build context: the REPOSITORY ROOT (Railway root directory = repo root),
# Dockerfile path: apps/reserves/Dockerfile. Only this app and the workspace packages it depends on are
# installed and built (pnpm filter "@sablehold/reserves...").
FROM node:22-bookworm-slim
ENV NODE_ENV=production PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --prod=false --filter "@sablehold/reserves..." \
 && pnpm --filter "@sablehold/reserves..." run --if-present build
USER node
EXPOSE 8080
CMD ["node", "apps/reserves/dist/main.js"]
