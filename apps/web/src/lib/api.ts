import type {
  LoginInput,
  ChangePasswordInput,
  CreateStudentInput,
  UpdateStudentInput,
  StudentQueryInput,
  CreateTeacherInput,
  UpdateTeacherInput,
  TeacherQueryInput,
  CreateAcademicSessionInput,
  CreateClassInput,
  CreateSubjectInput,
  AssignTeacherInput,
  PublicAdmissionInquiryInput,
  UpdateAdmissionStatusInput,
  MarkSingleAttendanceInput,
  BulkMarkAttendanceInput,
  AttendanceQueryInput,
  CreateFeeCategoryInput,
  CreateFeeStructureInput,
  UpdateFeeStructureInput,
  MarkFeePaidInput,
  FeeQueryInput,
  CreateExamInput,
  CreateExamSubjectInput,
  SubmitSubjectMarksInput,
  ReportCardQueryInput,
  CreateNoticeInput,
  UpdateNoticeInput,
  NoticeQueryInput,
  CreateEventInput,
  UpdateEventInput,
  CreateHolidayInput,
  UpdateHolidayInput,
  CreateGalleryAlbumInput,
  CreateGalleryImageInput,
  ApiResponse,
  PaginatedResponse,
} from '@sdicusasa/shared';

// In the browser, relative path '/api/v1' routes through Nginx reverse proxy seamlessly.
// For SSR or local development without Nginx, fallback to NEXT_PUBLIC_API_URL or localhost.
const getBaseUrl = (): string => {
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL;
  }
  if (typeof window !== 'undefined') {
    return '/api/v1';
  }
  return 'http://localhost:5000/api/v1';
};

const API_BASE_URL = getBaseUrl();

