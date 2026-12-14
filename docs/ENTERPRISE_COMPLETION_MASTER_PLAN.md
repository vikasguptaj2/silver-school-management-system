# SILVER School ERP
## Enterprise Product Completion & Release Master Plan

**Baseline:** `33af735f0fc63eabde393efc2180b711b2c6850d` · 14 December 2026  
**Repository:** https://github.com/vikasguptaj2/silver-school-management-system  
**Purpose:** One execution specification for Antigravity and the developer, from the current implementation to a client-ready demo and a controlled production release.  
**Status:** Proposed development plan, not a certificate of production readiness. No source or provider resources were changed during planning.

---

## 1. Executive decision and scope freeze

Finish the existing product. Do not start a fresh application, replace the backend, redesign the public website, or introduce a second authentication system. Keep the modular Next.js App Router architecture, TypeScript, pnpm workspace, Supabase PostgreSQL/Auth, database-backed application sessions, Cloudinary, and the existing financial ledger. Keep cash as the enabled payment method for the first client demonstration. Preserve the Razorpay UPI implementation behind the current activation flag; no other payment gateways or methods are in scope.

Use the nine existing admin workspaces and the three login options (Admin, Teacher, Student/Parent). Student and guardian accounts remain independent. Preserve authorized school content, layouts, colors, typography, images, animations and the six-step admission form. Simplify workflows inside the existing design language. Do not reuse a previous client's brand, private records or assets without permission.

**First commercial release model:** One isolated school deployment and database per school, using the existing school-scoped data model. This is a deliberate operational simplification, not a claim that the software is a fully operational multi-tenant SaaS. Central tenant onboarding, subscription billing, shared deployment isolation, custom-domain automation and fleet operations are later initiatives.

**Out of scope:** AI, native mobile apps, biometric hardware, payroll, transport tracking, hostel, library inventory, WhatsApp integrations, Redis, microservices, a new CMS, mandatory Docker, or a second backend. Optional self-hosting with Nginx remains a deployment alternative, not a Vercel requirement.

## 2. Evidence baseline and confirmed blockers

Evidence from the supplied release terminal output and the read-only GitHub review:

- 77 passing tests (10 shared, 67 web); TypeScript and production build passed; 14 image-related lint warnings and zero lint errors; 111 pages generated during the build.
- Latest commit modifies 74 files relative to `9443b5c`. Seven canonical migrations exist in source. These are not proof that the hosted database has applied them all.
- CI run 49270700744: static verification passed; browser-e2e failed. Both Chromium and Firefox completed admin, teacher, student and parent login/logout cycles, but each encountered admin-dashboard HTTP 500 responses. Hosted Windows/browser acceptance remains unverified.
- Confirmed dashboard SQL error: `column "receipt_number" does not exist`. The receipt number belongs in `receipts`, not `fee_payments`.
- Cloudinary cleanup suppresses provider deletion errors, then marks database assets deleted. Demo seeding lacks an adequate explicit target guard. Reports have fixed row limits without a complete-export contract. The lifecycle script uses older admission inputs, allows cash collection to be skipped, and does not execute the complete lifecycle. Mobile smoke checks cover public home/login only.

Sources:
- Commit: https://github.com/vikasguptaj2/silver-school-management-system/commit/33af735f0fc63eabde393efc2180b711b2c6850d
- CI: https://github.com/vikasguptaj2/silver-school-management-system/actions/runs/49270700744/job/151589007628
- Dashboard service: https://github.com/vikasguptaj2/silver-school-management-system/blob/33af735/apps/web/src/server/modules/operations/ops.service.ts#L1122-L1140
- Receipt schema: https://github.com/vikasguptaj2/silver-school-management-system/blob/33af735/supabase/migrations/202612080002_sms2_finance_media_ops.sql#L182-L191
- Cleanup: https://github.com/vikasguptaj2/silver-school-management-system/blob/33af735/apps/web/src/server/modules/media/media.service.ts#L1358-L1478
- Reports: https://github.com/vikasguptaj2/silver-school-management-system/blob/33af735/apps/web/src/server/modules/reports/reports.service.ts
- Seed: https://github.com/vikasguptaj2/silver-school-management-system/blob/33af735/scripts/seed-client-demo.mjs
- Lifecycle: https://github.com/vikasguptaj2/silver-school-management-system/blob/33af735/scripts/verify-school-lifecycle.mjs
- Browser acceptance: https://github.com/vikasguptaj2/silver-school-management-system/blob/33af735/e2e/cross-browser-acceptance.mjs

