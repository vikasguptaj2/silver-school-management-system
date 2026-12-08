# SDICUSASA Senior Secondary School Management System (SMS)

A complete, production-quality School Management System tailored for an Indian CBSE school serving students from **Class 1 to Class 12**.

---

## 🏛️ System Architecture

- **Frontend**: Next.js 16 (App Router), React 19, Tailwind CSS, Lucide icons, `next/image` optimization.
- **Backend API**: Fastify 5 REST API, `@fastify/jwt`, `@fastify/cors`, `@fastify/multipart`, structured logging.
- **Database**: PostgreSQL with Drizzle ORM centralized in `packages/database`.
- **Media Storage**: Cloudinary with secure backend-mediated signed uploads in `apps/api/src/integrations/cloudinary/`.
- **Validation**: Shared Zod schemas and DTO types in `packages/shared`.
- **Monorepo**: pnpm workspaces with strict package boundaries.

---

## 📋 Admission & Faculty Workflows

### 1. Online Admission Application Flow
```
Student Details (Class 1-12, Stream)
      ↓
Parent / Guardian Details
      ↓
Residential Address (Indian States & 6-digit PIN)
      ↓
Academic Background
      ↓
Documents (Backend-Signed Cloudinary Uploads)
      ↓
Review & Submit
      ↓
Application Number Generated (ADM-2026-XXXXXX)
      ↓
Admin Review Desk
      ↓
Approve / Reject (Mandatory Reason) / Waitlist
```

### 2. Faculty Management Flow
```
Admin opens Add Faculty Member
      ↓
Enters Employee Code, Official Email, Name, Qualification, Subject, Phone, Joining Date
      ↓
Validation & Normalization (Indian 10-digit mobile, ISO dates)
      ↓
POST /api/v1/teachers (Authenticated Admin)
      ↓
Duplicate Checks (Employee code & Email)
      ↓
Atomic User Account + Faculty Profile Creation in Transaction
      ↓
UI Refreshes with View / Edit / Deactivate Actions
```

---

## 🚀 Quick Start Guide

### 1. Install Dependencies
```bash
pnpm install
```

### 2. Configure Environment
Ensure `.env` in the root repository contains your PostgreSQL connection string:
```bash
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/sdicusasa_sms
JWT_SECRET=super-secret-jwt-key-for-sdicusasa-sms-production
CLOUDINARY_CLOUD_NAME=demo_cloud
CLOUDINARY_API_KEY=123456789012345
CLOUDINARY_API_SECRET=your_cloudinary_secret
```

### 3. Setup Database Schema & Seed Data
```bash
# Clean schema if necessary
pnpm db:reset

# Push Drizzle schema to PostgreSQL
pnpm db:push

# Run deterministic demo seed
pnpm db:seed
```

### 4. Build & Verify
```bash
pnpm typecheck
pnpm build
```

### 5. Start Development Servers
In terminal 1 (Fastify API):
```bash
pnpm dev:api
```

In terminal 2 (Next.js Web):
```bash
pnpm dev:web
```

---

## 🔑 Demo Login Accounts

| Role | Email | Password | Dashboard URL |
|---|---|---|---|
| **Admin** | `admin@sdicusasa.edu.in` | `Admin@12345` | `http://localhost:3000/admin` |
| **Teacher** | `teacher@sdicusasa.edu.in` | `Teacher@12345` | `http://localhost:3000/teacher` |
| **Student** | `student@sdicusasa.edu.in` | `Student@12345` | `http://localhost:3000/student` |
