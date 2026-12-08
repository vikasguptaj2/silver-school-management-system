# Build context MUST be the monorepo root (see docker-compose.yml: context: .)
#   docker build -f docker/web.Dockerfile -t sdicusasa-web .
#
# Requires "output: 'standalone'" in apps/web/next.config.ts — see the note
# at the bottom of this file for the one-line change needed there.

FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

FROM base AS builder
RUN apk add --no-cache build-base python3
ENV CI=true
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter web... run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S nodegrp && adduser -S nodeusr -G nodegrp

# Standalone output preserves the monorepo path structure, so the server
# entrypoint lands at apps/web/server.js relative to the standalone root.
COPY --from=builder /app/apps/web/public ./apps/web/public
COPY --from=builder --chown=nodeusr:nodegrp /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nodeusr:nodegrp /app/apps/web/.next/static ./apps/web/.next/static

USER nodeusr
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
EXPOSE 3000

CMD ["node", "apps/web/server.js"]

# ---
# Required change in apps/web/next.config.ts — add output: 'standalone':
#
#   const nextConfig: NextConfig = {
#     output: 'standalone',
#     transpilePackages: ['@sdicusasa/shared'],
#     ...
#   };
#
# Without it, .next/standalone won't exist and this build will fail on the
# COPY steps above.



