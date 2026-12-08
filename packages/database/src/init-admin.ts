import { db, users, closeDatabasePool } from './index';
import bcrypt from 'bcrypt';
import { eq } from 'drizzle-orm';
import crypto from 'crypto';
import * as dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export async function initAdmin() {
  console.log('🛡️  SDICUSASA SMS — Production Admin Initialization');

  const adminEmail = process.env.ADMIN_EMAIL || 'admin@sdicusasa.edu.in';
  let adminPassword = process.env.ADMIN_INITIAL_PASSWORD;
  let generated = false;

  if (!adminPassword) {
    // Generate secure random 24-character password if not supplied
    adminPassword = crypto.randomBytes(16).toString('base64url');
    generated = true;
  }

  try {
    const existing = await db.query.users.findFirst({
      where: eq(users.email, adminEmail),
    });

    if (existing) {
      console.log(`ℹ️  Admin account '${adminEmail}' already exists. No modifications made.`);
      return;
    }

    const passwordHash = await bcrypt.hash(adminPassword, 10);

    const [adminUser] = await db
      .insert(users)
      .values({
        email: adminEmail,
        passwordHash,
        role: 'admin',
        status: 'active',
      })
      .returning({ id: users.id, email: users.email });

    console.log('\n==================================================');
    console.log('✅ PRODUCTION ADMIN ACCOUNT INITIALIZED SUCCESSFULLY');
    console.log('==================================================');
    console.log(`ID:       ${adminUser.id}`);
    console.log(`Email:    ${adminUser.email}`);
    if (generated) {
      console.log(`Password: ${adminPassword}`);
      console.log('⚠️  SAVE THIS PASSWORD NOW! It will not be shown again.');
    } else {
      console.log('Password: (Using value from ADMIN_INITIAL_PASSWORD environment variable)');
    }
    console.log('==================================================\n');
  } catch (err) {
    console.error('❌ Failed to initialize admin account:', err);
    throw err;
  } finally {
    await closeDatabasePool();
  }
}
initAdmin().catch(() => {
  process.exit(1);
});