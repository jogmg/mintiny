# syntax=docker/dockerfile:1

# One shared build for every Mintiny service. Each service target below is the
# same image with a different command, so Docker reuses the install and build
# layers instead of building the monorepo five times.

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /app

# Install dependencies from the lockfile before copying source so edits do not
# invalidate the dependency layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY apps/worker/package.json ./apps/worker/
COPY apps/discord/package.json ./apps/discord/
COPY apps/telegram/package.json ./apps/telegram/
COPY packages/adapters/package.json ./packages/adapters/
COPY packages/chains/package.json ./packages/chains/
COPY packages/channel-kit/package.json ./packages/channel-kit/
COPY packages/config/package.json ./packages/config/
COPY packages/core/package.json ./packages/core/
COPY packages/db/package.json ./packages/db/
COPY packages/events/package.json ./packages/events/
COPY packages/ui/package.json ./packages/ui/
COPY packages/vault/package.json ./packages/vault/
RUN pnpm install --frozen-lockfile

FROM base AS build
# NEXT_PUBLIC_* values are inlined by the Next.js build. Pass them as build
# args from Docker Compose; they are not secrets.
ARG NEXT_PUBLIC_ORIGIN=http://localhost:3000
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_WS_URL=ws://localhost:4000/ws
ENV NEXT_PUBLIC_ORIGIN=$NEXT_PUBLIC_ORIGIN
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL

COPY tsconfig.base.json turbo.json ./
COPY apps ./apps
COPY packages ./packages
RUN pnpm build

FROM build AS api
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "apps/api/dist/main.js"]

FROM build AS web
ENV NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "--filter", "@mintiny/web", "start"]

FROM build AS worker
ENV NODE_ENV=production
CMD ["node", "apps/worker/dist/main.js"]

FROM build AS discord
ENV NODE_ENV=production
CMD ["node", "apps/discord/dist/main.js"]

FROM build AS telegram
ENV NODE_ENV=production
CMD ["node", "apps/telegram/dist/main.js"]
