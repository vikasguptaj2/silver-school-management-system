export type SandboxStageStatus = 'PASSED' | 'FAILED' | 'SKIPPED' | 'NOT_VERIFIED';

export interface SandboxStageResult {
  id: number;
  key: string;
  label: string;
  status: SandboxStageStatus;
  detail: string;
}

export interface ProviderWebhookDeliveryResult {
  key: string;
  label: string;
  status: SandboxStageStatus;
  detail: string;
}

export interface RunSandboxVerificationOptions {
  args?: Record<string, string>;
  env?: Record<string, string | undefined>;
  fetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  promptFn?: (question: string, options?: { hidden?: boolean }) => Promise<string>;
  log?: (...args: unknown[]) => void;
  loadLocalEnv?: boolean;
  throwOnFailure?: boolean;
}

export interface SandboxVerificationSummary {
  stage1Passed: boolean;
  loggedIn: boolean;
  stageResults: Record<string, SandboxStageResult>;
  providerWebhookDelivery: ProviderWebhookDeliveryResult;
  summary: {
    passedCount: number;
    failedCount: number;
    skippedCount: number;
    notVerifiedCount: number;
  };
}

export declare const STAGES: Array<{ id: number; key: string; label: string }>;
export declare const PROVIDER_WEBHOOK_DELIVERY_STAGE: { key: string; label: string };
export declare function parseArgs(argv?: string[]): Record<string, string>;
export declare function loadLocalEnvIfUnset(env?: Record<string, string | undefined>): Promise<void>;
export declare function runSandboxVerification(
  options?: RunSandboxVerificationOptions
): Promise<SandboxVerificationSummary>;