Classify each item in this plan as **FIX** (confirmed defect), **VERIFY** (implemented but end-to-end acceptance missing), or **ADD IF ABSENT** (a proposed requirement that must first be checked against current source). Never represent an unverified feature as missing or a passing test as complete workflow acceptance.

## 3. Architecture and invariants

```mermaid
flowchart TD
  WEB[Public website] --> APP[Next.js modular monolith]
  ADMIN[Admin / delegated office] --> APP
  TEACHER[Teacher] --> APP
  STUDENT[Student] --> APP
  PARENT[Parent] --> APP
  APP --> AUTH[Identity and application session]
  AUTH --> POLICY[School and resource authorization]
  POLICY --> SERVICES[Domain services and transactions]
  SERVICES --> DB[(Supabase PostgreSQL)]
  AUTH --> SB[Supabase Auth]
  SERVICES --> MEDIA[Cloudinary]
  SERVICES --> OUTBOX[PostgreSQL outbox / scheduler]
  SERVICES --> LEDGER[Cash ledger / deferred UPI]
```

Maintain strict domain boundaries: identity, school configuration, admissions, student lifecycle, academic setup, teacher assignments, attendance, timetable, homework, examinations, finance, media/documents, communications, reporting and operations. Reuse current modules, shared validators and route contracts. Do not create duplicate versions of working functionality.

Canonical invariants:
1. Every school-scoped object and relationship is constrained to the correct school. Server derives authorized school from trusted context; public school selection is mapped and validated. IDs supplied by clients never grant access.
2. A student has a permanent identity and admission number; annual enrollment is separate. A teacher has a permanent employee code; allocations are session-specific. Guardian links are independent and revocable.
3. One active/default academic session per school under the existing lifecycle rules. Changing viewing year never changes active year. Archived records are protected from ordinary changes, with narrowly authorized audited corrections and collection of old dues where applicable.
4. Finance uses integer paise, explicit allocations and immutable receipts; no destructive deletion of financial history. Derived balances reconcile with ledger entries.
5. Media references are authoritative in the database. Cloudinary folder names are organization only, not authorization. Existing files and version history are preserved.
6. Privileged external actions are retryable and observable, not treated as atomic with a PostgreSQL transaction. Provisioning records and outbox events reconcile partial success.
7. Single authoritative application session, with correct expiration, rotation, logout, revocation and first-password activation. No cross-account or cross-child cached data.

## 4. Ordered delivery plan

Phases are dependencies, not calendar estimates. Implement actual changes within each phase, run focused checks, then continue. Stop only for genuine unsafe dependencies or unresolved release blockers; do not repeat the same suite on unchanged code. Work in a new branch, preserve the baseline, review diffs and do not deploy or push automatically.

### P00 — Restore stable baseline (START HERE)

**ERP-001 [FIX, blocker] Dashboard SQL** — `apps/web/src/server/modules/operations/ops.service.ts`, finance recent activity branch.

Replace the incorrect `fee_payments.receipt_number` selection with a school-scoped join to `receipts` using `payment_id`. Use the canonical payment posting timestamp (`posted_at`); alias it to the existing frontend response field if necessary. Handle a missing receipt explicitly (do not display `Receipt null` or invent a receipt number). If activity is selected-year scoped, use an `EXISTS` filter over payment allocations joined to student fees, not a direct payment-to-session assumption. Do not count a payment twice when it has several allocations; if displaying year-specific amounts, aggregate the allocated amount for that year and label accordingly. Keep all values parameterized. Do not add redundant receipt columns or modify historical migrations to hide a query bug.

Suggested base SQL, adapt to current actor/session contract:

