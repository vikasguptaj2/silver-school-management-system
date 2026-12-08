# Retain / Modify / Add / Remove Matrix (Phase 00)

> Defines exact preservation, modification, expansion, and controlled removal boundaries across the existing codebase.

---

## 1. RETAIN (Strict Preservation)

| Path / Asset | Reason |
|---|---|
| `apps/web/src/app/globals.css`, `layout.tsx`, `components.json` | Core visual design system, fonts, color tokens, animations, and responsive spacing rules. |
| `apps/web/src/components/ui/{Button,Badge,Card,Input,Select,Modal,StatCard}.tsx` | Reusable primitive components defining the visual interface. |
| `apps/web/src/components/layouts/{Navbar,Footer,PortalLayout,PortalSidebar,PortalHeader}.tsx` | Exact public & portal layout shells (only add dynamic/session controls, parent nav entry, and safe error boundaries without redesign). |
| `apps/web/src/components/public/{AcademicsCurriculumList,SchoolLogo,WebsiteIntro}.tsx` | Existing public website layout components. |
| `apps/web/public/images/*`, `apps/web/public/logo/*` | Existing visual assets (verify branding configurability so school names/logos swap via `school_settings`). |
| `packages/shared/src/utils/academic-session.ts` & `.test.ts` | Existing verified session utilities. |
| `packages/shared/src/constants/*` | Base role, status, and class definitions (extend without breaking canonical semantics). |
| `apps/api/**` *(retained temporarily during transition)* | **Do NOT delete `apps/api` during Phase 00!** Retain until Next.js modular monolith handlers + verified parity tests replace every active endpoint safely. |

---

## 2. MODIFY (Refactor & Harden)

| Path / Area | Required Changes |
|---|---|
| `packages/database/src/schema/*` & migrations | Introduce canonical multi-school schema (`schools`, `school_settings`, `school_memberships`, `login_identifiers`, `guardians`, `student_guardians`, `sections`, `student_enrollments`, `enrollment_events`, `promotion_batches`, integer-paise fees, Razorpay orders/webhooks, `media_assets`, `audit_logs`, `outbox_events`, `background_jobs`, PostgreSQL RLS policies). |
| `packages/shared/src/validation/*` & `constants/*` | Add integer-paise schemas, standard SMS 2.0 error envelope/codes (`docs/03_ERRORS_AND_OBSERVABILITY.md`), parent role, promotion/timetable/homework/certificate/contact schemas. |
| `apps/web/src/hooks/useAuth.ts`, `lib/api.ts`, `app/login/page.tsx` | Replace `localStorage` JWT + prefilled credentials with HttpOnly SSR cookie auth (`@supabase/ssr`), server-verified `/auth/me`, `AbortController`, generation guards, and clean cache reset on session/account changes. |
| `apps/web/src/hooks/useSiteConfig.ts`, `admin/settings/page.tsx`, `admin/curriculum/page.tsx` | Back by PostgreSQL (`school_settings` & `curriculum_items`), removing `localStorage`-only persistence. |
| `apps/web/src/app/contact/page.tsx` | Wire form submit handler to backend `contact_inquiries` persistence + admin inbox. |
| `apps/web/src/app/admission/page.tsx` & `admin/admissions/page.tsx` | Remove ephemeral `blob:` URL fallback, enforce throttled upload policy, view private media via short-lived signed URLs, and trigger atomic admission provisioning on approve. |
| `apps/web/src/app/admin/*`, `teacher/*`, `student/*` | Fix error masking (`student/page.tsx`, `student/fees/page.tsx`), student notices filter, teacher blank-mark zeroing bug, `colSpan` typo, hardcoded fallbacks, and `site.ts` `/images/higer-secondary.png` typo. |
| `apps/api/src/integrations/cloudinary/*` & `email/*` | Eliminate silent Unsplash mock URLs; replace `console.log` email stub with `outbox_events` / configurable email adapter. |
| `docker-compose.yml` & `.env.example` | Adapt local localhost PostgreSQL dev compose + clean env documentation without touching any existing remote Supabase DB. |

---

## 3. ADD (New SMS 2.0 Capabilities)

| Component / Feature | Location / Layer | Notes |
|---|---|---|
| **ADR Decision Log & Engineering Docs** | `docs/engineering/*` | Audit baseline, security register, bug tracker, ADRs (`ADR-001`..`ADR-005`). |
| **Canonical SQL Schema + RLS Migration Suite** | `supabase/migrations/` & `packages/database/` | Supabase Auth + RLS + constraints + triggers + partial unique indexes + seed (`School A` & `School B`). |
| **Parent / Guardian Portal** | `apps/web/src/app/parent/*` | Child switcher (`SW-09..12`), attendance, marks, fees/UPI payment, notices, using `PortalLayout` design system. |
| **Promotion Engine** | Admin portal + service/SQL transaction | Eligibility preview, holdback/repeat overrides, roll-number assignment, idempotent commit, safe rollback. |
| **Timetable, Homework, Certificates, Bulk Import** | Admin/Teacher/Student/Parent + BFF | Built using existing `Card`, `Modal`, `Table`, `Input`, `Button`, `Badge` UI primitives. |
| **Razorpay UPI Integration (Test Mode)** | Checkout modal + order route + `/api/webhooks/razorpay` | Integer paise, due-reservation concurrency lock, raw-body HMAC signature verification, idempotent webhook ledger, reconciliation, refunds/reversals. |
| **Observability, Audit & Automated Tests** | Vitest unit/integration + Playwright E2E + RLS tests | Covers `AUTH-01..15`, `ADM-01..07`, `ACAD-01..09`, `ATT-01..04`, `EXAM-01..03`, `PAY-01..22`, `SW-01..24`, `MEDIA-01..06`, visual baselines. |

---

## 4. REMOVE (Controlled Cleanup — Pending Phase 00 Gate Approval)

*See [`CLEANUP_REPORT.md`](./CLEANUP_REPORT.md) for full dependency checks prior to removal.*
- `apps/web/README.md` (default `create-next-app` boilerplate)
- `apps/web/CLAUDE.md` (1-line duplicate `@AGENTS.md` pointer, verify no tooling dependency before removal)
- `nginx/sdicusasa.conf`, `docker/api.Dockerfile`, `docker/web.Dockerfile` *(candidate removal if VPS Nginx/separate API container architecture is retired per ADR-002; confirm with user at Phase 00 gate)*
- Unsplash mock URL fallback inside `cloudinary.service.ts` and client demo credential defaults inside `apps/web/src/app/login/page.tsx`
- Legacy Fastify `apps/api` *(**Deferred Removal** — keep until Phase 06/07 parity verification passes 100%)*.
