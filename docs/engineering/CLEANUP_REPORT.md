# Controlled Infrastructure Cleanup & Legacy Cutover Report

> **Target Architecture:** Next.js App Router Modular Monolith (`apps/web`) + Shared Contracts (`packages/shared`) + Supabase PostgreSQL & Auth (`supabase/`) + Cloudinary + Razorpay UPI + Vercel Primary (+ Optional Nginx Self-Hosting).

---

## 1. Completed Code, Config & Dependency Cleanups

### Authentication & Dependency Simplification
- **Removed native `bcrypt` & `@types/bcrypt` dependency** from `apps/web/package.json`, `pnpm-workspace.yaml` (`allowBuilds`), and `apps/web/next.config.ts` (`serverExternalPackages`).
- Refactored `apps/web/src/server/auth/auth.service.ts` and `apps/web/src/server/modules/admissions/admissions.service.ts`:
  - When Supabase Auth is configured (`isSupabaseAuthConfigured()`), login verification, password change (`signInWithPassword` + `admin.auth.admin.updateUserById`), and account provisioning (`admin.auth.admin.createUser`) delegate exclusively to Supabase Auth APIs without directly touching internal `auth.users` password hashes.
  - When running against an isolated local Postgres instance without GoTrue (`!isSupabaseAuthConfigured()`), password verification and hashing use PostgreSQL's built-in `pgcrypto` extension (`crypt(..., encrypted_password)` / `gen_salt('bf', 10)`), removing native C++ build dependencies on Windows and Vercel.
- Fixed a schema column bug in `getAdmissionDetailForAdmin` (`admissions.service.ts`): `ad.verified_status` -> `ad.verification_status`.
- Previously removed `localStorage` plaintext JWT storage, hardcoded login credentials/demo arrays, and legacy Fastify `/api/v1/*` rewrites (`next.config.ts`).

### Environment, Scripts, Git & Hosting Simplification
- Cleaned `.env.example`: removed obsolete `INTERNAL_API_URL=http://127.0.0.1:5000` Fastify fallback and clarified public vs server-only Supabase/Cloudinary/Razorpay configuration for Dockerless hosted Supabase dev & local testing.
- Cleaned root `package.json`: removed legacy Fastify & Drizzle scripts (`dev:api`, `build:api`, `db:generate`, `db:push`, `db:reset`, `db:migrate`, `db:seed`, `db:init-admin`), added `test:integration`, `db:supabase-push`, `db:supabase-status`, `db:types`, and `verify:release`, and constrained `build:packages` to `@sdicusasa/shared`.
- Cleaned `.gitignore`: removed obsolete `!packages/database/drizzle/migrations/*.sql` rule.
- Cleaned `scripts/backup-db.ts` and `scripts/restore-db.ts`: removed hardcoded `sdicusasa-postgres` Docker container assumptions and added an explicit safety block preventing accidental restore overwrites onto `*.supabase.co`.

### Optional Self-Hosted Nginx & Documentation Cleanup
- Added `deploy/nginx/school-management.conf.example` and `deploy/nginx/README.md` proxying solely to Next.js standalone on `127.0.0.1:3000`, removing former-client domains (`sdicusasa.edu.in`), hardcoded cert paths, and retired Fastify port `5000` proxies, while keeping Razorpay raw webhook body integrity and `/api/` non-cacheability.
- Added `supabase/tests/rls_and_invariants.sql` for rolled-back RLS multi-tenant SQL assertions.
- Rewrote `README.md`, `docs/deployment.md`, and `docs/PRODUCTION_DEPLOYMENT.md` to reflect Next.js + Supabase + Vercel (+ optional Nginx) workflows with no hardcoded demo credentials or Docker Compose prerequisites.

---

## 2. Retired Legacy Files & Directories (Awaiting Physical Removal via User PowerShell)

All code, script, workspace, and deployment references to these obsolete artifacts have been eliminated. Delete them cleanly via the PowerShell command provided in the final handoff (not deleted directly by the assistant per the user's no-command-execution rule):

| Path | Replacement / Reason for Removal |
|---|---|
| `apps/api/` | Retired Fastify 5 backend (`port 5000`, custom `@fastify/jwt`) — 100% replaced by Next.js Route Handlers (`apps/web/src/app/api/*`) and server domain modules (`apps/web/src/server/*`) |
| `packages/database/` | Retired Drizzle ORM package & competing schema history — replaced by canonical `supabase/migrations/202612080001..0003.sql` and transactional `pg` pool (`apps/web/src/server/db/pool.ts`) |
| `docker-compose.yml`, `.dockerignore`, `docker/` (`api.Dockerfile`, `web.Dockerfile`) | Obsolete container orchestration; ordinary dev uses hosted Supabase without Docker, and production deploys via Vercel (with optional Node standalone + Nginx) |
| `nginx/` (`nginx/sdicusasa.conf`) | Replaced by generic, template-safe `deploy/nginx/school-management.conf.example` and `deploy/nginx/README.md` |
| `scripts/init-admin.ts`, `scripts/reset-db.ts`, `scripts/seed-db.ts` | Legacy wrappers importing retired `packages/database/*` — replaced by `supabase/migrations/*`, `supabase/seed.sql`, `scripts/setup-local-db.mjs`, and `scripts/verify-local-db.mjs` |
| `apps/web/README.md` | Generic `create-next-app` boilerplate superseded by root `README.md` |

*(Note: `apps/web/AGENTS.md` and `supabase/config.toml` are intentionally preserved per Next.js generated rules and optional local Supabase CLI support.)*

---

## 3. Retained Transitional Dependencies & Rationale

- `apps/web/src/server/db/pool.ts` (`pg`) & HMAC `sms_session` HTTP-only cookies alongside Supabase Auth (`@supabase/ssr`, `@supabase/supabase-js`):
  - **Why retained:** Provides transactional multi-step SQL integrity (`BEGIN ... SELECT ... FOR UPDATE`, atomic allocations, `withRlsTransaction` role switching) across both hosted Supabase PostgreSQL and offline local PostgreSQL (`pgcrypto` + `local_postgres_init.sql`) without breaking local CI verification or custom multi-identifier login (`admission_number`, `employee_code`, `staff_code`, email) and instant multi-role switching (`user_sessions`).
- `@base-ui/react`: Preserved in `apps/web/package.json` alongside shadcn configuration (`apps/web/components.json`) to avoid destabilizing UI primitives.

---

## 4. Verification Status

- File edits and configuration cleanups are written to the workspace; **runtime execution (`pnpm install`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`) is pending manual execution by the user** per the user's command-execution rule.