```sql
SELECT fp.id, r.receipt_number, fp.amount_paise::text,
       fp.method, fp.posted_at AS created_at
FROM public.fee_payments fp
LEFT JOIN public.receipts r
  ON r.payment_id = fp.id AND r.school_id = fp.school_id
WHERE fp.school_id = $1 AND fp.status = 'posted'
ORDER BY fp.posted_at DESC, fp.id DESC
LIMIT 3;
```

Acceptance: dashboard returns 200 for default and selected authorized year; non-finance roles never receive financial activity; real receipt and posted date are correct; empty data works; cross-school and cross-year fixtures are tested. Run a database-backed regression (not merely a source regex or mocked SQL) and one focused browser check. Existing CI browser job must ultimately pass.

**ERP-002 [FIX, blocker] Safe orphan cleanup** — `media.service.ts`, `api/cron/outbox/route.ts` and all callers.

Make cleanup dry-run by default until reviewed in the isolated demo. Remove suppressed provider-deletion errors. Use a durable deletion claim/state, a transactionally safe reference recheck, and reject new attachments once deletion is claimed. Do not hold a DB transaction open over a slow provider request. Confirm provider success or a verified already-absent result before marking deleted. Recover after crashes between provider deletion and DB update, report retryable failures, and protect all document versions, student vaults, homework, certificates, gallery and other references. Prevent overlap between scheduled and manual cleanup jobs.

Acceptance: failure remains retryable; already-deleted asset reconciles; referenced asset never deleted; concurrent attach/delete cannot lose a document; dry-run causes no deletion. Run with synthetic files only.

**ERP-003 [FIX, blocker] Demo seed safety** — `scripts/seed-client-demo.mjs` and any mutating test scripts.

Require explicit demo mode/environment and expected school code/project identity, reject production or mismatched targets, and require an allowlisted isolated target before the first DB or provider mutation. Do not trust a command-line flag alone as proof of isolation. No first-active-school fallback for mutating fixtures. Validate Supabase Auth and database project alignment. Protect existing non-demo account passwords and real academic sessions. Generate deterministic fixture identifiers, not duplicate records; do not print passwords or tokens into logs. Add dry-run and bounded, tagged test-data cleanup.

Acceptance: incorrect project, omitted school, production env and non-demo accounts fail safely; rerun creates no duplicates; reset applies only to identified demo users. Do not reseed the existing hosted dataset if it already works.

**Gate G0:** Dashboard fixed, dangerous maintenance guarded, repository diff reviewed. Preserve data, credentials, frontend and working integrations.

### P01 — Identity, school setup, and permissions

**ERP-004 [VERIFY] Auth/session:** Keep current 3-tab login and Supabase Auth identity provider. Verify admin email; teacher employee ID; student admission number; independent guardian credentials. Admin creates and resets accounts, issues temporary passwords once, never retrieves existing plaintext. Mandatory activation permits only minimal identity/password change/logout. Revocation, disabling, expiry, password reset, role switching, multi-tab logout and wrong-role denial work. Isolate requests by auth generation and resource context; prevent stale 401 events or stale responses affecting a new login. No auth rewrite unless a reproduced defect requires it.

**ERP-005 [VERIFY] Onboarding:** Existing setup wizard must be resumable, idempotent and skip completed setup. School identity, board, session dates, grades/streams, sections and capacity, subject offerings, teachers and fee rules. No fake prefilled personal information. Provide meaningful progress and explain missing setup prerequisites. Never overwrite an existing school.

**ERP-006 [VERIFY] Delegation:** Owner/admin controls school-wide operations; admission officer, accountant and exam officer have limited workspaces; teacher access follows allocation and operation; student self; guardian linked child plus scope. No delegated user can grant a role or permission above their authority. Enforce in server services, routes and applicable DB policies, not only sidebar. Maintain audit history for permission, role and account changes.

| Operation | Owner/Admin | Admission officer | Accountant | Exam officer | Teacher | Student/Guardian |
|---|---|---|---|---|---|---|
| School setup/privileged roles | Authorized | No | No | No | No | No |
| Admissions/registration | Authorized | Delegated | No | No | No | Own submission/status as applicable |
| Fees/receipts | Authorized | No by default | Delegated | No | No by default | Own/linked authorized read |
| Marks | Authorized | No | No | Delegated review | Assigned subject/section | Published own/linked read |
| Attendance | Authorized | No by default | No | No by default | Assigned section/task | Own/linked read |
| Sensitive documents | Authorized | Admissions scope | Financial scope only | Exam scope only | Restricted task scope | Own/linked permitted documents |
| Promotions | Authorized | No by default | No | No by default | No | Historical read |

