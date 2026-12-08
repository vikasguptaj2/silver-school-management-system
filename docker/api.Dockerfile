# Build context MUST be the monorepo root (see docker-compose.yml: context: .)
#   docker build -f docker/api.Dockerfile -t sdicusasa-api .
#
# Assumes pnpm workspaces (the "workspace:*" protocol in your package.json
# implies pnpm or yarn berry — swap the install/run commands below if you're
# actually on yarn or npm).

FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

# ---- install + build ----
# Copies the whole repo rather than hand-picking package.json files per
# workspace. Slightly worse layer caching, much more robust when we don't
# have full visibility into your packages/ layout — tighten this later
# once the deploy is working end to end.
FROM base AS builder
RUN apk add --no-cache build-base python3
ENV CI=true
COPY . .
RUN pnpm install --frozen-lockfile
# pnpm's "..." suffix builds api's workspace dependencies (your
# @sdicusasa/shared and @sdicusasa/database packages) first, in the correct
# order, then api itself. Requires each of those packages to have its own
# "build" script — a standard convention, but confirm it matches yours.
RUN pnpm --filter api... run build

# ---- runtime ----
FROM node:22-alpine AS runner
RUN corepack enable
WORKDIR /app
ENV NODE_ENV=production

# Same base image (node:22-alpine) in both stages on purpose: bcrypt ships
# a native addon, and building it on one libc (e.g. glibc) then running on
# another (musl/alpine) is a classic "works on my machine" Docker failure.
# Keeping build + runtime on the same alpine base avoids that entirely.
COPY --from=builder /app ./

RUN addgroup -S nodegrp && adduser -S nodeusr -G nodegrp && chown -R nodeusr:nodegrp /app
USER nodeusr

# Match this to env.PORT's actual default in apps/api/src/config/env.ts
ENV PORT=5000
EXPOSE 5000

CMD ["node", "apps/api/dist/server.js"]
