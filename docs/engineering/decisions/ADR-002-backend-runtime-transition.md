# ADR-002: Transition from Dual Fastify API (`apps/api`) to Next.js App Router Modular Monolith (`apps/web`)

- **Status:** Proposed (Phase 00)
- **Date:** 2026-12-08
- **Decision Drivers:** `docs/00_MASTER_BLUEPRINT.md`, `apps/web/next.config.ts`, `apps/web/src/lib/api.ts`, avoiding mid-migration breakage.

## Context

Currently `apps/web` calls `/api/v1/*` which `next.config.ts` proxies to `apps/api` (`http://api:5000` by default in Docker). Maintaining two separate TypeScript runtimes duplicates validation, auth middleware, logging, and deployment complexity, whereas the target SMS 2.0 blueprint designates a Next.js App Router modular monolith backed by Supabase Auth & PostgreSQL.

## Decision

1. **Strangler-Fig Transition (Do Not Delete `apps/api` in Phase 00):** Keep `apps/api` intact initially so existing pages continue functioning during baseline verification.
2. **Domain-by-Domain Migration into `apps/web` Route Handlers & Server Modules:** Move each domain (`auth`, `school-settings`, `admissions`, `students`, `enrollments`, `promotions`, `attendance`, `results`, `fees/payments`, `notices`, `events`, `gallery`, `media`, `contact`, `parent`) behind Next.js App Router `/api/v1/*` and `/api/webhooks/razorpay` handlers sharing `@sdic/shared` Zod contracts and domain services.
3. **Decommission `apps/api` Only After Full Parity:** Remove `apps/api` and the proxy rewrite in `next.config.ts` only in Phase 07/08 after every frontend consumer and automated test passes against the Next.js modular monolith.

## Consequences

- Zero big-bang outage while hardening auth, sessions, and schema.
- Final deployment ships a single cohesive Next.js runtime with unified HttpOnly cookie auth, SSR, and webhooks.