This is the recommended default permission matrix, not a claim that every existing permission key exactly matches it. Use current permission catalog; verify grantable scopes explicitly.

**Gate G1:** All four role sign-ins and activation work. Wrong-role, cross-school, unrelated-section, unlinked-child and delegated escalation attempts fail. No protected-data flashes or unexpected redirects. Real hosted verification must supplement local CI.

### P02 — Admissions and student/guardian lifecycle

**ERP-007 [VERIFY] Public admissions:** Preserve six-step UX. Create server draft before upload, bind session and applicant authorization, validate selected class/stream and actual admission eligibility, enforce required document checklist on server. Persist draft safely, resume with authorization, prevent duplicate submission and cross-draft attachment. Display application reference and secure tracking mechanism. Handle upload retries, expiration and changed session/class requirements.

**ERP-008 [VERIFY] Admin approval:** Filter by academic year/status; review information, preview actual documents, verify required items, request corrections with reasons, confirm eligible class and section, approve once. Transaction creates permanent student identity/enrollment, fee obligations per policy and appropriate guardian relationships. External Auth provisioning has retryable state and reconciliation. No duplicate student if a response is lost or approval retried. Do not approve into an invalid or full section. Reject/withdraw with history.

**ERP-009 [VERIFY] Student workspace:** Search/paginate; register directly, import with row validation and error report, edit authorized fields, unified student profile (overview, academic years, attendance, results, fees, documents, parent, account). Distinguish admission identity from annual class placement. Deactivate and lifecycle actions instead of destructive deletion. Guard reset/issue credentials, allow guardian linking/search across all records, verify identity before linking. A guardian may have multiple children; siblings are not automatically interchangeable.

Acceptance: one new fictional applicant uploads real sample files, administrator verifies and approves, student can activate credentials and sign in, guardian sees the authorized new child. Retry approval/provisioning safely. Verify persisted counts and records after reload. Existing records untouched.

**Gate G2:** Public admission to enrolled and authenticated student works end to end, with actual protected documents and parent linking.

### P03 — Academic foundation and teacher operations

**ERP-010 [VERIFY] Academic structure:** Dynamic grade offerings, sections, streams, subjects, elective choices, capacities and roll-number uniqueness scoped to correct year. Teacher allocations are school/year/offering/section/subject/task specific. Distinguish class teacher from subject teacher. No hardcoded operational year or universal April–March assumptions where school-configured dates differ.

**ERP-011 [VERIFY] Attendance:** Teacher loads authorized daily roster, marks present/absent/other configured states, saves once or updates through authorized corrections; valid class dates and holidays; no duplicate attendance records. Admin sees aggregate completion and exceptions. Student/parent sees exactly their authorized attendance and selected year. Validate historical changes, concurrent writes, late enrollment, withdrawn students.

**ERP-012 [VERIFY] Timetable:** School periods, days, class/section/subject/teacher assignments, valid dates, teacher and section conflicts; admin configures, teacher and student view their timetable. Use shared year context, simple editing and clear conflict messages. No unrelated calendar or scheduling engine.

**ERP-013 [VERIFY] Homework:** Teacher creates assigned class/subject work, due date and optional attachments. Student submits within policy; teacher reviews authorized submissions; parent views permitted status. Distinguish published work from drafts. Test cross-section access, file failures, submission deadline and replacement policy.

**ERP-014 [VERIFY] Exams/results:** Define term/exam, subject, maximum marks and eligible enrollments. Teacher enters marks/absent/exempt states only in assigned scope, submits for review; admin/exam officer reviews and publishes. Compute expected student-subject combinations, not only records already inserted. Validate marks ranges, electives, absence, completeness, concurrency and review status. Published result snapshots immutable except explicit audited versioned corrections; students and parents only see published results. Verify downloadable/printable report card against saved data.

