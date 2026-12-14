export * from '../constants/roles';
export * from '../constants/statuses';
export * from '../constants/classes';
export * from '../validation/common';
export * from '../validation/auth';
export * from '../validation/admission';
export * from '../validation/student';
export * from '../validation/teacher';
export * from '../validation/class';
export * from '../validation/attendance';
export * from '../validation/fee';
export * from '../validation/result';
export * from '../validation/notice';
export * from '../validation/event';
export * from '../validation/holiday';
export * from '../validation/gallery';


// Standard API Response structure
export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
  requestId?: string;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  error?: {
    code: string;
    message: string;
    requestId?: string;
    retryable?: boolean;
    fieldErrors?: { field: string; message: string }[];
    details?: unknown;
  };
}

/** @deprecated Legacy Fastify pagination shape; prefer ApiResponse<T[]> with pagination meta. */
export interface PaginatedResponse<T = unknown> {
  success: boolean;
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

/** @deprecated Legacy Fastify JWT payload; SMS 2.0 uses server AuthenticatedActor sessions. */
export interface AuthUserPayload {
  userId: string;
  email: string;
  role: string;
}
