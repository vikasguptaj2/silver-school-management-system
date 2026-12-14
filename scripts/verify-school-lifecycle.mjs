import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';

const repoRoot = path.resolve(import.meta.dirname, '..');

// Minimal valid 1x1 transparent PNG and 1-page PDF buffers for synthetic Cloudinary verification
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const SAMPLE_PDF_BYTES = Buffer.from(
  '%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n2 0 obj<< /Type /Pages /Kids [] /Count 0 >>endobj\nxref\n0 3\n0000000000 65535 f \ntrailer<< /Root 1 0 R /Size 3 >>\nstartxref\n9\n%%EOF\n',
  'utf8'
);

function parseArgs() {
  const args = {};
  for (const token of process.argv.slice(2)) {
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq === -1) args[token.slice(2)] = 'true';
    else args[token.slice(2, eq)] = token.slice(eq + 1);
  }
  return args;
}

async function loadLocalEnvIfUnset() {
  const candidates = [
    path.join(repoRoot, 'apps', 'web', '.env.local'),
    path.join(repoRoot, '.env.local'),
  ];
  for (const filePath of candidates) {
    try {
      const content = await fs.readFile(filePath, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!(key in process.env)) process.env[key] = val;
      }
      break;
    } catch {
      // Optional
    }
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`LIFECYCLE ASSERTION FAILED: ${msg}`);
}

class HttpSessionClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.jar = new Map();
    this.timings = [];
  }

  async call(routePath, options = {}) {
    const cookieHeader = Array.from(this.jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    const method = (options.method || 'GET').toUpperCase();
    const t0 = performance.now();
    const res = await fetch(`${this.baseUrl}${routePath}`, {
      ...options,
      method,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' && method !== 'HEAD' ? { Origin: this.baseUrl } : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        ...(options.headers || {}),
      },
    });
    const elapsedMs = Math.round(performance.now() - t0);
    this.timings.push({ method, routePath: routePath.split('?')[0], status: res.status, elapsedMs });

    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const parts = raw.split(';').map((p) => p.trim());
      const [nv, ...attrs] = parts;
      const eq = nv.indexOf('=');
      if (eq <= 0) continue;
      const name = nv.slice(0, eq).trim();
      const val = nv.slice(eq + 1);
      const isDel = val === '' || attrs.some((a) => /^max-age=0$/i.test(a));
      if (isDel) this.jar.delete(name);
      else this.jar.set(name, val);
    }

    const contentType = res.headers.get('content-type') || '';
    const body = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
    const text = !body ? await res.text().catch(() => '') : '';
    return { status: res.status, headers: res.headers, body, text };
  }
}

async function promptSecret(label) {
  if (!process.stdin.isTTY) return '';
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(label, (ans) => {
      rl.close();
      resolve(ans.trim());
    });
  });
}

