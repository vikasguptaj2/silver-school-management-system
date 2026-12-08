# SDICUSASA SMS — System Architecture & Design

## 1. High-Level Architecture Overview

SDICUSASA School Management System (SMS) is built as a clean, modular **pnpm monorepo** strictly enforcing separation of concerns between frontend, backend, database layer, media pipeline, and shared validation.

```text
Browser (Desktop, Tablet, Mobile)
   │
   │ HTTPS / React 19 / Server Components
   ▼
Next.js 16 App Router (apps/web)
   │
   │ REST HTTP Calls via apps/web/src/lib/api.ts
   ▼
Fastify 5 REST API (apps/api)
   │
   ├── Request Guards (Authentication / Role-Based Authorization)
   ├── Zod Schemas & DTO Validation (@sdicusasa/shared)
   ├── Business Logic & Services (apps/api/src/modules/*)
   ├── Centralized HTTP Error Handling & Logging Redaction
   │
   ├──────────────► Cloudinary Media Integration (apps/api/src/integrations/cloudinary)
   │                  │
   │                  └── Transformations (f_auto, q_auto), Signed Uploads & CDN
   │
   ▼
Drizzle ORM & PostgreSQL Client (@sdicusasa/database)
   │
   │ Connection Pooling (pg.Pool)
   ▼
PostgreSQL Relational Database
```

---

## 2. Package Boundaries & Responsibilities

| Package / Application | Responsibility | Allowed Dependencies |
|---|---|---|
| `apps/web` (Next.js 16) | User Interface (Public Website + Admin, Teacher, Student Portals), SSR/Client Components, `next/image` optimization. | `@sdicusasa/shared`, React, Tailwind |
| `apps/api` (Fastify 5) | REST API endpoints, JWT authentication, RBAC guards, Cloudinary media processing, domain services. | `@sdicusasa/database`, `@sdicusasa/shared`, Fastify plugins |
| `packages/database` | PostgreSQL connection pooling, Drizzle ORM schemas, relations, migrations, and seed scripts. | `@sdicusasa/shared`, `drizzle-orm`, `pg` |
| `packages/shared` | Zod validation schemas, inferred DTO types, role constants, class & status enums (strictly no business logic or framework dependencies). | `zod` |

---

## 3. Security Model

1. **Server-Side Authorization**: Route permissions are enforced on the backend via `apps/api/src/guards/authorization.ts` with strict role checks (`admin`, `teacher`, `student`).
2. **Media Security**: `CLOUDINARY_API_SECRET` is strictly held on the Fastify backend. Frontend clients receive signed upload tokens or upload through server-mediated routes.
3. **Database Isolation**: The Next.js frontend has zero direct connection to PostgreSQL; all queries pass through Fastify REST APIs.
4. **Environment Sanitization**: All required secrets are validated at process boot via Zod (`apps/api/src/config/env.ts`). Structured logs redact passwords, JWT tokens, and credentials.
