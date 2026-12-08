import { execSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import * as dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

async function restore() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('❌ DATABASE_URL is required in .env');
    process.exit(1);
  }

  const dumpFile = process.argv[2];
  if (!dumpFile) {
    console.error('❌ Usage: tsx scripts/restore-db.ts <path-to-sql-file>');
    process.exit(1);
  }

  const fullPath = path.resolve(process.cwd(), dumpFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`❌ Dump file does not exist: ${fullPath}`);
    process.exit(1);
  }

  console.log(`♻️ Restoring PostgreSQL database from: ${fullPath}`);
  try {
    execSync(`psql "${dbUrl}" -f "${fullPath}"`, {
      stdio: 'inherit',
    });
    console.log('✅ Database restored successfully!');
  } catch (err) {
    console.error('❌ Restore failed. Ensure psql is installed in PATH.', err);
  }
}

restore();
