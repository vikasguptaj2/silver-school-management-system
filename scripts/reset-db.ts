import { getDatabasePool, closeDatabasePool } from '../packages/database/src/client';

async function resetDatabase() {
  if (process.env.NODE_ENV === 'production') {
    console.error('🛑 FATAL: Database reset is strictly prohibited in a production environment!');
    process.exit(1);
  }

  console.log('🔄 Connecting to PostgreSQL to reset public schema...');
  try {
    const pool = getDatabasePool();
    const client = await pool.connect();
    try {
      console.log('🗑️  Dropping legacy public schema and all obsolete constraints...');
      await client.query('DROP SCHEMA IF EXISTS public CASCADE;');
      console.log('✨ Creating clean public schema...');
      await client.query('CREATE SCHEMA public;');
      await client.query('GRANT ALL ON SCHEMA public TO postgres;');
      await client.query('GRANT ALL ON SCHEMA public TO public;');
      console.log('✅ PostgreSQL public schema reset successfully! Ready for drizzle-kit push.');
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('❌ Failed to reset PostgreSQL schema:', err);
    process.exit(1);
  } finally {
    await closeDatabasePool();
  }
}

resetDatabase();