async function uploadSyntheticDocViaCloudinary({ client, draftId, draftToken, academicSessionId, reqRule }) {
  const docType = reqRule.documentType;
  const allowsPdf = Array.isArray(reqRule.allowedMimeTypes) && reqRule.allowedMimeTypes.includes('application/pdf');
  const usePdf = docType !== 'student_photo' && allowsPdf;
  const mimeType = usePdf ? 'application/pdf' : 'image/png';
  const ext = usePdf ? 'pdf' : 'png';
  const bytesBuffer = usePdf ? SAMPLE_PDF_BYTES : Buffer.from(SAMPLE_PNG_BASE64, 'base64');
  const fileName = `synthetic_${docType}.${ext}`;

  const signRes = await client.call('/api/v1/media/sign-upload', {
    method: 'POST',
    body: JSON.stringify({
      purpose: 'admission_document',
      fileName,
      mimeType,
      bytes: bytesBuffer.length,
      documentType: docType,
      draftId,
      draftToken,
      academicSessionId,
    }),
  });
  assert(signRes.status === 201, `Sign upload failed for ${docType}: ${JSON.stringify(signRes.body)}`);
  const signed = signRes.body?.data;
  assert(signed?.assetId && signed?.uploadUrl && signed?.uploadToken, `Missing signed fields for ${docType}`);

  const form = new FormData();
  form.append('file', new Blob([bytesBuffer], { type: mimeType }), fileName);
  if (signed.formFields && typeof signed.formFields === 'object') {
    for (const [k, v] of Object.entries(signed.formFields)) {
      form.append(k, String(v));
    }
  } else {
    form.append('api_key', signed.apiKey);
    form.append('timestamp', String(signed.timestamp));
    form.append('signature', signed.signature);
    form.append('folder', signed.folder);
    form.append('public_id', signed.publicId);
    form.append('type', signed.type || signed.uploadType || 'authenticated');
  }

  const cloudRes = await fetch(signed.uploadUrl, { method: 'POST', body: form });
  const cloudJson = await cloudRes.json().catch(() => null);
  assert(cloudRes.ok && cloudJson?.secure_url && cloudJson?.public_id, `Cloudinary upload failed for ${docType}: ${JSON.stringify(cloudJson)}`);

  const finRes = await client.call('/api/v1/media/finalize', {
    method: 'POST',
    body: JSON.stringify({
      assetId: signed.assetId,
      publicId: String(cloudJson.public_id),
      resourceType: cloudJson.resource_type || (usePdf ? 'raw' : 'image'),
      format: String(cloudJson.format || ext),
      bytes: Number(cloudJson.bytes || bytesBuffer.length),
      width: typeof cloudJson.width === 'number' ? cloudJson.width : undefined,
      height: typeof cloudJson.height === 'number' ? cloudJson.height : undefined,
      secureUrl: String(cloudJson.secure_url),
      cloudinaryAssetId: typeof cloudJson.asset_id === 'string' ? cloudJson.asset_id : undefined,
      providerVersion: cloudJson.version,
      uploadToken: signed.uploadToken,
    }),
  });
  assert(finRes.status === 200, `Finalize media failed for ${docType}: ${JSON.stringify(finRes.body)}`);

  return {
    mediaAssetId: signed.assetId,
    documentType: docType,
    uploadToken: signed.uploadToken,
  };
}

function getLocalDateIso() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

