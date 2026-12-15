# syntax=docker/dockerfile:1
# Railway service "api". Build context: the REPOSITORY ROOT (Railway root directory = repo root),
# Dockerfile path: apps/api/Dockerfile. Only this app and the workspace packages it depends on are
# installed and built (pnpm filter "@sablehood/api...").
FROM node:22-bookworm-slim
ENV NODE_ENV=production PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --prod=false --filter "@sablehood/api..." \
 && pnpm --filter "@sablehood/api..." run --if-present build
USER node
EXPOSE 8080
CMD ["node", "apps/api/dist/main.js"]
