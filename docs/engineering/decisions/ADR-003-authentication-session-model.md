# ADR-003: Authentication, HttpOnly SSR Sessions, and Login Identifiers

- **Status:** Proposed (Phase 00)
- **Date:** 2026-12-08
- **Decision Drivers:** `docs/01_SECURITY_AND_PRIVACY.md` (`SEC-01..12`), `docs/02_SESSION_SWITCHING_AND_UI.md` (`SW-01..24`), `SEC-F02`, `SEC-F03`.

## Context

The current authentication flow stores raw Bearer JWTs in `localStorage` (`sms_auth_token`), hardcodes `ADMIN001`/`admin` resolution in `auth.service.ts`, exposes demo credentials in `login/page.tsx`, omits rate limiting, and lets `useAuth` mount portals from cached `localStorage` without server verification.

## Decision

1. **HttpOnly SSR Session Cookies:** Authenticate via HttpOnly, SameSite=Lax, Secure (in HTTPS/prod) cookies compatible with Supabase Auth (`@supabase/ssr`) and local localhost session parity, eliminating `localStorage` token storage completely.
2. **Explicit `login_identifiers` Mapping:** Resolve human-readable school login IDs (`ADM-2026-001`, admission numbers, staff IDs, parent phone/email) via an indexed `login_identifiers` table scoped cleanly without hardcoded admin aliases.
3. **Fail-Closed Auth & Anti-Enumeration:** Return unified invalid-credential errors, enforce rate limiting + progressive lockout on login attempts, force password change when seeded/invited temporary passwords are used, and validate session + membership + role on every server request and on portal mount.
4. **Session Switch Guard:** Cancel in-flight fetches (`AbortController`), track context generation counters, and purge in-memory/client caches on logout, account change, role switch, or academic session change.

## Consequences

- Prevents XSS token exfiltration and cross-account stale UI state.
- Preserves the exact visual login UI (`apps/web/src/app/login/page.tsx`) while removing embedded secrets.