class ApiClient {
  private getToken(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem('sms_auth_token');
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const token = this.getToken();
    const headers: Record<string, string> = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers as Record<string, string>),
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const url = endpoint.startsWith('http')
      ? endpoint
      : `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

    const res = await fetch(url, {
      ...options,
      headers,
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (res.status === 401 || (res.status === 404 && endpoint.includes('/auth/me'))) {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('sms_auth_token');
          localStorage.removeItem('sms_auth_user');
          window.dispatchEvent(new Event('auth-session-expired'));
        }
      }
      const errorMsg = data?.error?.message || res.statusText || 'API request failed';
      const err = new Error(errorMsg) as any;
      err.status = res.status;
      err.fields = data?.error?.fields;
      err.code = data?.error?.code;
      throw err;
    }

    return data;
  }

  // Health
  health = {
    check: () => this.request<ApiResponse<any>>('/health'),
  };

  // Auth
  auth = {
    login: (body: LoginInput) =>
      this.request<ApiResponse<{ token: string; user: any }>>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    me: () => this.request<ApiResponse<{ user: any; profile: any }>>('/auth/me'),
    changePassword: (body: ChangePasswordInput) =>
      this.request<ApiResponse<{ success: boolean }>>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  };

  // Classes & Sessions
  classes = {
    getSessions: () => this.request<ApiResponse<any[]>>('/classes/sessions'),
    createSession: (body: CreateAcademicSessionInput) =>
      this.request<ApiResponse<any>>('/classes/sessions', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    list: () => this.request<ApiResponse<any[]>>('/classes'),
    get: (id: string) => this.request<ApiResponse<any>>(`/classes/${id}`),
    update: (id: string, body: any) =>
      this.request<ApiResponse<any>>(`/classes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    getStudents: (id: string) => this.request<ApiResponse<any[]>>(`/classes/${id}/students`),
    getTeachers: (id: string) => this.request<ApiResponse<any[]>>(`/classes/${id}/teachers`),
    create: (body: CreateClassInput) =>
      this.request<ApiResponse<any>>('/classes', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getSubjects: (classId?: string) =>
      this.request<ApiResponse<any[]>>(`/classes/subjects${classId ? `?classId=${classId}` : ''}`),
    createSubject: (body: CreateSubjectInput) =>
      this.request<ApiResponse<any>>('/classes/subjects', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getAllocations: (teacherId?: string, classId?: string) => {
      const params = new URLSearchParams();
      if (teacherId) params.append('teacherId', teacherId);
      if (classId) params.append('classId', classId);
      return this.request<ApiResponse<any[]>>(`/classes/allocations?${params.toString()}`);
    },
    assignTeacher: (body: AssignTeacherInput) =>
      this.request<ApiResponse<any>>('/classes/allocations', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    deleteAllocation: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/classes/allocations/${id}`, {
        method: 'DELETE',
      }),
  };

  // Students
  students = {
    list: (query: Partial<StudentQueryInput> = {}) => {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') params.append(k, String(v));
      });
      return this.request<PaginatedResponse<any>>(`/students?${params.toString()}`);
    },
    get: (id: string) => this.request<ApiResponse<any>>(`/students/${id}`),
    create: (body: CreateStudentInput) =>
      this.request<ApiResponse<any>>('/students', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: UpdateStudentInput) =>
      this.request<ApiResponse<any>>(`/students/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    delete: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/students/${id}`, {
        method: 'DELETE',
      }),
    setPassword: (id: string, password: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/students/${id}/password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      }),
  };

  // Teachers
  teachers = {
    list: (query: Partial<TeacherQueryInput> = {}) => {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') params.append(k, String(v));
      });
      return this.request<PaginatedResponse<any>>(`/teachers?${params.toString()}`);
    },
    get: (id: string) => this.request<ApiResponse<any>>(`/teachers/${id}`),
    create: (body: CreateTeacherInput) =>
      this.request<ApiResponse<any>>('/teachers', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: UpdateTeacherInput) =>
      this.request<ApiResponse<any>>(`/teachers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    delete: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/teachers/${id}`, {
        method: 'DELETE',
      }),
    setPassword: (id: string, password: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/teachers/${id}/password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      }),
  };

  // Admissions
  admissions = {
    getUploadParams: () =>
      this.request<ApiResponse<{
        timestamp: number;
        signature: string;
        apiKey: string;
        cloudName: string;
        folder: string;
        allowedFormats: string;
      }>>('/admissions/upload-params'),
    submitInquiry: (body: PublicAdmissionInquiryInput) =>
      this.request<ApiResponse<any>>('/admissions', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    list: (query: { page?: number; limit?: number; status?: string; classId?: string; session?: string; search?: string } = {}) => {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '' && v !== 'all') params.append(k, String(v));
      });
      return this.request<PaginatedResponse<any>>(`/admissions?${params.toString()}`);
    },
    get: (id: string) => this.request<ApiResponse<any>>(`/admissions/${id}`),
    updateStatus: (id: string, body: UpdateAdmissionStatusInput) =>
      this.request<ApiResponse<any>>(`/admissions/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
  };

  // Attendance
  attendance = {
    list: (query: AttendanceQueryInput = {}) => {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v) params.append(k, String(v));
      });
      return this.request<ApiResponse<any[]>>(`/attendance?${params.toString()}`);
    },
    getSummary: (studentId: string, sessionId?: string) =>
      this.request<ApiResponse<any>>(
        `/attendance/summary/${studentId}${sessionId ? `?academicSessionId=${sessionId}` : ''}`
      ),
    markSingle: (body: MarkSingleAttendanceInput) =>
      this.request<ApiResponse<any>>('/attendance/single', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    bulkMark: (body: BulkMarkAttendanceInput) =>
      this.request<ApiResponse<any>>('/attendance/bulk', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  };

  // Fees
  fees = {
    getStats: (month?: string, classId?: string) => {
      const params = new URLSearchParams();
      if (month && month !== 'all' && month !== 'All') params.append('month', month);
      if (classId) params.append('classId', classId);
      return this.request<ApiResponse<any>>(`/fees/stats?${params.toString()}`);
    },
    getMonthlyFees: (query: Partial<FeeQueryInput> = {}) => {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '' && v !== 'all') params.append(k, String(v));
      });
      return this.request<ApiResponse<{ items: any[]; total: number; page: number; limit: number }>>(`/fees/monthly-fees?${params.toString()}`);
    },
    getMonthlyMatrix: (query: { classId?: string; search?: string } = {}) => {
      const params = new URLSearchParams();
      if (query.classId) params.append('classId', query.classId);
      if (query.search) params.append('search', query.search);
      return this.request<ApiResponse<any[]>>(`/fees/monthly-matrix?${params.toString()}`);
    },
    getClassSummary: (month?: string) => {
      const params = new URLSearchParams();
      if (month && month !== 'all' && month !== 'All') params.append('month', month);
      return this.request<ApiResponse<any[]>>(`/fees/class-summary?${params.toString()}`);
    },
    markPaid: (body: MarkFeePaidInput) =>
      this.request<ApiResponse<{ success: boolean; message: string; receiptNumber: string }>>('/fees/mark-paid', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    revertPayment: (id: string, reason?: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/fees/payments/${id}/revert`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    getStudentLedger: (studentId: string) =>
      this.request<ApiResponse<any>>(`/fees/student/${studentId}/ledger`),
    getStudentDues: (query?: { studentId?: string } | string) => {
      const studentId = typeof query === 'string' ? query : query?.studentId;
      return this.fees.getStudentLedger(studentId!);
    },
    getCategories: () => this.request<ApiResponse<any[]>>('/fees/categories'),
    createCategory: (body: CreateFeeCategoryInput) =>
      this.request<ApiResponse<any>>('/fees/categories', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getStructures: (sessionId?: string, classId?: string) => {
      const params = new URLSearchParams();
      if (sessionId) params.append('sessionId', sessionId);
      if (classId) params.append('classId', classId);
      return this.request<ApiResponse<any[]>>(`/fees/structures?${params.toString()}`);
    },
    createStructure: (body: CreateFeeStructureInput) =>
      this.request<ApiResponse<any>>('/fees/structures', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    updateStructure: (id: string, body: UpdateFeeStructureInput) =>
      this.request<ApiResponse<any>>(`/fees/structures/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
  };

  // Results
  results = {
    getExams: (sessionId?: string) =>
      this.request<ApiResponse<any[]>>(
        `/results/exams${sessionId ? `?academicSessionId=${sessionId}` : ''}`
      ),
    createExam: (body: CreateExamInput) =>
      this.request<ApiResponse<any>>('/results/exams', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    updateExam: (id: string, body: Partial<CreateExamInput>) =>
      this.request<ApiResponse<any>>(`/results/exams/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    deleteExam: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/results/exams/${id}`, {
        method: 'DELETE',
      }),
    getSubjects: (examId?: string, classId?: string) => {
      const params = new URLSearchParams();
      if (examId) params.append('examId', examId);
      if (classId) params.append('classId', classId);
      return this.request<ApiResponse<any[]>>(`/results/subjects?${params.toString()}`);
    },
    createSubject: (body: CreateExamSubjectInput) =>
      this.request<ApiResponse<any>>('/results/subjects', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    submitMarks: (body: SubmitSubjectMarksInput) =>
      this.request<ApiResponse<any>>('/results/marks', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getReportCard: (query: ReportCardQueryInput) => {
      const params = new URLSearchParams({ studentId: query.studentId });
      if (query.examId) params.append('examId', query.examId);
      if (query.academicSessionId) params.append('academicSessionId', query.academicSessionId);
      return this.request<ApiResponse<any>>(`/results/report-card?${params.toString()}`);
    },
  };

  // Notices
  notices = {
    getPublic: (query: Partial<NoticeQueryInput> = {}) => {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v) params.append(k, String(v));
      });
      return this.request<PaginatedResponse<any>>(`/notices/public?${params.toString()}`);
    },
    listPublic: (query: Partial<NoticeQueryInput> = {}) => {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v) params.append(k, String(v));
      });
      return this.request<PaginatedResponse<any>>(`/notices/public?${params.toString()}`);
    },
    list: (query: Partial<NoticeQueryInput> = {}) => {
      const params = new URLSearchParams();
      Object.entries(query).forEach(([k, v]) => {
        if (v) params.append(k, String(v));
      });
      return this.request<PaginatedResponse<any>>(`/notices?${params.toString()}`);
    },
    get: (id: string) => this.request<ApiResponse<any>>(`/notices/${id}`),
    create: (body: CreateNoticeInput) =>
      this.request<ApiResponse<any>>('/notices', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: UpdateNoticeInput) =>
      this.request<ApiResponse<any>>(`/notices/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    delete: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/notices/${id}`, {
        method: 'DELETE',
      }),
  };

  // Events & Holidays
  events = {
    list: (publicOnly = false) =>
      this.request<ApiResponse<any[]>>(`/events${publicOnly ? '?publicOnly=true' : ''}`),
    create: (body: CreateEventInput) =>
      this.request<ApiResponse<any>>('/events', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: UpdateEventInput) =>
      this.request<ApiResponse<any>>(`/events/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    delete: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/events/${id}`, {
        method: 'DELETE',
      }),
  };

  holidays = {
    list: (sessionId?: string) =>
      this.request<ApiResponse<any[]>>(
        `/holidays${sessionId ? `?sessionId=${sessionId}` : ''}`
      ),
    create: (body: CreateHolidayInput) =>
      this.request<ApiResponse<any>>('/holidays', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: (id: string, body: UpdateHolidayInput) =>
      this.request<ApiResponse<any>>(`/holidays/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    delete: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/holidays/${id}`, {
        method: 'DELETE',
      }),
  };

  // Gallery
  gallery = {
    getAlbums: (publicOnly = false) =>
      this.request<ApiResponse<any[]>>(`/gallery/albums${publicOnly ? '?publicOnly=true' : ''}`),
    getAlbum: (id: string) => this.request<ApiResponse<any>>(`/gallery/albums/${id}`),
    createAlbum: (body: CreateGalleryAlbumInput) =>
      this.request<ApiResponse<any>>('/gallery/albums', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    deleteAlbum: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/gallery/albums/${id}`, {
        method: 'DELETE',
      }),
    addImage: (body: CreateGalleryImageInput) =>
      this.request<ApiResponse<any>>('/gallery/images', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    deleteImage: (id: string) =>
      this.request<ApiResponse<{ success: boolean; message: string }>>(`/gallery/images/${id}`, {
        method: 'DELETE',
      }),
    getSignedUpload: (folder?: string) =>
      this.request<ApiResponse<any>>(`/gallery/signed-upload${folder ? `?folder=${folder}` : ''}`),
  };

  // Notifications
  notifications = {
    list: () => this.request<ApiResponse<any[]>>('/notifications'),
    markRead: (id: string) =>
      this.request<ApiResponse<any>>(`/notifications/${id}/read`, { method: 'PATCH' }),
  };
}

export const api = new ApiClient();
