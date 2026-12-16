# syntax=docker/dockerfile:1
# Railway service "web" (the website). Build context: the REPOSITORY ROOT; Dockerfile path: apps/web/Dockerfile.
# NEXT_PUBLIC_* values are compiled into the client bundle, so Railway passes them in as build args.
FROM node:22-bookworm-slim
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_STAGE
ARG NEXT_PUBLIC_CHAIN_ID
ARG NEXT_PUBLIC_RPC_PRIMARY
ARG NEXT_PUBLIC_RPC_SECONDARY
ARG NEXT_PUBLIC_ETH_MAINNET_RPC
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
ARG NEXT_PUBLIC_BTC_NETWORK
ARG NEXT_PUBLIC_BTC_EXPLORERS
ARG NEXT_PUBLIC_TOKEN_ADDRESS
ENV NODE_ENV=production PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --prod=false --filter "@sablehood/web..." \
 && pnpm --filter "@sablehood/web" run build \
 && chown -R node:node /repo/apps/web/.next
USER node
EXPOSE 8080
WORKDIR /repo/apps/web
CMD ["sh", "-c", "exec node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-8080}"]
