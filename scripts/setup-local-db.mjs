import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Pool } = require('pg');

const repoRoot = path.resolve(import.meta.dirname, '..');
const supabaseDir = path.join(repoRoot, 'supabase');
const databaseUrl =
  process.env.DATABASE_URL ||
  'postgresql://sms_user:sms_password@127.0.0.1:5432/sdicusasa_sms_dev';

async function main() {
  if (/supabase\.co/i.test(databaseUrl) && process.env.ALLOW_REMOTE_SUPABASE_MIGRATION !== 'true') {
    throw new Error(
      'SAFETY BLOCK: DATABASE_URL points to a remote Supabase host. Only localhost/docker or explicitly authorized clean project targets may run setup-local-db.'
    );
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    console.log('1/4 Checking PostgreSQL connectivity...');
    await client.query('SELECT 1');

    const files = [
      { label: 'Local Postgres Auth Compatibility Shim', file: path.join(supabaseDir, 'local_postgres_init.sql') },
      { label: 'Migration 001 (Core Schema)', file: path.join(supabaseDir, 'migrations', '202612080001_sms2_core_schema.sql') },
      { label: 'Migration 002 (Finance, UPI & Ops)', file: path.join(supabaseDir, 'migrations', '202612080002_sms2_finance_media_ops.sql') },
      { label: 'Migration 003 (RLS & Functions)', file: path.join(supabaseDir, 'migrations', '202612080003_sms2_rls_and_functions.sql') },
      { label: 'Synthetic Multi-School Seed', file: path.join(supabaseDir, 'seed.sql') },
    ];

    for (const step of files) {
      console.log(`Executing: ${step.label}...`);
      const sql = await fs.readFile(step.file, 'utf8');
      await client.query(sql);
      console.log(`  OK: ${path.basename(step.file)}`);
    }

    console.log('\nLocal SMS 2.0 database setup completed cleanly!');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Local DB setup failed:', err.message);
  process.exit(1);
});
