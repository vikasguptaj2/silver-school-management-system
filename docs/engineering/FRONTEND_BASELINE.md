# Frontend Baseline & Visual Preservation Inventory (Phase 00)

> **Preservation Mandate:** Retain the exact existing public website and portal visual design, layouts, CSS variables, typography, animations, and authorized visual assets. New modules must strictly inherit this visual system.

---

## 1. Visual System & Layout Inventory (`apps/web/src/`)

### Core Styling & Configuration
- **Global Styles:** `apps/web/src/app/globals.css`
- **Root Layout & Fonts:** `apps/web/src/app/layout.tsx`
- **UI Configuration:** `apps/web/components.json`
- **Brand & Site Defaults:** `apps/web/src/config/site.ts`, `apps/web/src/hooks/useSiteConfig.ts`
  - **Defect Found:** `apps/web/src/config/site.ts:349-354` has typo `seniorSecondary: '/images/higer-secondary.png'` (while line 270 and file `apps/web/public/images/higher-secondary.png` use `/images/higher-secondary.png`).
  - **Multi-School Readiness Note:** School identity constants in `site.ts` / `about/page.tsx:197` / `student/results/page.tsx:59` must become DB-driven (`school_settings`) with `siteConfig` retained strictly as fallback defaults, and any former-client identifiers must be safely replaceable via configuration.

### Layout Shells & Public Components (`apps/web/src/components/`)
- `components/layouts/Navbar.tsx` — Public header & navigation
- `components/layouts/Footer.tsx` — Public footer
- `components/layouts/PortalLayout.tsx` — Authenticated shell wrapping Admin, Teacher, Student (and future Parent) portals
- `components/layouts/PortalSidebar.tsx` — Role-scoped portal navigation sidebar
- `components/layouts/PortalHeader.tsx` — Portal top bar (user badge, academic session display, notifications, logout)
- `components/public/AcademicsCurriculumList.tsx` — Academics page curriculum renderer
- `components/public/SchoolLogo.tsx` — Brand crest component
- `components/public/WebsiteIntro.tsx` — Intro/hero animation component

### Reusable UI Primitives (`apps/web/src/components/ui/`)
- `Button.tsx`
- `Badge.tsx`
- `Card.tsx`
- `Input.tsx`
- `Select.tsx`
- `Modal.tsx`
- `StatCard.tsx`

### Static Public Visual Assets (`apps/web/public/`)
- `apps/web/public/images/` (includes `higher-secondary.png` and campus/public imagery)
- `apps/web/public/logo/` (school emblem/logo assets)

---

## 2. Complete Route & Page Inventory (`apps/web/src/app/`)

| Route Group | Routes Inspected | Visual Baseline Status |
|---|---|---|
| **Public Website** | `/`, `/about`, `/academics`, `/campus`, `/gallery`, `/notices`, `/admission`, `/contact`, `/login` | Screenshots to be captured on localhost prior to any edits |
| **Admin Portal** | `/admin`, `/admin/admissions`, `/admin/students`, `/admin/teachers`, `/admin/classes`, `/admin/attendance`, `/admin/fees`, `/admin/results`, `/admin/settings`, `/admin/curriculum`, `/admin/gallery`, `/admin/notices` | Screenshots to be captured after local DB seed/login |
| **Teacher Portal** | `/teacher`, `/teacher/attendance`, `/teacher/classes`, `/teacher/results`, `/teacher/students` | Screenshots to be captured after local DB seed/login |
| **Student Portal** | `/student`, `/student/attendance`, `/student/fees`, `/student/notices`, `/student/results` | Screenshots to be captured after local DB seed/login |

---

## 3. Frontend Bugs & Switching Deficiencies Identified

1. **Silent Error Masking (`student/page.tsx:31-33`, `student/fees/page.tsx:64-67`):** `catch(() => ({ data: null }))` causes the UI to display `"Up to date"` / `"Fee account cleared"` / `"No fee dues recorded / All academic fee accounts are clear"` when requests fail.
2. **Wrong Notice Endpoint (`student/notices/page.tsx:18`):** Calls `api.notices.getPublic` instead of authenticated `api.notices.list`.
3. **Unentered Marks Default to Zero (`teacher/results/page.tsx:148`):** Leaving a student mark blank submits `0` (Grade `E`) instead of omitting/preserving absent/ungraded status.
4. **Table Column Span Mismatch (`teacher/students/page.tsx:147,154`):** Uses `colSpan={5}` on a 6-column table.
5. **Hardcoded Login Credentials (`login/page.tsx:13-32`):** Pre-fills admin credentials and embeds demo passwords in client bundle.
6. **`localStorage` Persistence Mismatches:**
   - Auth JWT (`sms_auth_token` in `lib/api.ts:56-59` & `hooks/useAuth.ts:45-100`) never verified via `/auth/me` on mount; must migrate to HttpOnly SSR session cookies.
   - `admin/settings` and `admin/curriculum` persist only to `localStorage` (`sdic_school_settings`, `sdic_curriculum`).
7. **Missing Session/Context Switching Controls (`docs/02_SESSION_SWITCHING_AND_UI.md`):**
   - No `AbortController` or generation token on async queries when switching `academicSessionId`, class/section, or user role.
   - No fail-closed cache reset on logout/re-login between accounts.

---

## 4. Phase 00 Baseline Screenshot Capture Plan (Mandatory Before Code Changes)

All public routes (and authenticated portals once local PostgreSQL is started) will be captured on `http://localhost:3000` at three viewports per `docs/02_SESSION_SWITCHING_AND_UI.md`:
- **Desktop:** `1440x900`
- **Tablet:** `768x1024`
- **Mobile:** `390x844`

Target local output folder: `docs/engineering/baseline-screenshots/` (or scratch review archive during capture).
**Execution Status:** **Pending** — requires user to start `pnpm --filter web dev` on `http://localhost:3000` after `pnpm install --frozen-lockfile`.
