# ADR-001: Canonical SQL Migration & Drizzle Coexistence Strategy

- **Status:** Proposed (Phase 00)
- **Date:** 2026-12-08
- **Decision Drivers:** `docs/00_MASTER_BLUEPRINT.md`, `docs/01_SECURITY_AND_PRIVACY.md`, `docs/04_DATA_INTEGRITY_AND_ACADEMICS.md`, `docs/05_PAYMENT_SECURITY.md`, local PostgreSQL testing isolation, and clean Supabase compatibility.

## Context

The existing codebase manages PostgreSQL via Drizzle ORM (`packages/database/drizzle/migrations/0000_burly_swarm.sql`) with zero RLS policies, no `school_id` multi-tenancy, float `numeric(10,2)` money columns, and coupled `students` identity/enrollment columns. Meanwhile, the target SMS 2.0 specification requires Supabase PostgreSQL RLS (`auth.uid()`), partial unique indexes (`is_current`), transactional RPCs/atomic operations, and integer-paise financial constraints.

## Decision

1. **Authoritative DDL in Versioned SQL Migrations:** Canonical schema, `CHECK` constraints, partial unique indexes, PostgreSQL triggers, RLS policies, and helper security functions live in versioned SQL migrations compatible with both plain localhost PostgreSQL (using a minimal deterministic `auth` compatibility shim schema during local offline testing) and Supabase PostgreSQL.
2. **Typed Data Access Layer:** Maintain synchronized TypeScript schema types / queries in `packages/database` (either aligned Drizzle table definitions reading the migrated tables + parameterized queries or strict typed PostgreSQL client wrappers) so compile-time type safety and Vitest integration tests stay strictly synced with the SQL DDL.
3. **Never Touch Existing Remote Supabase:** All local migrations and seeds target local Docker/PostgreSQL (`localhost:5432`) exclusively until a brand-new project Supabase connection is supplied in Phase 09.

## Consequences

- RLS policies, triggers, and constraints execute natively at the database layer rather than relying solely on application checks.
- Local offline development and CI tests run fast and deterministically without remote cloud dependencies.
