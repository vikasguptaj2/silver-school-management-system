# Optional Self-Hosted Nginx Reverse Proxy

> **Primary Deployment Target:** Vercel (`apps/web/vercel.json`) + Managed Supabase + Cloudinary.  
> Nginx is **not required** for local development or Vercel deployments. Use this configuration **only** when self-hosting the Next.js standalone Node.js build on a VPS or on-premise Linux server.

## Architecture Summary

- **Single Upstream Backend:** All SSR pages and `/api/v1/*` + `/api/webhooks/*` route handlers execute inside Next.js on `127.0.0.1:3000`. Legacy Fastify port `5000` is retired and must not be exposed.
- **Webhook Safety:** `/api/webhooks/razorpay` disables request buffering so raw JSON bytes and `x-razorpay-signature` headers reach the Next.js HMAC verifier unchanged.
- **Media Delivery:** Public and authenticated school media are delivered via signed Cloudinary workflows (`res.cloudinary.com`), never buffered in local disk uploads.
- **Cache Discipline:** All `/api/*` endpoints emit `Cache-Control: no-store, private` headers; only hashed `/_next/static/*` build assets use immutable long-term caching.

## Self-Hosting Setup Steps

1. Build the standalone Next.js output from the repository root:
   ```bash
   pnpm install --frozen-lockfile
   pnpm build
   ```
2. Run the Next.js standalone server on `127.0.0.1:3000` (managed by systemd/pm2) with your production environment file:
   ```bash
   PORT=3000 HOSTNAME=127.0.0.1 node apps/web/.next/standalone/apps/web/server.js
   ```
   Ensure static & public assets are linked/copied alongside the standalone output (`apps/web/.next/static` and `apps/web/public`).
3. Copy `school-management.conf.example` and replace `school.example.edu` with your school's real domain:
   ```bash
   sudo cp deploy/nginx/school-management.conf.example /etc/nginx/sites-available/school-management.conf
   sudo ln -s /etc/nginx/sites-available/school-management.conf /etc/nginx/sites-enabled/
   sudo nginx -t
   ```
4. Provision TLS certificates via Certbot (`sudo certbot --nginx -d your-school-domain.example`) and reload Nginx (`sudo systemctl reload nginx`).
5. Ensure scheduled maintenance endpoints (`/api/cron/outbox`, `/api/cron/reconcile-payments`) are triggered periodically via cron with `Authorization: Bearer $CRON_SECRET`.
