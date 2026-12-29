# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# 1. Install dependencies
FROM base AS deps
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
RUN npm ci

# 2. Build Next.js standalone bundle
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NODE_ENV=production
# Safe placeholder values only for build-time static analysis (no real secrets in image layers)
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build
ENV REDIS_URL=redis://127.0.0.1:6379
ENV NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=build-placeholder-key-replaced-at-runtime
RUN npm run build

# 3. Migration & admin bootstrap runner (has drizzle-kit + tsx)
FROM base AS migrator
COPY --from=deps /app/node_modules ./node_modules
COPY package.json drizzle.config.ts tsconfig.json ./
COPY src/db ./src/db
COPY src/lib/password.ts ./src/lib/password.ts
COPY src/lib/schemas.ts ./src/lib/schemas.ts
CMD ["sh", "-c", "npx drizzle-kit migrate && npx tsx src/db/bootstrap-admin.ts"]

# 4. Minimal production runtime
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health/ready || exit 1

CMD ["node", "server.js"]

# 5. Minimal isolated backup runner (preinstalls openssl at build time for offline backend network)
FROM postgres:16-alpine AS backup
RUN apk add --no-cache openssl
