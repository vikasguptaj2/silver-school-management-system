# SDICUSASA SMS — Production Deployment & Hardening Guide

This document defines the production deployment runbook, security checklists, and disaster recovery procedures for **Samudri Devi Inter College, Usasa, Ballia** (SDICUSASA SMS).

---

## 1. Production Secrets Checklist

Before deploying to the VPS, create a production `.env` file on the VPS. Never commit this file to Git.

| Variable | Requirement | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Enables production caching, performance optimizations, and sanitized error messages |
| `PORT` | `5000` | Internal container port for API |
| `HOST` | `0.0.0.0` | Bound to internal container interface |
| `CORS_ORIGIN` | `https://sdicusasa.edu.in` | Explicit production domain (wildcards prohibited in production) |
| `POSTGRES_USER` | `sdicusasa_admin` | Dedicated production database user |
| `POSTGRES_PASSWORD` | `<random-32-char-password>` | Strong random password |
| `POSTGRES_DB` | `sdicusasa_sms` | Production database name |
| `DATABASE_URL` | `postgresql://sdicusasa_admin:<pass>@postgres:5432/sdicusasa_sms` | Database connection string |
| `JWT_SECRET` | `<random-64-char-string>` | Cryptographic secret for signing auth tokens (minimum 32 characters) |
| `JWT_EXPIRES_IN` | `3d` | Token lifetime (recommended 1-3 days) |
| `CLOUDINARY_CLOUD_NAME` | `<production-cloud-name>` | Production CDN cloud name |
| `CLOUDINARY_API_KEY` | `<production-api-key>` | Production CDN API Key |
| `CLOUDINARY_API_SECRET` | `<production-api-secret>` | Production CDN API Secret (server-side only) |
| `NEXT_PUBLIC_SCHOOL_NAME` | `"SDICUSASA Senior Secondary School"` | Official institution name |
| `NEXT_PUBLIC_SCHOOL_AFFILIATION`| `"Uttar Pradesh Board"` | Official state affiliation |
| `ADMIN_INITIAL_PASSWORD` | `<secure-initial-admin-password>` | Used only by `scripts/init-admin.ts` to bootstrap the admin account |

---

## 2. Production Database Deployment Sequence

Execute this exact sequence when launching a new production instance:

### Step 1: Start PostgreSQL Service
```bash
docker compose up -d postgres
```
Verify PostgreSQL is healthy:
```bash
docker compose ps
```

### Step 2: Generate & Run Versioned Migrations
```bash
pnpm db:generate
pnpm db:migrate
```

### Step 3: Initialize Production Administrator
```bash
pnpm --filter @sdicusasa/database exec tsx ../../scripts/init-admin.ts
```
*(Save the generated administrator password securely in your password manager).*

### Step 4: Build and Start Application Containers
```bash
docker compose up -d --build
```

Verify containers are running:
```bash
docker compose ps
```

---

## 3. Reverse Proxy & Domain Binding (Nginx)

The project includes a production-tested Nginx configuration at `nginx/sdicusasa.conf`.

1. Copy the configuration to your Nginx sites directory:
   ```bash
   sudo cp nginx/sdicusasa.conf /etc/nginx/sites-available/sdicusasa.conf
   sudo ln -s /etc/nginx/sites-available/sdicusasa.conf /etc/nginx/sites-enabled/
   ```
2. Obtain SSL Certificate with Certbot:
   ```bash
   sudo certbot --nginx -d sdicusasa.edu.in -d www.sdicusasa.edu.in
   ```
3. Test configuration and reload:
   ```bash
   sudo nginx -t
   sudo systemctl reload nginx
   ```

---

## 4. Automated Backup & Disaster Recovery

### Manual Backup
To create an immediate timestamped backup:
```bash
pnpm --filter @sdicusasa/database exec tsx ../../scripts/backup-db.ts
```
The backup file will be created under `backups/sms_backup_<timestamp>.sql`.

### Automated Daily Cron Job (VPS)
Add the following entry to root's crontab (`sudo crontab -e`) to backup the database every night at 2:00 AM:
```bash
0 2 * * * cd /home/ubuntu/sdicusasa-sms && docker exec sdicusasa-postgres pg_dump -U postgres --clean --if-exists sdicusasa_sms > /var/backups/sdicusasa/sms_backup_$(date +\%F_\%H\%M).sql
```

### Restoring from Backup
```bash
pnpm --filter @sdicusasa/database exec tsx ../../scripts/restore-db.ts backups/sms_backup_<timestamp>.sql
```

---

## 5. Security Checklist Before Public Launch

- [ ] `JWT_SECRET` generated randomly with at least 64 characters
- [ ] Database credentials (`POSTGRES_PASSWORD`) changed from default
- [ ] Production Cloudinary credentials configured
- [ ] Nginx configured with HTTPS, security headers, and rate limits
- [ ] SSL auto-renewal tested (`sudo certbot renew --dry-run`)
- [ ] Admin password verified and stored in password manager
- [ ] Automated daily backup verified and tested
- [ ] Verified that `reset-db.ts` is guarded against production invocation