**Gate G3:** Teacher records attendance, homework and marks; administrator reviews/publishes; student and guardian see persisted accurate outputs. Unauthorized teacher cannot access another section or subject.

### P04 — Finance: cash-first release

**ERP-015 [VERIFY] Fee rules and charges:** Fee categories, class/session/period configuration, monthly/quarterly/annual/term/one-time rules, applicable student/section/stream policy. Canonical period validation uses session dates and configured terms. Prevent duplicated generation. Snapshots preserve billed amount when structures change. Discounts and adjustments are authorized and audited.

**ERP-016 [VERIFY] Cash counter:** Search permanent admission number/name, show current and previous-year dues grouped by session, choose charges and partial/full amounts, confirm, post with unique idempotency key and transactional locks, allocate, issue receipt. Use integer paise. Reject overpayment except explicitly designed credit/refund workflow; no negative balances or duplicate charges. Print/download saved official receipt. Repeated submit returns same logical payment/receipt. Do not create a receipt for an unposted payment.

**ERP-017 [VERIFY] Financial control:** Day-wise collection, receipt search, cash closing, adjustment/refund/reversal with permission, reason and linked original transaction. Reconcile billed, discount, payment, refund and outstanding values. Old dues remain collectible without transferring them to new enrollment or losing attribution. Reports show school timezone and period boundaries. Audit actors and actions. Disable online payment activation; keep old payment reconciliation history accessible only to authorized roles if applicable.

Acceptance example: charge ₹1,000, discount ₹100, collect ₹400 -> due ₹500; collect ₹500 -> due ₹0; authorized ₹200 reversal -> due ₹200 if policy reverses the allocation. Two simultaneous collections cannot over-collect. Receipt amount equals allocation total; student and guardian see same authorized ledger. Use actual persisted amounts, not only status codes.

**Gate G4:** One actual cash receipt prints correctly; replay, partial payment and reversal reconcile; admin/dashboard/parent/student amounts match.

### P05 — Media/document management and communication

**ERP-018 [VERIFY] Document vault:** Keep existing `admission_drafts`, `media_assets`, `admission_documents`, version records and `student_documents`. Bind files to school, draft/application, document type and session. Organize Cloudinary under school/session/application/type; verify real provider folder mode and identifiers. Approval links underlying assets into permanent vault without duplicate storage. Preserve legacy paths and history unless a separate audited migration is justified. Validate MIME/content, size, allowed formats, provider metadata, upload tokens and overwrite restrictions. Use safe file scanning/quarantine policy before sensitive production uploads. Protected previews/downloads require exact authorization and genuinely expiring access; tokens and private URLs must not be logged. ZIP export bounded by size and count; private cache disabled.

**ERP-019 [VERIFY] Communications/site:** Admin publishes targeted notices, events, holidays, gallery albums and public school content; only published/authorized records visible. Teacher notices restricted to authorized audience. Notifications and read states work. Enquiry inbox actionable. Public changes reflect correctly via existing cache invalidation. Preserve homepage intro only where intended; never block login/admission/portals. No new messaging provider required.

**Gate G5:** Two independent fictional applications upload real documents into distinct folders; verify rejection/replacement and version history, admin download, cross-app denial, expired token denial, student vault linkage and safe cleanup. Publish a notice and gallery item and observe actual public pages.

### P06 — Parent/student portals, shared contexts and usability

**ERP-020 [VERIFY] Parent:** One authoritative selected child and academic year across pages, URLs, navigation and refresh. Filter years by actual child's enrollment. Handle full, academics-only and fees-only scopes, zero-child and single-child states, revocation, rapid switching, back/forward, and stale requests. Every API validates requested child; no fallback silently shows another child. Verify actual data values, not only URL parameters. Independent account and password.

**ERP-021 [VERIFY] Student:** Personal profile, academic history, attendance, timetable, homework/submissions, published results, report cards, fees/receipts, documents and notices. Historical enrollment views do not expose draft or unauthorized records. Mobile navigation and clear empty/error states. No editable fields beyond permitted profile actions.

