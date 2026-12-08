# Environment Setup Guide — SMS 2.0 (Localhost Development)

> **CRITICAL SAFETY NOTICE:** Never configure `DATABASE_URL` or Supabase credentials pointing to any pre-existing school production database. Run strictly on localhost PostgreSQL or a brand-new isolated Supabase project created for SMS 2.0.

---

## 1. Local Environment Variables (`.env` in `apps/web/.env.local` and root `.env`)

Copy `.env.example` to `apps/web/.env.local` (and root `.env` if running CLI scripts):

```dotenv
APP_ENV=local
NODE_ENV=development
DEMO_MODE=true
NEXT_PUBLIC_DEMO_MODE=true
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Local Docker / PostgreSQL connection
DATABASE_URL=postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev
POSTGRES_USER=sms_user
POSTGRES_PASSWORD=sms_password
POSTGRES_DB=sdicusasa_sms_dev

# Minimum 32-character local signing key for HttpOnly sessions
AUTH_COOKIE_SECRET=local-dev-cookie-secret-please-change-min-32-chars

# Optional when connecting a clean new Supabase project later:
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=replace_with_local_or_new_project_publishable_key
SUPABASE_SECRET_KEY=replace_with_local_or_new_project_secret_key

# Cloudinary (Test environment keys)
NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
CLOUDINARY_UPLOAD_FOLDER=sms-dev

# Razorpay UPI (TEST MODE ONLY - must start with rzp_test_)
NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_replace_with_key_id
RAZORPAY_KEY_SECRET=replace_with_razorpay_test_secret
RAZORPAY_WEBHOOK_SECRET=replace_with_razorpay_webhook_secret

CRON_SECRET=local-dev-cron-secret-please-change-min-32-chars
```

---

## 2. Synthetic Local Seed Credentials (DISPOSABLE TEST FIXTURES ONLY)

After running `pnpm db:local-setup`, all synthetic local test identities in `supabase/seed.sql` use password `SmsLocalTest@2026!`:

| Role | Portal Route | Identifier(s) |
|---|---|---|
| School Owner / Admin | `/admin` | `ADMIN-DEMO-01` or `admin.a@sdicusasa.test` |
| Accountant | `/admin` | `ACC-DEMO-01` |
| Teacher (Class 7-A Math/Sci) | `/teacher` | `EMP-DEMO-001` |
| Teacher (Class 6-A Math only) | `/teacher` | `EMP-DEMO-002` |
| Student 1 (Promoted 6-A -> 7-A) | `/student` | `ADM-DEMO-001` |
| Parent / Guardian (2 children) | `/parent` | `parent.a@sdicusasa.test` or `9000000010` |
| School B Student (Tenant Test) | `/student` | `ADM-B-001` |
