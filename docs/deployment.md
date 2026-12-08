# SDICUSASA SMS — Deployment & Operations Guide

## 1. Prerequisites
- Node.js >= 20.x / 22.x
- pnpm >= 9.x / 11.x
- PostgreSQL 15+ / 16+
- Cloudinary Account (Cloud Name, API Key, API Secret)

---

## 2. Environment Configuration

Copy `.env.example` to `.env` in the root of the workspace:

```bash
cp .env.example .env
```

Ensure the following production variables are configured:

| Variable | Description |
|---|---|
| `DATABASE_URL` | PostgreSQL connection URI (`postgresql://user:pass@host:5432/dbname`) |
| `PORT` | Fastify API port (default `5000`) |
| `JWT_SECRET` | 32+ character random string for signing JWT tokens |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary account cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API Key |
| `CLOUDINARY_API_SECRET` | Cloudinary API Secret (Keep on backend only!) |
| `NEXT_PUBLIC_API_URL` | Public endpoint for Fastify API (e.g. `http://localhost:5000/api/v1`) |

---

## 3. Database Migration & Seeding Workflow

1. Push or generate schemas:
   ```bash
   pnpm db:push
   ```
2. Seed initial reference data (Classes 1–12, admin account, faculty, sessions):
   ```bash
   pnpm db:seed
   ```

---

## 4. Local Development Startup

Start the Fastify backend:
```bash
pnpm dev:api
```

In a separate terminal, start the Next.js frontend:
```bash
pnpm dev:web
```

- **Public Website & Portals**: `http://localhost:3000`
- **Fastify REST API**: `http://localhost:5000`
- **Health Endpoint**: `http://localhost:5000/health`