**ERP-022 [VERIFY/ADD IF ABSENT] Admin UX:** Keep nine workspaces, daily tasks and quick actions. Progressive disclosure for advanced options. Forms have labels, validation, required indicators, saving/error/success states, prevention of double submission, keyboard focus, and clear confirmation for consequential operations. Consistent search/filter/pagination and year header. Avoid deeply nested modal chains; link to existing profile sections. Use action-specific permission-aware navigation, not technical key strings. Do not replace the public website or create duplicate screens.

**Gate G6:** All protected portals are usable at desktop and 390px mobile viewport. Two-child switching preserves exact identity and records; year change and logout never flash old data. Teacher/student/parent daily tasks require no technical knowledge.

### P07 — Annual rollover and institutional history

**ERP-023 [VERIFY] Annual lifecycle:** Support 2025–26, 2026–27, 2027–28 and arbitrary later sessions. Create draft next session, copy approved structure/fee templates selectively, validate target classes, capacity, subject offerings, roll numbers, eligibility and teacher allocations. Preview cohort decisions: promote, retain, graduate, withdraw/transfer through appropriate effective-date lifecycle, review exceptions. Batch execute idempotently with locking and recovery. Preparing future decisions must not close current enrollment; activate separately with explicit administrative confirmation and audit. Archive historical sessions under existing lifecycle rules. Re-admission retains permanent identity when appropriate. Do not copy old marks/attendance or rewrite old dues.

Example: student ADM-2026-0042 Class 6-A 2026–27 -> Class 7-B 2027–28. Same Auth user and admission number; new enrollment ID. Old fees and report card remain tied to old enrollment/session. A Class 12 graduation prepared for the future leaves current enrollment active until approved effective transition. Test retention, transfer, repeated promotion, capacity conflict, old dues and archived read-only behavior.

**Gate G7:** Demonstrate three years and at least one real rollover in isolated demo. Verify counts, immutable prior academic records, unchanged credentials, no duplicate enrollment and correct financial balances. Use a separate prepared fixture so the demo does not accidentally close its current active session.

### P08 — Reports and operational controls

**ERP-024 [FIX] Complete exports:** Current report service uses fixed LIMIT 2000/365/500. Add total counts, stable pagination for previews, validated filters and complete export path (bounded streaming or queued export where needed). Explicitly report truncation if a cap is unavoidable; never call a partial file complete. Scope by school/permissions/year; distinguish all-years where supported. Protect CSV formula injection and private download, rate-limit large exports. Fix stale report fetches on year/report switching if reproduced.

**ERP-025 [VERIFY] Dashboard and reporting:** Validate student/enrollment counts, teacher totals, attendance denominators, pending reviews, admissions and fee figures against underlying source records. Reports for enrollment, attendance, results, collection, dues, cash closing; advanced finance views contextual. No fake values or silently masked errors. Dashboard recent activity should label all-school/all-year data or filter consistently. Provide print-friendly output.

**ERP-026 [VERIFY] Owner operations:** Audit privileged actions with actor, school, resource, action, timestamp and request ID; redact secrets and unnecessary PII. Technical diagnostics restricted to owner. Background jobs claim safely, retry transient failures with backoff, record dead-letter/partial state, are idempotent and bounded. Check scheduler compatibility and actual authenticated invocation in target hosting plan. Keep payment scheduler disabled/no-op appropriately when UPI disabled. Document how to recover failed provisioning, uploads and jobs.

**Gate G8:** Report larger-than-limit fixture matches DB counts and exported rows; reports respect roles; actual scheduled job runs and failure recovery demonstrated without affecting real records.

## 5. Security, privacy and reliability release requirements

These are cross-cutting requirements, not an invitation to reimplement the platform.

