import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import path from 'path';
import * as dotenv from 'dotenv';
import * as schema from './schema/index';
import * as relations from './relations';

// Multi-path dotenv resolution to reliably load root .env regardless of CWD
function loadEnv() {
  if (process.env.DATABASE_URL) return;

  const candidatePaths = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env'),
    path.resolve(process.cwd(), '../.env'),
  ];

  for (const envPath of candidatePaths) {
    dotenv.config({ path: envPath });
    if (process.env.DATABASE_URL) break;
  }
}

const { Pool } = pg;

// Combine schema and relations for full Drizzle relational queries
export const fullSchema = { ...schema, ...relations };

let poolInstance: pg.Pool | null = null;
let dbInstance: NodePgDatabase<typeof fullSchema> | null = null;

export function getDatabasePool(connectionString?: string): pg.Pool {
  loadEnv();
  if (!poolInstance) {
    const dbUrl = connectionString || process.env.DATABASE_URL;
    if (!dbUrl) {
      throw new Error('DATABASE_URL is not defined in environment variables');
    }

    poolInstance = new Pool({
      connectionString: dbUrl,
      max: Number(process.env.DB_POOL_MAX || 20),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });

    poolInstance.on('error', (err) => {
      console.error('Unexpected error on idle PostgreSQL client', err);
    });
  }

  return poolInstance;
}

export function getDatabase(connectionString?: string): NodePgDatabase<typeof fullSchema> {
  if (!dbInstance) {
    const pool = getDatabasePool(connectionString);
    dbInstance = drizzle(pool, { schema: fullSchema });
  }

  return dbInstance;
}

// Lazy proxy for db to prevent eager connection initialization on module import
export const db = new Proxy({} as NodePgDatabase<typeof fullSchema>, {
  get(_target, prop, receiver) {
    const instance = getDatabase();
    return Reflect.get(instance, prop, receiver);
  },
});

export async function checkDatabaseConnection(): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  const startTime = Date.now();
  try {
    const pool = getDatabasePool();
    const client = await pool.connect();
    try {
      await client.query('SELECT 1');
      const latencyMs = Date.now() - startTime;
      return { ok: true, latencyMs };
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: errorMsg };
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
    dbInstance = null;
  }
}
