import type { ApiResponse } from '@sdicusasa/shared';

const getBaseUrl = (): string => {
  if (typeof window !== 'undefined') {
    return '/api/v1';
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  return `${appUrl.replace(/\/$/, '')}/api/v1`;
};

const API_BASE_URL = getBaseUrl();

export interface ApiRequestError extends Error {
  status?: number;
  code?: string;
  requestId?: string;
  fields?: unknown;
  retryable?: boolean;
}

export function formatApiError(err: unknown, fallback = 'Operation failed. Please try again.'): string {
  if (!err || typeof err !== 'object') {
    return fallback;
  }
  const apiErr = err as Partial<ApiRequestError>;
  const msg = typeof apiErr.message === 'string' && apiErr.message.trim() ? apiErr.message.trim() : fallback;
  if (apiErr.requestId && !msg.includes(apiErr.requestId)) {
    return `${msg} (Ref: ${apiErr.requestId})`;
  }
  return msg;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
class ApiClient {
  private publicCache = new Map<string, { data: unknown; expiresAt: number }>();
  private publicInFlight = new Map<string, Promise<unknown>>();
  private authRequestGeneration = 1;
  private activeAuthControllers = new Set<AbortController>();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('sms-auth-context-changed', () => {
        this.advanceAuthRequestGeneration(true);
      });
      window.addEventListener('site-config-updated', () => {
        this.invalidatePublicCache('/school-settings');
      });
    }
  }

  getAuthRequestGeneration(): number {
    return this.authRequestGeneration;
  }

  advanceAuthRequestGeneration(abortInFlight = true): number {
    this.authRequestGeneration += 1;
    if (abortInFlight) {
      for (const controller of Array.from(this.activeAuthControllers)) {
        try {
          controller.abort();
        } catch {
          // Ignore abort errors on settled controllers
        }
      }
      this.activeAuthControllers.clear();
    }
    return this.authRequestGeneration;
  }

  private invalidatePublicCache(prefix?: string): void {
    if (!prefix) {
      this.publicCache.clear();
      return;
    }
    for (const key of this.publicCache.keys()) {
      if (key.startsWith(prefix)) {
        this.publicCache.delete(key);
      }
    }
  }

  private async requestCachedPublic<T>(
    endpoint: string,
    ttlMs: number,
    signal?: AbortSignal,
    bypassCache = false
  ): Promise<T> {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const now = Date.now();
    if (!bypassCache) {
      const cached = this.publicCache.get(endpoint);
      if (cached && cached.expiresAt > now) {
        return cached.data as T;
      }
    } else {
      this.publicCache.delete(endpoint);
    }

    let pending = this.publicInFlight.get(endpoint) as Promise<T> | undefined;
    if (!pending) {
      // Do not tie transient unmount AbortSignals directly to shared public requests
      // so React StrictMode double-mounts coalesce cleanly into one HTTP request.
      pending = this.request<T>(endpoint)
        .then((res) => {
          this.publicCache.set(endpoint, { data: res, expiresAt: Date.now() + ttlMs });
          return res;
        })
        .finally(() => {
          this.publicInFlight.delete(endpoint);
        });
      this.publicInFlight.set(endpoint, pending);
    }

    if (!signal) {
      return pending;
    }

    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
      pending!.then(
        (val) => {
          signal.removeEventListener('abort', onAbort);
          resolve(val);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        }
      );
    });
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit & { idempotencyKey?: string } = {}
  ): Promise<T> {
    const requestGen = this.authRequestGeneration;
    const isAuthLifecycleEndpoint =
      endpoint.startsWith('/auth/login') || endpoint.startsWith('/auth/logout');
    const isPublicEndpoint =
      endpoint.startsWith('/health') ||
      endpoint.startsWith('/school-settings') ||
      endpoint.startsWith('/notices/public');
    const trackController = !isAuthLifecycleEndpoint && !isPublicEndpoint;

    const requestController = new AbortController();
    const callerSignal = options.signal;
    const onCallerAbort = () => {
      requestController.abort(callerSignal?.reason);
    };
    if (callerSignal) {
      if (callerSignal.aborted) {
        requestController.abort(callerSignal.reason);
      } else {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }
    if (trackController) {
      this.activeAuthControllers.add(requestController);
    }

    const headers: Record<string, string> = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      ...(options.headers as Record<string, string>),
    };

    const url = endpoint.startsWith('http')
      ? endpoint
      : `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

    let res: Response;
    try {
      res = await fetch(url, {
        ...options,
        signal: requestController.signal,
        credentials: 'include',
        cache: 'no-store',
        headers,
      });
    } finally {
      if (trackController) {
        this.activeAuthControllers.delete(requestController);
      }
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (
        res.status === 401 &&
        typeof window !== 'undefined' &&
        !endpoint.includes('/auth/login') &&
        !endpoint.includes('/auth/me') &&
        !endpoint.includes('/auth/logout') &&
        !requestController.signal.aborted &&
        requestGen === this.authRequestGeneration
      ) {
        window.dispatchEvent(new Event('auth-session-expired'));
      }
      const errMsg = data?.error?.message || res.statusText || 'API request failed';
      const err: ApiRequestError = new Error(errMsg);
      err.status = res.status;
      err.code = data?.error?.code;
      err.requestId = data?.error?.requestId;
      err.fields = data?.error?.fieldErrors;
      err.retryable = data?.error?.retryable;
      throw err;
    }

    return data as T;
  }

  health = {
    check: () => this.request<ApiResponse<any>>('/health'),
  };

  auth = {
    login: (body: {
      email?: string;
      identifier?: string;
      password: string;
      schoolCode?: string;
      loginContext?: 'admin' | 'teacher' | 'student' | 'parent';
    }) =>
      this.request<ApiResponse<{ user: any; portalPath: string }>>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    logout: () =>
      this.request<ApiResponse<{ loggedOut: boolean }>>('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    me: (signal?: AbortSignal) =>
      this.request<ApiResponse<{ user: any; profile: any }>>('/auth/me', { signal }),
    switchRole: (role: string) =>
      this.request<ApiResponse<{ user: any; portalPath: string }>>('/auth/switch-role', {
        method: 'POST',
        body: JSON.stringify({ role }),
      }),
    changePassword: (body: { currentPassword: string; newPassword: string }) =>
      this.request<ApiResponse<{ success: boolean }>>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  };

  schoolSettings = {
    get: (signal?: AbortSignal, options?: { bypassCache?: boolean }) =>
      this.requestCachedPublic<ApiResponse<any>>(
        '/school-settings',
        30_000,
        signal,
        Boolean(options?.bypassCache)
      ),
    update: async (body: Record<string, unknown>) => {
      const res = await this.request<ApiResponse<any>>('/school-settings', {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      this.invalidatePublicCache('/school-settings');
      return res;
    },
  };

  contact = {
    submit: (body: { name: string; phone?: string; email: string; subject: string; message: string }) =>
      this.request<ApiResponse<{ id: string; message: string }>>('/contact', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    list: () => this.request<ApiResponse<any[]>>('/contact'),
    updateStatus: (id: string, status: 'new' | 'in_progress' | 'resolved' | 'archived') =>
      this.request<ApiResponse<any>>(`/contact/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
  };

  media = {
    signUpload: (body: {
      purpose: string;
      fileName: string;
      mimeType: string;
      bytes: number;
      documentType?: string;
      draftId?: string;
      draftToken?: string;
      applicationNumber?: string;
      trackingToken?: string;
      academicSessionId?: string;
      ownerType?: string;
      ownerId?: string;
    }) =>
      this.request<ApiResponse<any>>('/media/sign-upload', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    finalize: (body: {
      assetId: string;
      publicId: string;
      resourceType: 'image' | 'raw' | 'video';
      format?: string;
      bytes: number;
      width?: number;
      height?: number;
      secureUrl: string;
      cloudinaryAssetId?: string;
      providerVersion?: string | number;
      uploadToken?: string;
    }) =>
      this.request<ApiResponse<any>>('/media/finalize', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getAccessUrl: (
      assetId: string,
      options?: {
        download?: boolean;
        draftId?: string;
        draftToken?: string;
        applicationNumber?: string;
        trackingToken?: string;
      }
    ) => {
      const qs = new URLSearchParams();
      if (options?.download) qs.set('download', '1');
      if (options?.draftId) qs.set('draftId', options.draftId);
      if (options?.applicationNumber) qs.set('applicationNumber', options.applicationNumber);
      const qStr = qs.toString();
      const headers: Record<string, string> = {};
      if (options?.draftToken) headers['x-draft-token'] = options.draftToken;
      if (options?.trackingToken) headers['x-tracking-token'] = options.trackingToken;
      return this.request<
        ApiResponse<{
          url: string;
          deliveryMode: string;
          expiresInSeconds?: number;
          fileName?: string;
          resourceType?: string;
          format?: string;
        }>
      >(`/media/${assetId}/access${qStr ? `?${qStr}` : ''}`, { headers });
    },
  };

  classes = {
    getSessions: (signal?: AbortSignal) => this.request<ApiResponse<any[]>>('/classes/sessions', { signal }),
    createSession: (body: any) =>
      this.request<ApiResponse<any>>('/classes/sessions', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    activateSession: (sessionId: string) =>
      this.request<ApiResponse<any>>(`/classes/sessions/${sessionId}/activate`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    updateSessionStatus: (sessionId: string, status: 'active' | 'closing' | 'archived') =>
      this.request<ApiResponse<any>>(`/classes/sessions/${sessionId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      }),
    list: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/classes${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    getStructure: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(
        `/classes/structure${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    get: (id: string) => this.request<ApiResponse<any>>(`/classes/${id}`),
    update: (id: string, body: any) =>
      this.request<ApiResponse<any>>(`/classes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    create: (body: any) =>
      this.request<ApiResponse<any>>('/classes', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    bootstrapCatalog: (academicSessionId?: string) =>
      this.request<ApiResponse<any>>('/classes', {
        method: 'POST',
        body: JSON.stringify({ action: 'bootstrap_catalog', academicSessionId }),
      }),
    createSection: (body: { classOfferingId: string; name: string; capacity?: number; roomNumber?: string }) =>
      this.request<ApiResponse<any>>('/classes/sections', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getStudents: (
      id: string,
      params?: { academicSessionId?: string; offeringId?: string },
      signal?: AbortSignal
    ) => {
      const qs = new URLSearchParams();
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.offeringId) qs.set('offeringId', params.offeringId);
      const qStr = qs.toString();
      return this.request<ApiResponse<any[]>>(`/classes/${id}/students${qStr ? `?${qStr}` : ''}`, { signal });
    },
    getTeachers: (
      id: string,
      params?: { academicSessionId?: string; offeringId?: string },
      signal?: AbortSignal
    ) => {
      const qs = new URLSearchParams();
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.offeringId) qs.set('offeringId', params.offeringId);
      const qStr = qs.toString();
      return this.request<ApiResponse<any[]>>(`/classes/${id}/teachers${qStr ? `?${qStr}` : ''}`, { signal });
    },
    getSubjects: (classOfferingId?: string) =>
      this.request<ApiResponse<any[]>>(
        `/classes/subjects${classOfferingId ? `?classOfferingId=${encodeURIComponent(classOfferingId)}` : ''}`
      ),
    createSubject: (body: any) =>
      this.request<ApiResponse<any>>('/classes/subjects', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getAllocations: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/classes/allocations${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    assignTeacher: (body: any) =>
      this.request<ApiResponse<any>>('/classes/allocations', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    revokeAllocation: (id: string) =>
      this.request<ApiResponse<any>>(`/classes/allocations/${id}`, {
        method: 'DELETE',
      }),
    deleteAllocation: (id: string) =>
      this.request<ApiResponse<any>>(`/classes/allocations/${id}`, {
        method: 'DELETE',
      }),
  };

  admissions = {
    getRequirements: (scope: 'admission' | 'student_vault' = 'admission', includeInactive = false) =>
      this.request<ApiResponse<any[]>>(
        `/admissions/requirements?scope=${scope}${includeInactive ? '&includeInactive=1' : ''}`
      ),
    updateRequirements: (body: {
      scope: 'admission' | 'student_vault';
      requirements: Array<{
        documentType: string;
        displayLabel: string;
        description?: string | null;
        isRequired: boolean;
        isActive: boolean;
        maxBytes?: number;
        displayOrder?: number;
      }>;
    }) =>
      this.request<ApiResponse<any[]>>('/admissions/requirements', {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    createDraft: (body?: { academicSession?: string; academicSessionId?: string; schoolCode?: string }) =>
      this.request<ApiResponse<any>>('/admissions/drafts', {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }),
    getDraft: (draftId: string, draftToken: string) =>
      this.request<ApiResponse<any>>(`/admissions/drafts/${encodeURIComponent(draftId)}`, {
        headers: { 'x-draft-token': draftToken },
      }),
    updateDraft: (
      draftId: string,
      draftToken: string,
      body: { currentStep?: number; formSnapshot?: Record<string, unknown> }
    ) =>
      this.request<ApiResponse<any>>(`/admissions/drafts/${encodeURIComponent(draftId)}`, {
        method: 'PATCH',
        headers: { 'x-draft-token': draftToken },
        body: JSON.stringify(body),
      }),
    getUploadParams: (fileName = 'document.pdf', mimeType = 'application/pdf', bytes = 1048576) =>
      this.request<ApiResponse<any>>(
        `/admissions/upload-params?fileName=${encodeURIComponent(fileName)}&mimeType=${encodeURIComponent(mimeType)}&bytes=${bytes}`
      ),
    submit: (body: any) =>
      this.request<ApiResponse<any>>('/admissions', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    lookupStatus: (body: { applicationNumber: string; trackingToken: string }) =>
      this.request<ApiResponse<any>>('/admissions/status', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    resubmitCorrectionDocs: (body: {
      applicationNumber: string;
      trackingToken: string;
      documents: Array<{ mediaAssetId: string; documentType: string; uploadToken: string }>;
      applicantRemarks?: string;
    }) =>
      this.request<ApiResponse<any>>('/admissions/status/resubmit', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    list: (
      params?: {
        status?: string;
        classId?: string;
        applyingForClass?: string;
        academicSessionId?: string;
        search?: string;
        page?: number;
        limit?: number;
      },
      signal?: AbortSignal
    ) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      if (params?.classId) qs.set('classId', params.classId);
      if (params?.applyingForClass) qs.set('applyingForClass', params.applyingForClass);
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.search) qs.set('search', params.search);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      return this.request<ApiResponse<any[]>>(`/admissions?${qs.toString()}`, { signal });
    },
    get: (id: string, signal?: AbortSignal) => this.request<ApiResponse<any>>(`/admissions/${id}`, { signal }),
    reviewDocument: (
      admissionId: string,
      documentId: string,
      body: { status: 'pending' | 'verified' | 'rejected' | 'correction_requested'; remarks?: string }
    ) =>
      this.request<ApiResponse<any>>(
        `/admissions/${encodeURIComponent(admissionId)}/documents/${encodeURIComponent(documentId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        }
      ),
    getExportZipUrl: (admissionId: string) =>
      `/api/v1/admissions/${encodeURIComponent(admissionId)}/export`,
    reviewStatus: (id: string, body: { status: 'under_review' | 'correction_requested' | 'rejected' | 'cancelled'; remarks?: string }) =>
      this.request<ApiResponse<any>>(`/admissions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    updateStatus: (
      id: string,
      body: { status: string; remarks?: string; adminRemarks?: string | null; sectionId?: string; initialPassword?: string }
    ) => {
      const resolvedRemarks = body.remarks ?? body.adminRemarks ?? undefined;
      if (body.status === 'approved') {
        return this.request<ApiResponse<any>>(`/admissions/${id}/approve`, {
          method: 'POST',
          body: JSON.stringify({
            remarks: resolvedRemarks,
            sectionId: body.sectionId,
            initialPassword: body.initialPassword,
          }),
        });
      }
      return this.request<ApiResponse<any>>(`/admissions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: body.status, remarks: resolvedRemarks }),
      });
    },
    approveAndEnroll: (
      id: string,
      body?: { sectionId?: string; rollNumber?: string; remarks?: string; initialPassword?: string },
      idempotencyKey?: string
    ) =>
      this.request<ApiResponse<any>>(`/admissions/${id}/approve`, {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
        idempotencyKey,
      }),
    retryProvisioning: (id: string) =>
      this.request<ApiResponse<any>>(`/admissions/${id}/retry-provisioning`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
  };

  students = {
    list: (params?: { academicSessionId?: string; classOfferingId?: string; classId?: string; sectionId?: string; search?: string; page?: number; limit?: number }, signal?: AbortSignal) => {
      const qs = new URLSearchParams();
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.classOfferingId) qs.set('classOfferingId', params.classOfferingId);
      if (params?.classId) qs.set('classId', params.classId);
      if (params?.sectionId) qs.set('sectionId', params.sectionId);
      if (params?.search) qs.set('search', params.search);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      return this.request<ApiResponse<any[]>>(`/students?${qs.toString()}`, { signal });
    },
    get: (id: string) => this.request<ApiResponse<any>>(`/students/${id}`),
    getHistory: (id: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(`/students/${id}`, { signal }),
    create: (body: any) =>
      this.request<ApiResponse<any>>('/students', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: any) =>
      this.request<ApiResponse<any>>(`/students/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    delete: (id: string) =>
      this.request<ApiResponse<any>>(`/students/${id}`, {
        method: 'DELETE',
      }),
    setPassword: (id: string, newPassword?: string) =>
      this.request<ApiResponse<{ reset: boolean; temporaryPassword: string; wasGenerated: boolean }>>(
        `/students/${id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify(newPassword ? { newPassword } : {}),
        }
      ),
    retryProvisioning: (id: string, body?: { initialPassword?: string }) =>
      this.request<ApiResponse<any>>(`/students/${id}/retry-provisioning`, {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }),
    getDocuments: (id: string, academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/students/${encodeURIComponent(id)}/documents${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    attachDocument: (
      id: string,
      body: {
        mediaAssetId: string;
        documentType: string;
        title: string;
        academicSessionId?: string | null;
        isVisibleToStudent?: boolean;
        isVisibleToGuardian?: boolean;
      }
    ) =>
      this.request<ApiResponse<any>>(`/students/${encodeURIComponent(id)}/documents`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    lifecycleAction: (
      id: string,
      body: {
        action: 'section_transfer' | 'stream_change' | 'withdraw' | 'readmission';
        enrollmentId?: string;
        academicSessionId?: string;
        targetOfferingId?: string;
        targetSectionId?: string;
        rollNumber?: string | null;
        reason: string;
      }
    ) =>
      this.request<ApiResponse<any>>(`/students/${id}/lifecycle`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    bulkImport: (body: { academicSessionId: string; dryRun: boolean; provisionAccounts?: boolean; rows: any[] }) =>
      this.request<ApiResponse<any>>('/students/import', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  };

  guardians = {
    myChildren: (signal?: AbortSignal) => this.request<ApiResponse<any[]>>('/guardians', { signal }),
    listAdmin: (params?: { search?: string; status?: string; academicSessionId?: string }, signal?: AbortSignal) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      if (params?.status) qs.set('status', params.status);
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      const q = qs.toString();
      return this.request<ApiResponse<any[]>>(`/guardians${q ? `?${q}` : ''}`, { signal });
    },
    inviteAndLink: (body: any) =>
      this.request<ApiResponse<any>>('/guardians', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (
      guardianId: string,
      body: {
        action: 'set_status' | 'update_link' | 'provision_account';
        status?: 'active' | 'inactive' | 'suspended';
        linkId?: string;
        accessScope?: 'full' | 'academics_only' | 'fees_only';
        verificationStatus?: 'verified' | 'revoked';
        isPrimary?: boolean;
        initialPassword?: string;
      }
    ) =>
      this.request<ApiResponse<any>>(`/admin/guardians/${guardianId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    setPassword: (guardianId: string, newPassword?: string) =>
      this.request<ApiResponse<{ reset: boolean; temporaryPassword: string; wasGenerated: boolean }>>(
        `/admin/guardians/${guardianId}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify(newPassword ? { newPassword } : {}),
        }
      ),
    revokeLink: (linkId: string, reason: string) =>
      this.request<ApiResponse<any>>(`/guardians/${linkId}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
  };

  teachers = {
    getDashboard: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(
        `/teachers/dashboard${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    list: (params?: { search?: string; status?: string; limit?: number }, signal?: AbortSignal) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      if (params?.status && params.status !== 'all') qs.set('status', params.status);
      if (params?.limit) qs.set('limit', String(params.limit));
      const q = qs.toString();
      return this.request<ApiResponse<any[]>>(`/teachers${q ? `?${q}` : ''}`, { signal });
    },
    get: (id: string) => this.request<ApiResponse<any>>(`/teachers/${id}`),
    create: (body: any) =>
      this.request<ApiResponse<any>>('/teachers', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: any) =>
      this.request<ApiResponse<any>>(`/teachers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    delete: (id: string) =>
      this.request<ApiResponse<any>>(`/teachers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'inactive' }),
      }),
    setPassword: (id: string, newPassword?: string) =>
      this.request<ApiResponse<{ reset: boolean; temporaryPassword: string; wasGenerated: boolean }>>(
        `/teachers/${id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify(newPassword ? { newPassword } : {}),
        }
      ),
    retryProvisioning: (id: string, body?: { email?: string; initialPassword?: string }) =>
      this.request<ApiResponse<any>>(`/teachers/${id}/retry-provisioning`, {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }),
    getPermissions: (id: string) => this.request<ApiResponse<any>>(`/teachers/${id}/permissions`),
    updatePermissions: (
      id: string,
      body: { roles: string[]; permissions: string[]; accountStatus?: 'active' | 'inactive' | 'suspended' }
    ) =>
      this.request<ApiResponse<any>>(`/teachers/${id}/permissions`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
  };

  promotions = {
    getCohort: (
      params: {
        sourceSessionId: string;
        targetSessionId?: string;
        classOfferingId?: string;
        sectionId?: string;
        search?: string;
        status?: string;
        page?: number;
        limit?: number;
      },
      signal?: AbortSignal
    ) => {
      const qs = new URLSearchParams({ sourceSessionId: params.sourceSessionId });
      if (params.targetSessionId) qs.set('targetSessionId', params.targetSessionId);
      if (params.classOfferingId) qs.set('classOfferingId', params.classOfferingId);
      if (params.sectionId) qs.set('sectionId', params.sectionId);
      if (params.search) qs.set('search', params.search);
      if (params.status) qs.set('status', params.status);
      if (params.page) qs.set('page', String(params.page));
      if (params.limit) qs.set('limit', String(params.limit));
      return this.request<ApiResponse<any[]>>(`/promotions/cohort?${qs.toString()}`, { signal });
    },
    preview: (body: any) =>
      this.request<ApiResponse<any>>('/promotions/preview', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    execute: (body: any, idempotencyKey: string) =>
      this.request<ApiResponse<any>>('/promotions/execute', {
        method: 'POST',
        body: JSON.stringify(body),
        idempotencyKey,
      }),
  };

  attendance = {
    getRoster: (academicSessionId: string, sectionId: string, date: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/attendance?academicSessionId=${encodeURIComponent(academicSessionId)}&sectionId=${encodeURIComponent(sectionId)}&date=${encodeURIComponent(date)}`,
        { signal }
      ),
    list: (params?: { date?: string; classId?: string; sectionId?: string; academicSessionId?: string }, signal?: AbortSignal) => {
      const qs = new URLSearchParams();
      if (params?.date) qs.set('date', params.date);
      if (params?.classId) qs.set('classId', params.classId);
      if (params?.sectionId) qs.set('sectionId', params.sectionId);
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      return this.request<ApiResponse<any[]>>(`/attendance?${qs.toString()}`, { signal });
    },
    bulkMark: (body: any) =>
      this.request<ApiResponse<any>>('/attendance', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getSummary: (studentId: string, academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(
        `/attendance/student/${studentId}${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    getCorrections: (params?: { date?: string; limit?: number }, signal?: AbortSignal) => {
      const qs = new URLSearchParams();
      if (params?.date) qs.set('date', params.date);
      if (params?.limit) qs.set('limit', String(params.limit));
      return this.request<ApiResponse<any[]>>(`/attendance/corrections?${qs.toString()}`, { signal });
    },
    applyCorrection: (body: { attendanceId: string; newStatus: 'present' | 'absent' | 'late' | 'leave' | 'half_day'; remarks?: string; reason: string }) =>
      this.request<ApiResponse<any>>('/attendance/corrections', {
        method: 'POST',
        body: JSON.stringify({ action: 'correct', ...body }),
      }),
    toggleLock: (body: { date: string; isLocked: boolean; classId?: string; sectionId?: string; reason?: string }) =>
      this.request<ApiResponse<any>>('/attendance/corrections', {
        method: 'POST',
        body: JSON.stringify({ action: 'toggle_lock', ...body }),
      }),
  };

  fees = {
    list: (
      params?: {
        academicSessionId?: string;
        month?: string;
        classOfferingId?: string;
        classId?: string;
        sectionId?: string;
        feeCategoryId?: string;
        status?: string;
        search?: string;
        page?: number;
        limit?: number;
      },
      signal?: AbortSignal
    ) => {
      const qs = new URLSearchParams();
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.month) qs.set('month', params.month);
      if (params?.classOfferingId) qs.set('classOfferingId', params.classOfferingId);
      if (params?.classId) qs.set('classId', params.classId);
      if (params?.sectionId) qs.set('sectionId', params.sectionId);
      if (params?.feeCategoryId) qs.set('feeCategoryId', params.feeCategoryId);
      if (params?.status && params.status !== 'all') qs.set('status', params.status);
      if (params?.search) qs.set('search', params.search);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      return this.request<ApiResponse<any[]>>(`/fees?${qs.toString()}`, { signal });
    },
    getStats: (
      paramsOrMonth?:
        | string
        | { academicSessionId?: string; month?: string; classId?: string; classOfferingId?: string; sectionId?: string },
      classIdArg?: string,
      signalArg?: AbortSignal
    ) => {
      const qs = new URLSearchParams();
      if (typeof paramsOrMonth === 'object' && paramsOrMonth !== null) {
        if (paramsOrMonth.academicSessionId) qs.set('academicSessionId', paramsOrMonth.academicSessionId);
        if (paramsOrMonth.month) qs.set('month', paramsOrMonth.month);
        if (paramsOrMonth.classOfferingId) qs.set('classOfferingId', paramsOrMonth.classOfferingId);
        if (paramsOrMonth.classId) qs.set('classId', paramsOrMonth.classId);
        if (paramsOrMonth.sectionId) qs.set('sectionId', paramsOrMonth.sectionId);
      } else {
        if (paramsOrMonth) qs.set('month', paramsOrMonth);
        if (classIdArg) qs.set('classId', classIdArg);
      }
      const qStr = qs.toString();
      return this.request<ApiResponse<any>>(`/fees/stats${qStr ? `?${qStr}` : ''}`, { signal: signalArg });
    },
    getCategories: () => this.request<ApiResponse<any[]>>('/fees/categories'),
    createCategory: (body: { code: string; name: string; description?: string }) =>
      this.request<ApiResponse<any>>('/fees/categories', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getStructures: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/fees/structures${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    createStructure: (body: any) =>
      this.request<ApiResponse<any>>('/fees/structures', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    updateStructure: (id: string, body: any) =>
      this.request<ApiResponse<any>>('/fees/structures', {
        method: 'PATCH',
        body: JSON.stringify({ id, ...body }),
      }),
    generate: (body: { academicSessionId: string; classOfferingId?: string; feeStructureId?: string; periodKey: string; monthLabel?: string; dueDate?: string }, idempotencyKey?: string) =>
      this.request<ApiResponse<any>>('/fees/generate', {
        method: 'POST',
        body: JSON.stringify(body),
        idempotencyKey,
      }),
    applyAdjustment: (body: { studentFeeId: string; adjustmentType: 'discount' | 'waiver' | 'late_fee' | 'correction'; amountPaise: number; reason: string }) =>
      this.request<ApiResponse<any>>('/fees/adjustments', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getCashClosings: (closingDate?: string) =>
      this.request<ApiResponse<any>>(`/fees/cash-closing${closingDate ? `?closingDate=${encodeURIComponent(closingDate)}` : ''}`),
    recordCashClosing: (body: { closingDate: string; declaredCashPaise: number; notes?: string }) =>
      this.request<ApiResponse<any>>('/fees/cash-closing', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getReconciliations: () => this.request<ApiResponse<any>>('/fees/reconciliations'),
    runReconciliation: () =>
      this.request<ApiResponse<any>>('/fees/reconciliations', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    resolveReconciliation: (body: { reconciliationId: string; state: 'resolved' | 'ignored'; resolutionNote: string }) =>
      this.request<ApiResponse<any>>('/fees/reconciliations', {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    getMonthlyFees: async (
      params?: {
        academicSessionId?: string;
        month?: string;
        status?: string;
        classId?: string;
        classOfferingId?: string;
        sectionId?: string;
        search?: string;
        page?: number;
        limit?: number;
      },
      signal?: AbortSignal
    ) => {
      const qs = new URLSearchParams();
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.month) qs.set('month', params.month);
      if (params?.status && params.status !== 'all') qs.set('status', params.status);
      if (params?.classOfferingId) qs.set('classOfferingId', params.classOfferingId);
      if (params?.classId) qs.set('classId', params.classId);
      if (params?.sectionId) qs.set('sectionId', params.sectionId);
      if (params?.search) qs.set('search', params.search);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      const res = await this.request<any>(`/fees?${qs.toString()}`, { signal });
      const items = Array.isArray(res.data) ? res.data : [];
      return {
        ...res,
        data: {
          items,
          total: res?.meta?.total ?? items.length,
          page: res?.meta?.page ?? 1,
          limit: res?.meta?.limit ?? items.length,
        },
      };
    },
    getMonthlyMatrix: (
      params?: { academicSessionId?: string; classId?: string; classOfferingId?: string; search?: string; page?: number; limit?: number },
      signal?: AbortSignal
    ) => {
      const qs = new URLSearchParams();
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.classOfferingId) qs.set('classOfferingId', params.classOfferingId);
      if (params?.classId) qs.set('classId', params.classId);
      if (params?.search) qs.set('search', params.search);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      const qStr = qs.toString();
      return this.request<ApiResponse<any[]>>(`/fees/matrix${qStr ? `?${qStr}` : ''}`, { signal });
    },
    getClassSummary: (
      paramsOrMonth?: string | { academicSessionId?: string; month?: string },
      signal?: AbortSignal
    ) => {
      const qs = new URLSearchParams();
      if (typeof paramsOrMonth === 'object' && paramsOrMonth !== null) {
        if (paramsOrMonth.academicSessionId) qs.set('academicSessionId', paramsOrMonth.academicSessionId);
        if (paramsOrMonth.month) qs.set('month', paramsOrMonth.month);
      } else if (paramsOrMonth) {
        qs.set('month', paramsOrMonth);
      }
      const qStr = qs.toString();
      return this.request<ApiResponse<any[]>>(`/fees/class-summary${qStr ? `?${qStr}` : ''}`, { signal });
    },
    getStudentStatement: (studentId: string, academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(
        `/fees/student/${studentId}${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    getStudentLedger: (studentId: string, academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(
        `/fees/student/${studentId}${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    collectCash: (body: any, idempotencyKey: string) =>
      this.request<ApiResponse<any>>('/fees/payments/cash', {
        method: 'POST',
        body: JSON.stringify(body),
        idempotencyKey,
      }),
    markPaid: (body: { studentId: string; studentFeeId: string; amountPaise: number; paymentDate?: string; remarks?: string }, idempotencyKey?: string) =>
      this.request<ApiResponse<any>>('/fees/payments/cash', {
        method: 'POST',
        body: JSON.stringify({
          studentId: body.studentId,
          allocations: [{ studentFeeId: body.studentFeeId, amountPaise: body.amountPaise }],
          collectionDate: body.paymentDate,
          remarks: body.remarks,
        }),
        idempotencyKey: idempotencyKey || `cash-${body.studentFeeId}-${body.amountPaise}`,
      }),
    createUpiOrder: (body: { studentId: string; allocations: { studentFeeId: string; amountPaise: number }[] }, idempotencyKey: string) =>
      this.request<ApiResponse<any>>('/fees/payments/upi/order', {
        method: 'POST',
        body: JSON.stringify(body),
        idempotencyKey,
      }),
    verifyUpiCheckout: (body: { intentId: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string }) =>
      this.request<ApiResponse<any>>('/fees/payments/upi/verify', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    refreshUpiStatus: (body: {
      intentId?: string;
      paymentId?: string;
      refundId?: string;
      razorpayOrderId?: string;
      razorpayPaymentId?: string;
    }) =>
      this.request<ApiResponse<any>>('/fees/payments/upi/status', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    refundPayment: (paymentId: string, body: { amountPaise: number; reason: string }, idempotencyKey: string) =>
      this.request<ApiResponse<any>>(`/fees/payments/${paymentId}/refund`, {
        method: 'POST',
        body: JSON.stringify(body),
        idempotencyKey,
      }),
  };

  receipts = {
    get: (id: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(`/receipts/${encodeURIComponent(id)}`, { signal }),
  };

  results = {
    listExams: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/results/exams${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    getExams: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/results/exams${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    createExam: (body: any) =>
      this.request<ApiResponse<any>>('/results/exams', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    updateExam: (id: string, body: any) =>
      this.request<ApiResponse<any>>(`/results/exams/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    deleteExam: (id: string) =>
      this.request<ApiResponse<any>>(`/results/exams/${id}`, {
        method: 'DELETE',
      }),
    getSubjects: (examId: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(`/results/subjects?examId=${encodeURIComponent(examId)}`, { signal }),
    getSubjectRoster: (examSubjectId: string, sectionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(
        `/results/subjects?examSubjectId=${encodeURIComponent(examSubjectId)}${sectionId ? `&sectionId=${encodeURIComponent(sectionId)}` : ''}`,
        { signal }
      ),
    submitMarks: (body: any) =>
      this.request<ApiResponse<any>>('/results/marks', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    correctPublishedMarks: (body: {
      examSubjectId: string;
      enrollmentId: string;
      assessmentStatus: 'present' | 'absent' | 'exempt';
      marksObtained: number | null;
      reason: string;
      remarks?: string;
    }) =>
      this.request<ApiResponse<any>>('/results/marks/correct', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    publishExam: (examId: string) =>
      this.request<ApiResponse<any>>(`/results/exams/${examId}/publish`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    reviewExam: (examId: string, decision: 'reviewed' | 'correction_requested', reason?: string) =>
      this.request<ApiResponse<any>>(`/results/exams/${examId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason }),
      }),
    getReportCards: (studentId: string, academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/results/student/${studentId}${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    getReportCard: (params: { studentId: string; academicSessionId?: string }) =>
      this.request<ApiResponse<any[]>>(
        `/results/student/${params.studentId}${params.academicSessionId ? `?academicSessionId=${encodeURIComponent(params.academicSessionId)}` : ''}`
      ),
  };

  timetable = {
    get: (params?: { academicSessionId?: string; sectionId?: string }, signal?: AbortSignal) => {
      const qs = new URLSearchParams();
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.sectionId) qs.set('sectionId', params.sectionId);
      return this.request<ApiResponse<any>>(`/timetable?${qs.toString()}`, { signal });
    },
    createSlot: (body: any) =>
      this.request<ApiResponse<any>>('/timetable', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  };

  homework = {
    list: (params?: { academicSessionId?: string; studentId?: string }, signal?: AbortSignal) => {
      const qs = new URLSearchParams();
      if (params?.academicSessionId) qs.set('academicSessionId', params.academicSessionId);
      if (params?.studentId) qs.set('studentId', params.studentId);
      return this.request<ApiResponse<any[]>>(`/homework?${qs.toString()}`, { signal });
    },
    create: (body: any) =>
      this.request<ApiResponse<any>>('/homework', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    submit: (homeworkId: string, body: { submissionText: string; attachmentAssetId?: string | null }) =>
      this.request<ApiResponse<any>>(`/homework/${encodeURIComponent(homeworkId)}/submit`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    listSubmissions: (homeworkId: string) =>
      this.request<ApiResponse<any[]>>(`/homework/${encodeURIComponent(homeworkId)}/submit`),
    reviewSubmission: (homeworkId: string, body: { submissionId: string; teacherFeedback: string }) =>
      this.request<ApiResponse<any>>(`/homework/${encodeURIComponent(homeworkId)}/submit`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
  };

  certificates = {
    list: (
      paramsOrSignal?: { studentId?: string } | AbortSignal,
      signalArg?: AbortSignal
    ) => {
      const isSignal = paramsOrSignal instanceof AbortSignal;
      const studentId = !isSignal && paramsOrSignal ? paramsOrSignal.studentId : undefined;
      const signal = isSignal ? paramsOrSignal : signalArg;
      return this.request<ApiResponse<any[]>>(
        `/certificates${studentId ? `?studentId=${encodeURIComponent(studentId)}` : ''}`,
        { signal }
      );
    },
    issue: (body: any) =>
      this.request<ApiResponse<any>>('/certificates', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  };

  notices = {
    getPublic: (_params?: any, signal?: AbortSignal) =>
      this.requestCachedPublic<ApiResponse<any[]>>('/notices/public', 15_000, signal),
    listPublic: (_params?: any, signal?: AbortSignal) =>
      this.requestCachedPublic<ApiResponse<any[]>>('/notices/public', 15_000, signal),
    list: (paramsOrCategory?: string | { category?: string; limit?: number }, signal?: AbortSignal) => {
      const cat = typeof paramsOrCategory === 'string' ? paramsOrCategory : paramsOrCategory?.category;
      return this.request<ApiResponse<any[]>>(
        `/notices${cat ? `?category=${encodeURIComponent(cat)}` : ''}`,
        { signal }
      );
    },
    create: async (body: any) => {
      const res = await this.request<ApiResponse<any>>('/notices', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      this.invalidatePublicCache('/notices/public');
      return res;
    },
    delete: async (id: string) => {
      const res = await this.request<ApiResponse<any>>(`/notices/${id}`, {
        method: 'DELETE',
      });
      this.invalidatePublicCache('/notices/public');
      return res;
    },
  };

  events = {
    list: (includeDrafts = false, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(`/events${includeDrafts ? '?includeDrafts=true' : ''}`, { signal }),
  };

  holidays = {
    list: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(
        `/holidays${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
  };

  notifications = {
    list: (signal?: AbortSignal) => this.request<ApiResponse<any[]>>('/notifications', { signal }),
    markAsRead: (id: string) =>
      this.request<ApiResponse<any>>(`/notifications/${id}/read`, {
        method: 'PATCH',
        body: JSON.stringify({}),
      }),
  };

  gallery = {
    getAlbums: (publicOnlyOrOptions?: boolean | { includeDrafts?: boolean }, signal?: AbortSignal) => {
      const includeDrafts =
        typeof publicOnlyOrOptions === 'boolean'
          ? !publicOnlyOrOptions
          : Boolean(publicOnlyOrOptions?.includeDrafts);
      return this.request<ApiResponse<any[]>>(
        `/gallery/albums${includeDrafts ? '?includeDrafts=true' : ''}`,
        { signal }
      );
    },
    getAlbum: (id: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(`/gallery/albums/${id}`, { signal }),
    getSignedUpload: (_folder?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>('/media/sign-upload', {
        method: 'POST',
        signal,
        body: JSON.stringify({
          purpose: 'gallery_image',
          fileName: 'gallery-photo.jpg',
          mimeType: 'image/jpeg',
          bytes: 2 * 1024 * 1024,
        }),
      }),
    createAlbum: (body: any) =>
      this.request<ApiResponse<any>>('/gallery/albums', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    updateAlbum: (id: string, body: any) =>
      this.request<ApiResponse<any>>(`/gallery/albums/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    deleteAlbum: (id: string) =>
      this.request<ApiResponse<any>>(`/gallery/albums/${id}`, {
        method: 'DELETE',
      }),
    addImage: (body: any) =>
      this.request<ApiResponse<any>>('/gallery/images', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    deleteImage: (id: string) =>
      this.request<ApiResponse<any>>(`/gallery/images/${id}`, {
        method: 'DELETE',
      }),
  };

  admin = {
    getDashboard: (academicSessionId?: string, signal?: AbortSignal) =>
      this.request<ApiResponse<any>>(
        `/admin/dashboard${academicSessionId ? `?academicSessionId=${encodeURIComponent(academicSessionId)}` : ''}`,
        { signal }
      ),
    getAuditLogs: (limit = 50, signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>(`/admin/audit-logs?limit=${limit}`, { signal }),
    listStaff: (signal?: AbortSignal) =>
      this.request<ApiResponse<any[]>>('/admin/staff', { signal }),
    getOpsHealth: (signal?: AbortSignal) =>
      this.request<ApiResponse<any>>('/admin/ops-health', { signal }),
    runOpsAction: (body: {
      action: 'process_due' | 'requeue_dead_letter' | 'cleanup_media_dry_run' | 'cleanup_media';
      eventId?: string;
    }) =>
      this.request<ApiResponse<any>>('/admin/ops-health', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    revokeUserSessions: (userId: string, reason?: string) =>
      this.request<ApiResponse<{ revokedCount: number }>>(`/admin/users/${userId}/revoke-sessions`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
  };

  reports = {
    fetch: (
      reportType: string,
      academicSessionIdOrOpts?:
        | string
        | { academicSessionId?: string; page?: number; pageSize?: number },
      signal?: AbortSignal
    ) => {
      const opts =
        typeof academicSessionIdOrOpts === 'string'
          ? { academicSessionId: academicSessionIdOrOpts }
          : academicSessionIdOrOpts || {};
      const qs = new URLSearchParams();
      qs.set('format', 'json');
      if (opts.academicSessionId) qs.set('academicSessionId', opts.academicSessionId);
      if (opts.page) qs.set('page', String(opts.page));
      if (opts.pageSize) qs.set('pageSize', String(opts.pageSize));
      return this.request<ApiResponse<any>>(
        `/reports/${encodeURIComponent(reportType)}?${qs.toString()}`,
        { signal }
      );
    },
    getCsvUrl: (reportType: string, academicSessionId?: string) => {
      const qs = new URLSearchParams();
      qs.set('format', 'csv');
      if (academicSessionId) qs.set('academicSessionId', academicSessionId);
      return `/api/v1/reports/${encodeURIComponent(reportType)}?${qs.toString()}`;
    },
  };
}

export const api = new ApiClient();