| Area | Required evidence before real school data |
|---|---|
| Supabase | All seven canonical migrations plus any reviewed forward changes applied to intended project; grants/RLS and functions inspected; security/performance advisors triaged; test with normal and privileged roles |
| DB connection | TLS hostname/certificate validation; production CA deployment; appropriate pool connection budget; timeouts; reviewed least-privilege runtime and narrowly controlled privileged operations |
| Authorization | School, role, assignment, enrollment, guardian scope and resource checks; deny by default; no wildcard grant escalation; direct Data API grants cannot bypass app boundaries |
| Sessions | Small bounded HttpOnly cookie, appropriate Secure/SameSite settings, CSRF for mutations, expiry, reset/revocation, no old context leakage |
| Public endpoints | Server validation, rate limits, safe errors, abuse controls, no unauthorized application/status/draft access |
| Documents | Protected storage/delivery, file validation and scanning policy, expiry, access audit, safe cleanup and retention; no public identity documents |
| Secrets | Rotate credentials previously shared during testing; keep platform secrets separate by environment; no secrets in Git, screenshots, logs, fixture summaries or build output |
| Data protection | Minimize children's data; document purpose, access, consent/notice processes as applicable, retention/deletion policy, authorized correction/export process; review legal obligations with school before live use |
| Dependency security | Locked dependencies, supported runtime and package manager, audit actionable vulnerabilities; do not blindly upgrade all packages before demonstration |
| Monitoring | Request IDs, sanitized structured error logs, job failure visibility, uptime, provider and DB latency, storage/bandwidth/cost monitoring |
| Recovery | Encrypted backups, restore rehearsal to isolated target, media reference recovery, documented RPO/RTO with client, rollback of app and forward repair of schema |

Suggested initial service objectives (targets to validate, not existing measured performance or contractual SLAs): representative warm read p95 <= 1 second; ordinary writes p95 <= 2 seconds excluding provider transfer/large export; no cross-tenant or cross-role leaks; zero known critical/high release-blocking defects; 100% required acceptance cases passed without skips. Test using representative cohort sizes (120 demo students; 500–1,000 school simulation; multiple historical years) and explicitly chosen concurrency. Tune based on actual provider tier, deployment region and observed query plans. Do not promise 99.9% availability or recovery times before operational evidence and support arrangements.

## 6. Verification strategy: no repeated test loops

**ERP-027 [FIX] Repair existing lifecycle script** `scripts/verify-school-lifecycle.mjs`: use current draft API and required document upload/finalize flow with harmless fictional files; assert correct approval/session/enrollment and credential activation; do not skip missing fixture charges or receipt checks. Add actual attendance, homework, exam review/publication, guardian access, report/receipt and annual promotion assertions where not covered by separate integration suites. Confirm expected persisted outcomes and fail clearly on missing fixture. Scope all mutations to explicit isolated test target.

**ERP-028 [FIX/VERIFY] Browser acceptance** `e2e/cross-browser-acceptance.mjs`: replace fragile network-idle readiness with specific UI/API conditions; require all role credentials for release mode and multi-child fixtures where expected; reject unknown browser selector; independent Chromium/Firefox execution; check final 5xx after all phases. Verify actual rendered data and correct child/year, not only routes; protected mobile pages and keyboard navigation, document preview, print layout. Capture sanitized diagnostics (role, path, status, request ID, cookie size, not secrets). CI local DB is not equivalent to hosted Supabase and Cloudinary acceptance. Keep existing regression tests and do not force clicks, suppress legitimate failures or turn failures into skips.

**ERP-029 [VERIFY] CI/release:** Static typecheck/lint/unit/build, fresh canonical migration setup, database-backed integration, required browser checks, hosted synthetic E2E, live security verification and deploy smoke. Pin a supported Node/pnpm combination consistently across local, CI and deployment. Perform focused checks per change, then one consolidated release run. Existing 77 tests are baseline, not a target to maximize. No full suite re-run without meaningful change or identified transient cause.

## 7. Deployment and commercial readiness

**ERP-030 [FIX] Deployment docs:** Consolidate `docs/PRODUCTION_DEPLOYMENT.md`, hosted setup, deployment runbook and README. Correct inconsistent migration list (currently seven), canonical webhook route (`/api/webhooks/razorpay`), remote CLI targeting for installed version, environment paths, TLS CA and payment flag. Update old references without deleting historical decision records. No Docker requirement for ordinary hosted dev. Nginx optional only for self-hosted environment.

**ERP-031 [VERIFY] Environments:** Local development can use isolated hosted dev project; client-demo staging is separate from live schools; production has dedicated provider resources/credentials or explicitly isolated namespaces with approved controls. Demo data fictional and tagged. Configure target project's domain, HTTPS, cookie origin, Supabase CA, production environment variables, Cloudinary folder mode, cron authentication, logging, backups and payment-disabled flag. Verify hosting-plan cron frequency, execution time, bandwidth and database connection limits before selecting plan. No credentials in public frontend. No automatic deploy from unverified changes.