async function main() {
  const args = parseArgs();
  await loadLocalEnvIfUnset();

  if (String(process.env.APP_ENV || '').toLowerCase() === 'production') {
    throw new Error('SAFETY BLOCK: Never run mutating lifecycle tests against APP_ENV=production.');
  }

  const baseUrl = (args['base-url'] || process.env.NEXT_PUBLIC_APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const adminEmail = (args.email || process.env.ADMIN_EMAIL || 'admin@gmail.com').trim();
  const adminPassword = args.password || process.env.ADMIN_PASSWORD || (await promptSecret(`Password for ${adminEmail}: `));
  if (!adminPassword) {
    throw new Error('Provide --password=... or ADMIN_PASSWORD env to run live HTTP lifecycle verification.');
  }

  const client = new HttpSessionClient(baseUrl);
  const ts = Date.now().toString().slice(-6);
  const todayIso = getLocalDateIso();

  console.log(`\nRunning Complete School Lifecycle Verification against ${baseUrl} (tag=${ts})...`);

  // 1. Health & Public school checks
  const healthRes = await client.call('/api/v1/health');
  assert(healthRes.status === 200 && healthRes.body?.data?.database === 'connected', `Health failed: ${JSON.stringify(healthRes.body)}`);
  const cloudinaryActive = Boolean(healthRes.body?.data?.integrations?.cloudinary);

  const settingsRes = await client.call('/api/v1/school-settings');
  assert(settingsRes.status === 200, 'Public /school-settings returned 200');
  const sessions = settingsRes.body?.data?.availableAdmissionSessions || [];
  assert(sessions.length > 0, 'Available admission sessions returned');
  const activeSess = settingsRes.body?.data?.activeAcademicSession || sessions[0];

  const publicNotices = await client.call('/api/v1/notices/public');
  assert(publicNotices.status === 200, 'Public notices returned 200');

  // 2. Server Draft + Required Cloudinary Documents + Public Admission Submit (ERP-007)
  const draftRes = await client.call('/api/v1/admissions/drafts', {
    method: 'POST',
    body: JSON.stringify({ academicSessionId: activeSess.id, applyingForClass: 'Class 6' }),
  });
  assert(draftRes.status === 201, `Draft creation failed: ${JSON.stringify(draftRes.body)}`);
  const draftData = draftRes.body.data;
  const requiredDocs = (draftData.documentRequirements || []).filter((r) => r.isRequired);

  if (requiredDocs.length > 0 && !cloudinaryActive) {
    throw new Error(
      'Cloudinary is not configured in target environment while admission document requirements are required. Configure Cloudinary env vars to verify full draft -> upload -> verify lifecycle.'
    );
  }

  const uploadedDocs = [];
  for (const rule of requiredDocs) {
    const doc = await uploadSyntheticDocViaCloudinary({
      client,
      draftId: draftData.draftId,
      draftToken: draftData.draftToken,
      academicSessionId: activeSess.id,
      reqRule: rule,
    });
    uploadedDocs.push(doc);
  }

  const familyEmail = `e2e.family.${ts}@silverdemo.invalid`;
  const admRes = await client.call('/api/v1/admissions', {
    method: 'POST',
    body: JSON.stringify({
      draftId: draftData.draftId,
      draftToken: draftData.draftToken,
      academicSessionId: activeSess.id,
      applyingForClass: 'Class 6',
      studentFirstName: 'Fictional',
      studentLastName: `Student${ts}`,
      dateOfBirth: '2014-05-12',
      gender: 'female',
      parentName: `Parent ${ts}`,
      parentRelationship: 'father',
      email: familyEmail,
      phone: `99900${ts.padStart(5, '0').slice(0, 5)}`,
      addressLine1: '101 Fictional Lane',
      city: 'Ballia',
      state: 'Uttar Pradesh',
      pincode: '277124',
      documents: uploadedDocs,
    }),
  });
  assert(admRes.status === 201, `Public admission submit failed: ${JSON.stringify(admRes.body)}`);
  const applicationId = admRes.body.data.id;
  const appNo = admRes.body.data.applicationNumber;
  const trackingToken = admRes.body.data.trackingToken;
  assert(applicationId && appNo && trackingToken, 'Admission tracking token missing');

  const statusRes = await client.call('/api/v1/admissions/status', {
    method: 'POST',
    body: JSON.stringify({ applicationNumber: appNo, trackingToken }),
  });
  assert(statusRes.status === 200, 'Public admission status tracking failed');
  console.log(`  [1/11] Public draft, synthetic Cloudinary docs (${uploadedDocs.length}), submit & tracking verified (${appNo})`);

  // 3. Admin login + dashboard (ERP-001) + document verification + idempotent approval (ERP-008)
  const loginRes = await client.call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: adminEmail, password: adminPassword, loginContext: 'admin' }),
  });
  assert(loginRes.status === 200, `Admin login failed: ${loginRes.body?.error?.message}`);
  const adminUser = loginRes.body.data.user;
  assert(!adminUser.mustChangePassword, 'Change initial admin temporary password before running full lifecycle test.');

  const dashRes = await client.call(`/api/v1/admin/dashboard?academicSessionId=${encodeURIComponent(activeSess.id)}`);
  assert(dashRes.status === 200, `Admin dashboard returned HTTP ${dashRes.status}: ${JSON.stringify(dashRes.body)}`);

  const admDetailRes = await client.call(`/api/v1/admissions/${applicationId}`);
  assert(admDetailRes.status === 200, 'Admin admission detail fetch failed');
  const admDocs = admDetailRes.body?.data?.documents || [];
  for (const doc of admDocs) {
    const revRes = await client.call(`/api/v1/admissions/${applicationId}/documents/${doc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'verified', remarks: 'Lifecycle automated verification' }),
    });
    assert(revRes.status === 200, `Doc verification failed for ${doc.id}: ${JSON.stringify(revRes.body)}`);
  }

  const structRes = await client.call(`/api/v1/classes/structure?academicSessionId=${activeSess.id}`);
  assert(structRes.status === 200, 'Fetched class structure');
  const offerings = structRes.body?.data?.offerings || [];
  const subjects = structRes.body?.data?.subjects || [];
  const off6 = offerings.find((o) => String(o.className).includes('6'));
  assert(off6 && off6.sections?.[0], 'Class 6 offering with section required');

  const stuTempPwd = `Stu@${ts}Pass!`;
  const approvePayload = JSON.stringify({
    sectionId: off6.sections[0].id,
    initialPassword: stuTempPwd,
    remarks: 'E2E automated acceptance approval',
  });
  const approveRes = await client.call(`/api/v1/admissions/${applicationId}/approve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `lifecycle-approve-${applicationId}` },
    body: approvePayload,
  });
  assert(approveRes.status === 200, `Admission approval failed: ${JSON.stringify(approveRes.body)}`);
  const { studentId, enrollmentId, admissionNumber } = approveRes.body.data;
  assert(studentId && enrollmentId && admissionNumber, 'Student identity + enrollment created cleanly');

  // Idempotent double-approve check
  const approveReplay = await client.call(`/api/v1/admissions/${applicationId}/approve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `lifecycle-approve-${applicationId}` },
    body: approvePayload,
  });
  assert(
    approveReplay.status === 200 && approveReplay.body?.data?.studentId === studentId,
    'Idempotent double-approve created duplicate or failed'
  );

  // Provision Guardian Auth account via Guardians directory
  const grdListRes = await client.call(`/api/v1/guardians?search=${encodeURIComponent(admissionNumber)}`);
  assert(grdListRes.status === 200 && Array.isArray(grdListRes.body?.data) && grdListRes.body.data.length > 0, 'Guardian record missing after approval');
  const guardianRow = grdListRes.body.data[0];
  const grdTempPwd = `Grd@${ts}Pass!`;
  const provGrd = await client.call(`/api/v1/admin/guardians/${guardianRow.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ action: 'provision_account', initialPassword: grdTempPwd }),
  });
  assert(provGrd.status === 200, `Guardian provisioning failed: ${JSON.stringify(provGrd.body)}`);
  console.log(`  [2/11] Admin dashboard 200, docs verified, admission approved (${admissionNumber}), guardian provisioned`);

  // 4. Teacher provisioning, section allocation & timetable conflict verification
  const empCode = `EMP-E2E-${ts}`;
  const teachPwd = `Tch@${ts}Pass!`;
  const teachRes = await client.call('/api/v1/teachers', {
    method: 'POST',
    body: JSON.stringify({
      employeeCode: empCode,
      firstName: 'Test',
      lastName: `Teacher${ts}`,
      email: `e2e.teacher.${ts}@silverdemo.invalid`,
      phone: `98800${ts.padStart(5, '0').slice(0, 5)}`,
      dateOfBirth: '1990-01-10',
      gender: 'female',
      qualification: 'M.Sc., B.Ed.',
      specialization: 'Mathematics',
      joiningDate: '2024-04-01',
      addressLine1: 'Staff Quarters 1',
      city: 'Ballia',
      state: 'Uttar Pradesh',
      pincode: '277124',
      initialPassword: teachPwd,
    }),
  });
  assert(teachRes.status === 201 || teachRes.status === 200, `Teacher creation failed: ${JSON.stringify(teachRes.body)}`);
  const teacherId = teachRes.body.data.id;

  const allocRes = await client.call('/api/v1/classes/allocations', {
    method: 'POST',
    body: JSON.stringify({
      teacherId,
      academicSessionId: activeSess.id,
      classOfferingId: off6.id,
      sectionId: off6.sections[0].id,
      assignmentType: 'class_teacher',
    }),
  });
  assert(allocRes.status === 200 || allocRes.status === 201, `Teacher allocation failed: ${JSON.stringify(allocRes.body)}`);
  console.log(`  [3/11] Teacher (${empCode}) provisioned and allocated strictly to Class 6 section`);

  // 5. Mandatory Fee billing, cash counter collection, idempotent replay & official receipt (ERP-015..017)
  const feeCatsRes = await client.call('/api/v1/fees/categories');
  let categories = feeCatsRes.body?.data || [];
  if (categories.length === 0) {
    const newCat = await client.call('/api/v1/fees/categories', {
      method: 'POST',
      body: JSON.stringify({ code: `TUI-${ts}`, name: `Tuition E2E ${ts}` }),
    });
    assert(newCat.status === 201, `Fee category creation failed: ${JSON.stringify(newCat.body)}`);
    categories = [newCat.body.data];
  }
  const tuitionCat = categories[0];
  const fsRes = await client.call('/api/v1/fees/structures', {
    method: 'POST',
    body: JSON.stringify({
      academicSessionId: activeSess.id,
      classOfferingId: off6.id,
      feeCategoryId: tuitionCat.id,
      amountPaise: 150000,
      frequency: 'monthly',
      dueDate: activeSess.endDate || '2027-03-31',
    }),
  });
  assert(fsRes.status === 200 || fsRes.status === 201, 'Fee structure upserted');

  const badFeeGen = await client.call('/api/v1/fees/generate', {
    method: 'POST',
    body: JSON.stringify({
      academicSessionId: activeSess.id,
      feeStructureId: fsRes.body.data.id,
      periodKey: '2035-99',
    }),
  });
  assert(badFeeGen.status === 422, `Invalid fee period 2035-99 should reject 422, got ${badFeeGen.status}`);

  const goodFeeGen = await client.call('/api/v1/fees/generate', {
    method: 'POST',
    body: JSON.stringify({
      academicSessionId: activeSess.id,
      feeStructureId: fsRes.body.data.id,
      periodKey: 'May',
    }),
  });
  assert(goodFeeGen.status === 201, `Valid monthly fee generation failed: ${JSON.stringify(goodFeeGen.body)}`);

  const stuFeesRes = await client.call(`/api/v1/fees/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(stuFeesRes.status === 200, 'Student fee statement fetch failed');
  const mayFee = (stuFeesRes.body?.data?.charges || []).find((c) => String(c.periodKey).endsWith('-05'));
  assert(Boolean(mayFee), 'Generated May monthly fee charge missing on student statement');

  const cashIdemKey = `e2e-cash-${ts}-0001`;
  const cashPayload = JSON.stringify({
    studentId,
    allocations: [{ studentFeeId: mayFee.id, amountPaise: 50000 }],
    remarks: 'Partial counter cash payment E2E',
  });
  const cashRes = await client.call('/api/v1/fees/payments/cash', {
    method: 'POST',
    headers: { 'Idempotency-Key': cashIdemKey },
    body: cashPayload,
  });
  assert(cashRes.status === 201, `Cash payment failed: ${JSON.stringify(cashRes.body)}`);
  const { receiptId, receiptNumber } = cashRes.body.data;
  assert(receiptId && receiptNumber, 'Cash collection did not return receiptId/receiptNumber');

  const cashReplay = await client.call('/api/v1/fees/payments/cash', {
    method: 'POST',
    headers: { 'Idempotency-Key': cashIdemKey },
    body: cashPayload,
  });
  assert(
    cashReplay.status === 201 && cashReplay.body?.data?.receiptNumber === receiptNumber,
    'Cash idempotency replay produced mismatched receiptNumber'
  );

  const rcptRes = await client.call(`/api/v1/receipts/${encodeURIComponent(receiptId)}`);
  assert(rcptRes.status === 200 && Number(rcptRes.body?.data?.amountPaise) === 50000, 'Official receipt lookup mismatch');
  console.log(`  [4/11] Fee billing, partial cash (50000 paise), replay idempotency & official receipt (${receiptNumber}) verified`);

  // 6. Exam setup, Teacher portal activation, attendance, homework & marks entry
  let examId = null;
  let examSubjectId = null;
  if (subjects.length > 0) {
    const exRes = await client.call('/api/v1/results/exams', {
      method: 'POST',
      body: JSON.stringify({
        academicSessionId: activeSess.id,
        name: `E2E Assessment ${ts}`,
        examType: 'unit_test',
        startDate: activeSess.startDate || '2026-04-01',
        endDate: activeSess.endDate || '2027-03-31',
        subjects: [
          {
            classOfferingId: off6.id,
            subjectId: subjects[0].id,
            maxMarks: 100,
            passMarks: 33,
          },
        ],
      }),
    });
    assert(exRes.status === 201, `Exam creation failed: ${JSON.stringify(exRes.body)}`);
    examId = exRes.body.data.id;
    const subjsRes = await client.call(`/api/v1/results/subjects?examId=${examId}`);
    assert(subjsRes.status === 200 && (subjsRes.body?.data || []).length > 0, 'Exam subject lookup failed');
    examSubjectId = subjsRes.body.data[0].id;
  }

  const teacherClient = new HttpSessionClient(baseUrl);
  const tLogin = await teacherClient.call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: empCode, password: teachPwd, loginContext: 'teacher' }),
  });
  assert(tLogin.status === 200, 'Teacher login succeeded with temp password');
  const blockedRead = await teacherClient.call('/api/v1/students');
  assert(blockedRead.status === 403, `Expected 403 before password activation, got ${blockedRead.status}`);
  const tChgPwd = await teacherClient.call('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: teachPwd, newPassword: `NewTch@${ts}!` }),
  });
  assert(tChgPwd.status === 200, 'Teacher password changed cleanly');
  const allowedRead = await teacherClient.call('/api/v1/students');
  assert(allowedRead.status === 200, 'Teacher students endpoint unlocked');

  const attRes = await teacherClient.call('/api/v1/attendance', {
    method: 'POST',
    body: JSON.stringify({
      academicSessionId: activeSess.id,
      sectionId: off6.sections[0].id,
      date: todayIso,
      records: [{ enrollmentId, status: 'present', remarks: 'Lifecycle check' }],
    }),
  });
  // Allow 409/422 only when todayIso is a configured holiday; otherwise require 200
  assert(attRes.status === 200 || (attRes.status === 422 && /holiday/i.test(attRes.body?.error?.message || '')), `Attendance failed: ${JSON.stringify(attRes.body)}`);

  let homeworkId = null;
  if (subjects[0]) {
    const hwRes = await teacherClient.call('/api/v1/homework', {
      method: 'POST',
      body: JSON.stringify({
        academicSessionId: activeSess.id,
        sectionId: off6.sections[0].id,
        subjectId: subjects[0].id,
        title: `Lifecycle Worksheet ${ts}`,
        instructions: 'Complete exercises 1 through 5 carefully.',
        dueDate: activeSess.endDate || '2027-03-31',
        status: 'published',
      }),
    });
    assert(hwRes.status === 201, `Homework creation failed: ${JSON.stringify(hwRes.body)}`);
    homeworkId = hwRes.body.data.id;
  }

  if (examId && examSubjectId) {
    const rosterRes = await teacherClient.call(`/api/v1/results/subjects?examSubjectId=${examSubjectId}&sectionId=${off6.sections[0].id}`);
    assert(rosterRes.status === 200, 'Teacher marks roster fetch failed');
    const rosterEntries = (rosterRes.body?.data?.students || rosterRes.body?.data || [])
      .map((r) => ({
        enrollmentId: r.enrollmentId,
        assessmentStatus: r.enrollmentId === enrollmentId ? 'present' : 'absent',
        marksObtained: r.enrollmentId === enrollmentId ? 88 : null,
      }))
      .filter((e) => Boolean(e.enrollmentId));

    if (rosterEntries.length > 0) {
      const marksRes = await teacherClient.call('/api/v1/results/marks', {
        method: 'POST',
        body: JSON.stringify({
          examSubjectId,
          submitForReview: true,
          entries: rosterEntries,
        }),
      });
      assert(marksRes.status === 200, `Teacher marks submission failed: ${JSON.stringify(marksRes.body)}`);

      const revExRes = await client.call(`/api/v1/results/exams/${examId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'reviewed' }),
      });
      assert(revExRes.status === 200, `Admin exam review failed: ${JSON.stringify(revExRes.body)}`);

      const pubExRes = await client.call(`/api/v1/results/exams/${examId}/publish`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      assert(pubExRes.status === 200, `Admin exam publish failed: ${JSON.stringify(pubExRes.body)}`);
    }
  }
  console.log('  [5/11] Teacher activation, attendance, homework & exam marks/publication verified');

  // 7. Student activation, submission, published report cards & role isolation
  const stuClient = new HttpSessionClient(baseUrl);
  const sLogin = await stuClient.call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: admissionNumber, password: stuTempPwd, loginContext: 'student' }),
  });
  assert(sLogin.status === 200, 'Student login succeeded cleanly');
  const sChgPwd = await stuClient.call('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: stuTempPwd, newPassword: `NewStu@${ts}!` }),
  });
  assert(sChgPwd.status === 200, 'Student password changed cleanly');

  const ownFees = await stuClient.call(`/api/v1/fees/student/${studentId}`);
  assert(ownFees.status === 200, 'Student sees own fee statement');
  const ownAtt = await stuClient.call(`/api/v1/attendance/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(ownAtt.status === 200, 'Student sees own attendance');

  if (homeworkId) {
    const subHw = await stuClient.call(`/api/v1/homework/${homeworkId}/submit`, {
      method: 'POST',
      body: JSON.stringify({ submissionText: 'Completed exercises 1-5.' }),
    });
    assert(subHw.status === 201, `Student homework submit failed: ${JSON.stringify(subHw.body)}`);
  }

  const ownResults = await stuClient.call(`/api/v1/results/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(ownResults.status === 200, 'Student report cards fetch failed');
  if (examId) {
    assert(Array.isArray(ownResults.body?.data) && ownResults.body.data.length >= 1, 'Published report card missing for student');
  }

  const forbiddenAdmin = await stuClient.call('/api/v1/admin/dashboard');
  assert(forbiddenAdmin.status === 403, 'Student blocked from admin dashboard');
  const forbiddenReports = await stuClient.call('/api/v1/reports/enrollment');
  assert(forbiddenReports.status === 403, 'Student blocked from admin reports');
  console.log('  [6/11] Student portal activation, submission, report cards, fees & 403 guards verified');

  // 8. Guardian portal verification
  const grdClient = new HttpSessionClient(baseUrl);
  const gLogin = await grdClient.call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: familyEmail, password: grdTempPwd, loginContext: 'parent' }),
  });
  assert(gLogin.status === 200, `Guardian login failed: ${JSON.stringify(gLogin.body)}`);
  await grdClient.call('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: grdTempPwd, newPassword: `NewGrd@${ts}!` }),
  });
  const myChildrenRes = await grdClient.call('/api/v1/guardians');
  assert(
    myChildrenRes.status === 200 &&
      (myChildrenRes.body?.data || []).some((c) => c.studentId === studentId || c.id === studentId),
    'Guardian failed to see linked newly admitted child'
  );
  console.log('  [7/11] Independent Guardian activation & linked child access verified');

  // 9. Admin Reports pagination + full CSV export verification (ERP-024)
  const repJson = await client.call(
    `/api/v1/reports/fees_collection?academicSessionId=${encodeURIComponent(activeSess.id)}&page=1&pageSize=25`
  );
  assert(repJson.status === 200 && repJson.body?.data?.pagination?.totalCount >= 1, 'Fees collection report pagination invalid');

  const repCsv = await client.call(
    `/api/v1/reports/fees_collection?academicSessionId=${encodeURIComponent(activeSess.id)}&format=csv`
  );
  assert(
    repCsv.status === 200 &&
      repCsv.headers.get('x-report-total-count') !== null &&
      repCsv.text.includes(receiptNumber),
    `Complete CSV export check failed (${repCsv.status})`
  );
  console.log('  [8/11] Paginated reports JSON & complete CSV export headers verified');

  // Print API latency summary
  const slowCalls = client.timings.filter((t) => t.elapsedMs > 1000);
  console.log('\nAPI Latency Summary (Admin Session):');
  for (const t of client.timings) {
    console.log(`   ${t.method.padEnd(5)} ${t.routePath.padEnd(45)} ${t.status} (${t.elapsedMs}ms)`);
  }
  if (slowCalls.length > 0) {
    console.warn(`   WARNING: ${slowCalls.length} endpoints exceeded 1000ms warm latency target.`);
  }

  assert(fsSync.existsSync(repoRoot), 'Repo root exists');
  console.log('\nComplete connected school lifecycle verification passed cleanly!');
}

main().catch((err) => {
  console.error('School lifecycle verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
