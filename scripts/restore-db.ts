import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function restore() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('DATABASE_URL environment variable is required.');
    process.exit(1);
  }

  if (/supabase\.co/i.test(dbUrl) && process.env.ALLOW_REMOTE_DB_RESTORE !== 'true') {
    console.error('SAFETY BLOCK: Refusing to restore dump onto remote Supabase without ALLOW_REMOTE_DB_RESTORE=true.');
    process.exit(1);
  }

  const dumpFile = process.argv[2];
  if (!dumpFile) {
    console.error('Usage: node scripts/restore-db.ts <path-to-sql-dump>');
    process.exit(1);
  }

  const fullPath = path.resolve(process.cwd(), dumpFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`Dump file does not exist: ${fullPath}`);
    process.exit(1);
  }

  console.log(`Restoring PostgreSQL backup from ${fullPath}...`);
  execSync(`psql "${dbUrl}" -v ON_ERROR_STOP=1 -f "${fullPath}"`, {
    stdio: 'inherit',
  });
  console.log('Database restore finished cleanly.');
}

restore();
