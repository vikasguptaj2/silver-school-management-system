# Controlled Cleanup Report (Phase 00)

> **Status:** **PROPOSED — PENDING USER APPROVAL AT PHASE 00 GATE**
> No files have been deleted yet. Every removal candidate below was checked for imports, scripts, build hooks, and runtime references before proposal.

---

## 1. Safety Verification Method

Before proposing removal of any file or code block:
- Verified whether any `package.json` script, `tsconfig.json`, `next.config.ts`, `docker-compose.yml`, or source `import` references the target.
- Verified whether any legacy server (`apps/api`) still backs active UI routes (`apps/web/src/lib/api.ts`) so nothing breaks prematurely.

---

## 2. Candidate Removals — Batch A (Safe Boilerplate & Mock Cleanups — Phase 01)

| Target | Category | Reference Check | Proposed Action | Risk |
|---|---|---|---|---|
| `apps/web/README.md` | Unused Boilerplate | Default `create-next-app` README (`100%` generic; superseded by root `README.md` and `docs/`) | Remove after Git checkpoint | None |
| `apps/web/CLAUDE.md` | Redundant Pointer | Single-line `@AGENTS.md` pointer alongside `apps/web/AGENTS.md`; confirm not referenced by scripts | Remove after verifying `AGENTS.md` stands alone (or keep if user tooling reads it) | Minimal |
| Silent Unsplash URL fallback in `apps/api/src/integrations/cloudinary/cloudinary.service.ts` & `blob:` URL fallback in `apps/web/src/app/admission/page.tsx:214-226` | Dangerous Mock / Fallback | Masks unconfigured storage and persists broken URLs in production DB | Replace with explicit validation error / authenticated signed test upload flow in Phase 02 | Low (improves correctness) |
| Hardcoded demo passwords & prefilled admin credentials in `apps/web/src/app/login/page.tsx:13-32` | Security Hazard | Client JS bundle exposes admin login defaults | Remove in Phase 02 alongside SSR cookie login & optional clearly gated non-prod helper | None |

---

## 3. Candidate Removals — Batch B (VPS Infrastructure Files — Needs User Confirmation)

| Target | Category | Reference Check | Recommendation |
|---|---|---|---|
| `nginx/sdicusasa.conf` | VPS Reverse Proxy Config | Referenced by deployment docs (`docs/PRODUCTION_DEPLOYMENT.md`), unused in localhost/Supabase + Next.js deployment | Archive or remove once deployment target is finalized (Phase 01/07) |
| `docker/api.Dockerfile` | Separate API Container Build | Paired with `docker-compose.yml` for VPS `api` service | Keep local Postgres service in `docker-compose.yml` for localhost testing; remove container build files only after confirming VPS Docker deployment is retired |
| `docker/web.Dockerfile` | Standalone Web Container Build | Paired with `docker-compose.yml` | Same as above — evaluate at Phase 00/01 gate with user |

---

## 4. Deferred Removals (MUST RETAIN Until Parity Verified)

| Target | Reason Retained Now | Retirement Trigger |
|---|---|---|
| `apps/api/**` | Currently serves all `/api/v1/*` portal & public requests proxied by `apps/web/next.config.ts` | Retire ONLY after all routes are migrated to Next.js BFF Route Handlers / Server Actions, parity tests pass, and `next.config.ts` rewrite is retired (Phase 06–07). |
| Existing `packages/database/drizzle/migrations/0000_burly_swarm.sql` | Baseline schema history snapshot | Retain as historical migration baseline or cleanly supersede with stamped canonical Supabase SQL migration chain after ADR-001 approval. |
