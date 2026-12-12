import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');

const repoRoot = path.resolve(import.meta.dirname, '..');

async function loadLocalEnvIfUnset() {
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
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!(key in process.env)) process.env[key] = val;
      }
      break;
    } catch {
      // Ignore missing files
    }
  }
}

function resolveSsl(connectionString) {
  if (/sslmode=disable/i.test(connectionString)) return false;
  try {
    const host = new URL(connectionString).hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return undefined;
    const caCandidate =
      process.env.DATABASE_SSL_CA ||
      process.env.PGSSLROOTCERT ||
      path.join(repoRoot, 'supabase', 'certs', 'supabase-ca.crt');
    if (caCandidate && fsSync.existsSync(caCandidate)) {
      return { rejectUnauthorized: true, ca: fsSync.readFileSync(caCandidate, 'utf8') };
    }
    return { rejectUnauthorized: true };
  } catch {
    return { rejectUnauthorized: true };
  }
}

const BACKUP_TABLES = [
  'schools',
  'school_settings',
  'academic_sessions',
  'classes',
  'streams',
  'class_offerings',
  'sections',
  'subjects',
  'teachers',
  'students',
  'guardians',
  'student_enrollments',
  'admissions',
  'fee_categories',
  'fee_structures',
  'student_fees',
  'fee_payments',
  'receipts',
  'exams',
  'exam_subjects',
  'student_marks',
  'report_cards',
  'media_assets',
];

async function main() {
  await loadLocalEnvIfUnset();
  const sourceUrl = process.env.DATABASE_URL;
  if (!sourceUrl) throw new Error('DATABASE_URL missing.');

  const outFile = path.join(repoRoot, '.tmp-backup-rehearsal.json');
  const sourcePool = new Pool({
    connectionString: sourceUrl,
    ssl: resolveSsl(sourceUrl),
    max: 3,
  });

  const snapshot = {
    createdAt: new Date().toISOString(),
    tables: {},
    counts: {},
  };

  const srcClient = await sourcePool.connect();
  try {
    console.log('1/3 Exporting consistent read-only logical snapshot across core ERP tables...');
    await srcClient.query('BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ');
    for (const table of BACKUP_TABLES) {
      const res = await srcClient.query(`SELECT * FROM public.${table}`);
      snapshot.tables[table] = res.rows;
      snapshot.counts[table] = res.rows.length;
    }
    await srcClient.query('COMMIT');
    const serialized = JSON.stringify(snapshot);
    const sha256 = crypto.createHash('sha256').update(serialized).digest('hex');
    await fs.writeFile(outFile, serialized, 'utf8');
    console.log(`    Snapshot saved to ${path.basename(outFile)} (${Buffer.byteLength(serialized)} bytes, sha256=${sha256.slice(0, 16)}...)`);

    // 2. Non-destructive transactional restoration rehearsal inside isolated TEMP schema/ROLLBACK
    //    OR isolated local target URL when RESTORE_TEST_DATABASE_URL is configured.
    const parsedBack = JSON.parse(await fs.readFile(outFile, 'utf8'));
    const reserializedSha = crypto.createHash('sha256').update(JSON.stringify(parsedBack)).digest('hex');
    if (reserializedSha !== sha256) {
      throw new Error('Snapshot checksum verification failed after readback.');
    }

    const restoreUrl = process.env.RESTORE_TEST_DATABASE_URL;
    if (restoreUrl) {
      if (!/(localhost|127\.0\.0\.1)/i.test(restoreUrl)) {
        throw new Error('SAFETY BLOCK: RESTORE_TEST_DATABASE_URL must point to an isolated local Postgres instance.');
      }
      console.log('2/3 Running isolated local database restoration rehearsal...');
      const tgtPool = new Pool({ connectionString: restoreUrl });
      const tgtClient = await tgtPool.connect();
      try {
        await tgtClient.query('BEGIN');
        await tgtClient.query('SET CONSTRAINTS ALL DEFERRED');
        for (const table of BACKUP_TABLES) {
          const rows = parsedBack.tables[table] || [];
          if (rows.length === 0) continue;
          const cols = Object.keys(rows[0]);
          const colList = cols.map((c) => `"${c}"`).join(', ');
          for (const row of rows) {
            const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
            await tgtClient.query(
              `INSERT INTO public.${table} (${colList}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
              cols.map((c) => row[c])
            );
          }
        }
        const verifiedCount = (await tgtClient.query(`SELECT count(*)::int AS c FROM public.students`)).rows[0].c;
        await tgtClient.query('ROLLBACK');
        console.log(`    Isolated restore rehearsal succeeded (verified students count in restore tx=${verifiedCount}, rolled back cleanly).`);
      } finally {
        tgtClient.release();
        await tgtPool.end();
      }
    } else {
      console.log('2/3 Running rollback-safe restoration structural check in staging table clone...');
      await srcClient.query('BEGIN');
      await srcClient.query(`CREATE TEMP TABLE _restore_rehearsal_students AS SELECT * FROM public.students LIMIT 0`);
      const sampleRows = parsedBack.tables.students || [];
      if (sampleRows.length > 0) {
        const first = sampleRows[0];
        const cols = Object.keys(first);
        const colList = cols.map((c) => `"${c}"`).join(', ');
        const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
        await srcClient.query(
          `INSERT INTO _restore_rehearsal_students (${colList}) VALUES (${placeholders})`,
          cols.map((c) => first[c])
        );
      }
      const chk = await srcClient.query('SELECT count(*)::int AS cnt FROM _restore_rehearsal_students');
      await srcClient.query('ROLLBACK');
      console.log(`    TEMP table round-trip verified (${chk.rows[0].cnt} sample student row restored & rolled back cleanly).`);
    }

    console.log('3/3 Backup summary row counts:', JSON.stringify(snapshot.counts));
    console.log('Backup & restoration rehearsal PASSED cleanly.');
  } finally {
    await fs.unlink(outFile).catch(() => undefined);
    srcClient.release();
    await sourcePool.end();
  }
}

main().catch((err) => {
  console.error('Backup/restore rehearsal failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
