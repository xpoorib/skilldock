# ---------------------------------------------------------------------------
# SkillDock — production image (multi-stage, non-root, distroless-style)
# ---------------------------------------------------------------------------
FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /app

# ---------------------------------------------------------------------------
# Stage 1: fetch dependencies (cached layer)
# ---------------------------------------------------------------------------
FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/mcp-server/package.json apps/mcp-server/
COPY apps/api/package.json apps/api/
COPY packages/security/package.json packages/security/
COPY packages/skill-core/package.json packages/skill-core/
COPY packages/database/package.json packages/database/
COPY packages/github-importer/package.json packages/github-importer/
COPY packages/auth/package.json packages/auth/
COPY packages/skill-manager/package.json packages/skill-manager/
RUN pnpm fetch

# ---------------------------------------------------------------------------
# Stage 2: build all workspace packages
# ---------------------------------------------------------------------------
FROM base AS build
COPY --from=deps /root/.local/share/pnpm/store /root/.local/share/pnpm/store
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY apps/ apps/
COPY packages/ packages/
COPY registry/ registry/
RUN pnpm install --frozen-lockfile --offline
# Prisma client generation (schema engine downloads from binaries.prisma.sh).
ENV DATABASE_URL="postgresql://placeholder:5432/placeholder"
RUN pnpm --filter @skilldock/database exec prisma generate \
  && pnpm -r build

# Prune to production dependencies only.
RUN pnpm --filter @skilldock/mcp-server --filter @skilldock/api deploy /out \
  --prod --legacy /out/node_modules/.prisma 2>/dev/null || pnpm --filter @skilldock/mcp-server --filter @skilldock/api deploy /out --prod

# ---------------------------------------------------------------------------
# Stage 3: runtime
# ---------------------------------------------------------------------------
FROM node:22-alpine AS runtime
RUN apk add --no-cache libc6-compat tini
ENV NODE_ENV=production
WORKDIR /app
# Prisma client + generated output + all runtime deps.
COPY --from=build /out /app
# Registry seed data and Prisma migrations are needed at runtime.
COPY --from=build /app/registry /app/registry
COPY --from=build /app/packages/database/prisma /app/packages/database/prisma
RUN addgroup -S skilldock && adduser -S skilldock -G skilldock \
  && mkdir -p /data/blobs && chown -R skilldock:skilldock /data /app
USER skilldock
EXPOSE 8080
VOLUME ["/data/blobs"]
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "apps/mcp-server/dist/index.js"]
