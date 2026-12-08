import { execSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import * as dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

async function backup() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('❌ DATABASE_URL is required in .env');
    process.exit(1);
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupsDir = path.resolve(process.cwd(), 'backups');
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }

  const dumpPath = path.join(backupsDir, `sms_backup_${timestamp}.sql`);
  console.log(`📦 Creating PostgreSQL database backup at: ${dumpPath}`);

  try {
    // Attempt local pg_dump first; if not in host PATH, attempt docker container execution
    try {
      execSync(`pg_dump "${dbUrl}" --clean --if-exists -f "${dumpPath}"`, {
        stdio: 'inherit',
      });
    } catch {
      console.log('ℹ️ Local pg_dump not found in host PATH. Attempting backup via Docker container sdicusasa-postgres...');
      const dbName = process.env.POSTGRES_DB || 'sdicusasa_sms';
      const dbUser = process.env.POSTGRES_USER || 'postgres';
      execSync(`docker exec sdicusasa-postgres pg_dump -U "${dbUser}" --clean --if-exists "${dbName}" > "${dumpPath}"`, {
        stdio: 'inherit',
        shell: true as any,
      });
    }
    console.log('✅ Backup completed successfully at:', dumpPath);
  } catch (err) {
    console.error('❌ Database backup failed. Ensure either local pg_dump is available or Docker container sdicusasa-postgres is running.', err);
  }
}

backup();
