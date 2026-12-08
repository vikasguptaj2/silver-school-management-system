import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function backup() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('DATABASE_URL environment variable is required to run database backup.');
    process.exit(1);
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupsDir = path.resolve(process.cwd(), 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });

  const dumpPath = path.join(backupsDir, `sms_backup_${timestamp}.sql`);
  console.log(`Creating PostgreSQL custom backup at: ${dumpPath}`);

  execSync(`pg_dump "${dbUrl}" --clean --if-exists --no-owner -f "${dumpPath}"`, {
    stdio: 'inherit',
  });
  console.log(`Backup written cleanly to ${dumpPath}`);
}

backup();
