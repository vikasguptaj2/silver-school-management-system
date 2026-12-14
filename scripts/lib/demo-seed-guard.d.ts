export const DEMO_EMAIL_DOMAIN: string;

export function isSyntheticDemoEmail(email: unknown): boolean;
export function extractSupabaseUrlProjectRef(supabaseUrl: string | undefined): string | null;
export function extractDatabaseProjectRef(databaseUrl: string | undefined): string | null;

export interface DemoSeedSafetyResult {
  dryRun: boolean;
  cleanupDemo: boolean;
  confirmCleanup: boolean;
  resetDemoPasswords: boolean;
  schoolCode: string;
  projectRef: string;
  isLocalTarget: boolean;
  suppliedPassword: string;
}

export function evaluateDemoSeedSafety(input: {
  cli?: Record<string, string | undefined>;
  env?: Record<string, string | undefined>;
}): DemoSeedSafetyResult;