**ERP-032 [VERIFY] School launch:** Verify branding/content rights; configure school profile and academic rules; import data with validated preview and signed-off totals; provision authorized owner; train office staff and teachers; handover operational guide, backup/restore and account recovery; document support scope and incident contact. Production sign-off must come after all critical acceptance, privacy/security and operational gates, not merely a successful build.

### Release separation

- **V1.0 Client demo:** G0–G8, required browser workflows in isolated hosted demo, fictional records and documents, cash collection, school lifecycle walkthrough, working hosted HTTPS URL or reliable local presentation environment. No real school data. Production security-critical bugs must still be fixed; demo is not permission to expose private records.
- **V1.1 Commercial production (cash):** All V1.0 gates + live schema/security review, verified TLS, rotated credentials, backups/recovery, monitoring, performance checks, client onboarding and sign-off. No live UPI until separate gate.
- **V1.2 Online UPI:** Per-school Razorpay merchant account, current supported UPI methods verified, test mode, server-created order and integer amount checks, signature and raw webhook verification, idempotency, concurrent cash/UPI policy, capture vs settlement, refund/reversal and reconciliation tests; live activation only after merchant and security sign-off. Keep other gateways out of scope.

## 8. Single demo narrative and acceptance evidence

Use existing isolated fictional dataset if valid. Do not reset it just to change a password. Proposed dataset: three years (archived/current/draft), 12 grades where offered, sections A/B as appropriate, ~120 students, ~12 teachers, guardians including at least one multi-child account and restricted-scope accounts, sample admissions, fee charges, notices, homework and exams. Use safe sample PDFs/images with no real child information.

Client presentation: public website -> admission with sample documents -> admin verifies and approves -> teacher allocation -> teacher attendance/homework/marks -> admin publishes result -> cash collection and printed receipt -> student views updates -> parent switches children -> historical year and prepared rollover -> public notice/gallery update. Use consistent persisted identifiers so each step refers to the same student and school.

For each workflow record: case ID, environment/commit, actor/role, fixture identifiers (not secrets), expected/actual outcome, request ID, relevant DB counts/balance, pass/fail/blocked, defect and retest. Do not mark skipped tests passed. Complete all required cases before release.

## 9. Execution contract for Antigravity

Read this plan and current working tree. Use the baseline as reference, not as a command to revert newer changes. Maintain one backlog and update the current engineering tracker rather than generating redundant plans. Start ERP-001 immediately, then ERP-002 and ERP-003, and follow phases in order. Inspect before changing; implement confirmed bugs; for VERIFY tasks first exercise existing functionality, only change actual defects; ADD IF ABSENT requires source confirmation. Keep a concise changelog and evidence per gate. Use forward-only migrations only where a genuine schema defect or requirement exists. Do not drop or reset hosted tables, change existing credentials, overwrite fixtures, delete referenced media, or modify production without explicit authorization. If provider access is blocked, identify it precisely and continue independent work safely. Never claim work done based on route presence or a build alone.

At completion deliver: files changed and removed, actual root causes, release gate results, database migration state, hosted integration/browser evidence, financial reconciliation, media access evidence, performance and recovery findings, deployment instructions and client walkthrough. Do not push or deploy automatically. Preserve working architecture and authorized frontend.

**Start now with `ops.service.ts` receipt query.** The first goal is a dashboard that returns actual data without HTTP 500, followed by safe media cleanup and isolated demo seeding. Then complete real school workflows rather than generating more plans or repeating unchanged tests.

## 10. Limitations

This plan is based on the supplied terminal report, the previous source audit and a fresh check of the GitHub main commit and CI status. It is not an exhaustive new audit of every file. Hosted Supabase access was previously blocked; live migration state, current provider assets, local browser behavior, actual runtime performance and backup recovery have not been independently verified. The release scope, priorities, deployment isolation and service objectives are recommendations. No changes have been made to GitHub, the database or Cloudinary.
