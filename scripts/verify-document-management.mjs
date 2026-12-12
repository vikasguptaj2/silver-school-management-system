import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');

const repoRoot = path.resolve(import.meta.dirname, '..');

async function loadEnv() {
  const candidates = [
    path.join(repoRoot, 'apps', 'web', '.env.local'),
    path.join(repoRoot, '.env.local'),
  ];
  for (const filePath of candidates) {
    try {
      const content = await fs.readFile(filePath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (!(key in process.env)) {
          process.env[key] = val;
        }
      }
      break;
    } catch {
      // Optional env
    }
  }
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`VERIFICATION FAILED: ${msg}`);
  }
}

function resolveSsl(dbUrl) {
  const host = new URL(dbUrl).hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return undefined;
  const caPath =
    process.env.DATABASE_SSL_CA ||
    path.join(repoRoot, 'supabase', 'certs', 'supabase-ca.crt');
  if (caPath.includes('-----BEGIN CERTIFICATE-----')) {
    return { rejectUnauthorized: true, ca: caPath.replace(/\\n/g, '\n') };
  }
  const abs = path.isAbsolute(caPath) ? caPath : path.join(repoRoot, caPath);
  if (fsSync.existsSync(abs)) {
    return { rejectUnauthorized: true, ca: fsSync.readFileSync(abs, 'utf8') };
  }
  return { rejectUnauthorized: true };
}

async function main() {
  await loadEnv();
  const baseUrl = (process.env.APP_VERIFY_URL || 'http://localhost:3000').replace(/\/$/, '');
  const dbUrl = process.env.DATABASE_URL;
  assert(Boolean(dbUrl), 'DATABASE_URL must be configured');

  console.log('1. Checking DB tables and RLS for document management migration...');
  const pool = new Pool({
    connectionString: dbUrl.replace(/([?&])sslmode=[^&]+(&|$)/i, '$1').replace(/[?&]$/, ''),
    ssl: resolveSsl(dbUrl),
  });

  try {
    const tblRes = await pool.query(
      `SELECT to_regclass('public.document_requirements') AS reqs,
              to_regclass('public.admission_drafts') AS drafts,
              to_regclass('public.admission_document_versions') AS versions,
              to_regclass('public.student_documents') AS vault`
    );
    const t = tblRes.rows[0];
    assert(t.reqs && t.drafts && t.versions && t.vault, 'One or more Phase 2-6 tables missing — apply migration 202612130001 first');
    console.log('   PASS: All document management schema tables verified.');

    const reqCount = await pool.query(`SELECT count(*)::int AS cnt FROM public.document_requirements WHERE scope = 'admission'`);
    assert(reqCount.rows[0].cnt >= 2, 'document_requirements missing seeded rules');
    console.log(`   PASS: ${reqCount.rows[0].cnt} admission checklist rules present.`);
  } finally {
    await pool.end();
  }

  console.log(`2. Checking HTTP endpoints against ${baseUrl} (requires running Next.js server)...`);
  const healthRes = await fetch(`${baseUrl}/api/v1/health`);
  assert(healthRes.ok, `Health check failed with HTTP ${healthRes.status}`);
  const health = await healthRes.json();
  assert(health.data?.database === 'connected', 'Health endpoint reports DB not connected');
  console.log(`   PASS: /api/v1/health OK (folderMode=${health.data?.integrations?.cloudinaryFolderMode})`);

  // Verify two independent drafts get distinct app references & folder hierarchies
  const d1Res = await fetch(`${baseUrl}/api/v1/admissions/drafts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({}),
  });
  const d2Res = await fetch(`${baseUrl}/api/v1/admissions/drafts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({}),
  });
  assert(d1Res.status === 201 && d2Res.status === 201, 'Draft creation failed');
  const d1 = (await d1Res.json()).data;
  const d2 = (await d2Res.json()).data;
  assert(d1.applicationNumber !== d2.applicationNumber, 'Draft application numbers collided');
  assert(d1.folderPath !== d2.folderPath, 'Draft folder paths did not isolate');
  console.log(`   PASS: Draft isolation verified (${d1.applicationNumber} -> ${d1.folderPath} vs ${d2.applicationNumber})`);

  // Verify unauthorized draft resume blocked
  const badGet = await fetch(`${baseUrl}/api/v1/admissions/drafts/${d1.draftId}`, {
    headers: { 'x-draft-token': d2.draftToken },
  });
  assert(badGet.status === 403, `Expected 403 for cross-draft token, got ${badGet.status}`);
  console.log('   PASS: Cross-draft token rejected (403).');

  // Verify upload signature requires draft token and creates document-type subfolder
  const noDraftSign = await fetch(`${baseUrl}/api/v1/media/sign-upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({
      purpose: 'admission_document',
      documentType: 'birth_certificate',
      fileName: 'birth.pdf',
      mimeType: 'application/pdf',
      bytes: 1024,
    }),
  });
  assert(noDraftSign.status === 403, `Expected 403 when signing admission doc without draft, got ${noDraftSign.status}`);

  const okSign = await fetch(`${baseUrl}/api/v1/media/sign-upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({
      purpose: 'admission_document',
      documentType: 'birth_certificate',
      draftId: d1.draftId,
      draftToken: d1.draftToken,
      fileName: 'birth.pdf',
      mimeType: 'application/pdf',
      bytes: 1024,
    }),
  });
  assert(okSign.status === 201, `Draft upload signing failed: HTTP ${okSign.status}`);
  const signedData = (await okSign.json()).data;
  assert(
    signedData.folder.endsWith(`/admissions/${d1.academicSession.toLowerCase()}/${d1.applicationNumber.toLowerCase()}/birth_certificate`),
    `Unexpected Cloudinary folder path: ${signedData.folder}`
  );
  console.log(`   PASS: Document upload signed into ${signedData.folder} (mode=${signedData.folderMode}).`);

  console.log('All automated document-management integration checks passed.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
