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

function isLoopbackBaseUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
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

async function signDocUpload({ client, purpose, fileName, mimeType, bytesBuffer, documentType, draftId, draftToken, academicSessionId, applicationNumber, trackingToken }) {
  const signRes = await client.call('/api/v1/media/sign-upload', {
    method: 'POST',
    body: JSON.stringify({
      purpose,
      fileName,
      mimeType,
      bytes: bytesBuffer.length,
      documentType,
      draftId,
      draftToken,
      academicSessionId,
      applicationNumber,
      trackingToken,
    }),
  });
  assert(signRes.status === 201, `Sign upload failed for ${documentType}: ${JSON.stringify(signRes.body)}`);
  const signed = signRes.body?.data;
  assert(signed?.assetId && signed?.uploadUrl && signed?.uploadToken, `Missing signed fields for ${documentType}`);
  return signed;
}

async function uploadSignedBytesToCloudinary({ signed, fileName, mimeType, bytesBuffer, docType }) {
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
  return cloudJson;
}

async function finalizeDocViaApi({ client, signed, cloudJson, usePdf, ext, bytesLength, docType }) {
  const finRes = await client.call('/api/v1/media/finalize', {
    method: 'POST',
    body: JSON.stringify({
      assetId: signed.assetId,
      publicId: String(cloudJson.public_id),
      resourceType: cloudJson.resource_type || (usePdf ? 'raw' : 'image'),
      format: String(cloudJson.format || ext),
      bytes: Number(cloudJson.bytes || bytesLength),
      width: typeof cloudJson.width === 'number' ? cloudJson.width : undefined,
      height: typeof cloudJson.height === 'number' ? cloudJson.height : undefined,
      secureUrl: String(cloudJson.secure_url),
      cloudinaryAssetId: typeof cloudJson.asset_id === 'string' ? cloudJson.asset_id : undefined,
      providerVersion: cloudJson.version,
      uploadToken: signed.uploadToken,
    }),
  });
  assert(finRes.status === 200, `Finalize media failed for ${docType}: ${JSON.stringify(finRes.body)}`);
  return finRes.body?.data;
}

async function uploadSyntheticDocViaCloudinary({ client, draftId, draftToken, academicSessionId, reqRule, applicationNumber, trackingToken }) {
  const docType = reqRule.documentType;
  const allowsPdf = Array.isArray(reqRule.allowedMimeTypes) && reqRule.allowedMimeTypes.includes('application/pdf');
  const usePdf = docType !== 'student_photo' && allowsPdf;
  const mimeType = usePdf ? 'application/pdf' : 'image/png';
  const ext = usePdf ? 'pdf' : 'png';
  const bytesBuffer = usePdf ? SAMPLE_PDF_BYTES : Buffer.from(SAMPLE_PNG_BASE64, 'base64');
  const fileName = `synthetic_${docType}.${ext}`;

  const signed = await signDocUpload({
    client,
    purpose: 'admission_document',
    fileName,
    mimeType,
    bytesBuffer,
    documentType: docType,
    draftId,
    draftToken,
    academicSessionId,
    applicationNumber,
    trackingToken,
  });

  const cloudJson = await uploadSignedBytesToCloudinary({
    signed,
    fileName,
    mimeType,
    bytesBuffer,
    docType,
  });

  await finalizeDocViaApi({
    client,
    signed,
    cloudJson,
    usePdf,
    ext,
    bytesLength: bytesBuffer.length,
    docType,
  });

  return {
    mediaAssetId: signed.assetId,
    documentType: docType,
    uploadToken: signed.uploadToken,
  };
}

function pickNonHolidayWorkday(activeSess, holidays) {
  const holidayDates = new Set(
    (holidays || []).map((h) => String(h.date || h.holidayDate || '').slice(0, 10)).filter(Boolean)
  );
  const startMs = activeSess.startDate ? Date.parse(`${String(activeSess.startDate).slice(0, 10)}T00:00:00Z`) : Date.now() - 30 * 86400000;
  const endMs = activeSess.endDate ? Date.parse(`${String(activeSess.endDate).slice(0, 10)}T00:00:00Z`) : Date.now();
  const todayMs = Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())}T00:00:00Z`);
  let cursor = Math.min(Math.max(todayMs, startMs), endMs);

  for (let i = 0; i < 60; i++) {
    const d = new Date(cursor);
    const iso = d.toISOString().slice(0, 10);
    const dayOfWeek = d.getUTCDay();
    if (dayOfWeek !== 0 && !holidayDates.has(iso) && cursor >= startMs && cursor <= endMs) {
      return iso;
    }
    cursor -= 86400000;
    if (cursor < startMs) break;
  }
  throw new Error('Could not find a non-holiday weekday within the active academic session.');
}

function addOneYearIso(isoDate) {
  const [yStr, mStr, dStr] = String(isoDate).slice(0, 10).split('-');
  const nextYear = Number(yStr) + 1;
  const month = Number(mStr);
  const day = Number(dStr);
  const maxDay = new Date(Date.UTC(nextYear, month, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${nextYear}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function deriveNextConsecutiveSessionSpec(activeSess, existingSessions) {
  const allSessions = Array.isArray(existingSessions) ? existingSessions : [];
  const startMatch = String(activeSess?.startDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const nameMatch = String(activeSess?.name || '').match(/^(\d{4})-(\d{2})/);
  const baseStartDate = startMatch
    ? `${startMatch[1]}-${startMatch[2]}-${startMatch[3]}`
    : `${Number(nameMatch?.[1] || new Date().getUTCFullYear())}-04-01`;
  const endMatch = String(activeSess?.endDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const baseEndDate = endMatch
    ? `${endMatch[1]}-${endMatch[2]}-${endMatch[3]}`
    : `${Number(baseStartDate.slice(0, 4)) + 1}-03-31`;

  let candidateStart = addOneYearIso(baseStartDate);
  let candidateEnd = addOneYearIso(baseEndDate);

  // Advance consecutively year-by-year from the active session calendar; never jump with synthetic timestamp offsets.
  for (let step = 0; step < 25; step++) {
    const startYear = Number(candidateStart.slice(0, 4));
    const endYear = Number(candidateEnd.slice(0, 4));
    const candidateName = `${startYear}-${String(endYear).slice(-2)}`;

    const exactDraft = allSessions.find(
      (s) =>
        s.id !== activeSess.id &&
        s.status === 'draft' &&
        (String(s.name).trim() === candidateName ||
          String(s.startDate || '').slice(0, 10) === candidateStart)
    );
    if (exactDraft) {
      return {
        existingDraftId: exactDraft.id,
        name: String(exactDraft.name),
        startDate: String(exactDraft.startDate || candidateStart).slice(0, 10),
        endDate: String(exactDraft.endDate || candidateEnd).slice(0, 10),
      };
    }

    const overlapsExisting = allSessions.some((s) => {
      const sStart = String(s.startDate || '').slice(0, 10);
      const sEnd = String(s.endDate || '').slice(0, 10);
      if (String(s.name).trim() === candidateName) return true;
      if (!sStart || !sEnd) return false;
      return candidateStart <= sEnd && candidateEnd >= sStart;
    });

    if (!overlapsExisting) {
      return {
        existingDraftId: null,
        name: candidateName,
        startDate: candidateStart,
        endDate: candidateEnd,
      };
    }

    candidateStart = addOneYearIso(candidateStart);
    candidateEnd = addOneYearIso(candidateEnd);
  }

  throw new Error('Could not resolve an unused consecutive academic session window.');
}

async function main() {
  const args = parseArgs();
  await loadLocalEnvIfUnset();

  if (
    String(process.env.APP_ENV || '').toLowerCase() === 'production' ||
    String(process.env.VERCEL_ENV || '').toLowerCase() === 'production'
  ) {
    throw new Error('SAFETY BLOCK: Never run mutating lifecycle tests against production.');
  }

  const baseUrl = (args['base-url'] || process.env.NEXT_PUBLIC_APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const isolatedConfirmed =
    args.isolated === 'true' ||
    args['confirm-isolated'] === 'true' ||
    String(process.env.ALLOW_LIFECYCLE_MUTATION || '').toLowerCase() === 'true' ||
    String(process.env.ISOLATED_TEST_TARGET || '').toLowerCase() === 'true';

  if (!isolatedConfirmed) {
    throw new Error(
      'SAFETY BLOCK: Full lifecycle verification mutates school data. Target an isolated non-production database/server and pass --isolated=true (or ALLOW_LIFECYCLE_MUTATION=true).'
    );
  }

  const targetDbExpected = String(args['target-db'] || process.env.LIFECYCLE_TARGET_DB || '').trim().toLowerCase();
  const targetSchoolExpected = String(args['target-school'] || process.env.LIFECYCLE_TARGET_SCHOOL || '').trim().toUpperCase();
  if (!targetDbExpected || !targetSchoolExpected) {
    throw new Error(
      'SAFETY BLOCK: Explicit target verification required. Pass --target-db=<local|supabase:<project-ref>|remote-custom> and --target-school=<SCHOOL_CODE>.'
    );
  }

  if (!isLoopbackBaseUrl(baseUrl) && String(process.env.ALLOW_REMOTE_LIFECYCLE_MUTATION || '').toLowerCase() !== 'true') {
    throw new Error(
      `SAFETY BLOCK: Refusing to run mutating lifecycle suite against non-loopback origin (${baseUrl}) without ALLOW_REMOTE_LIFECYCLE_MUTATION=true.`
    );
  }

  const adminEmail = (args.email || process.env.ADMIN_EMAIL || 'admin@gmail.com').trim();
  const adminPassword = args.password || process.env.ADMIN_PASSWORD || (await promptSecret(`Password for ${adminEmail}: `));
  if (!adminPassword) {
    throw new Error('Provide --password=... or ADMIN_PASSWORD env to run strict live HTTP lifecycle verification.');
  }

  const client = new HttpSessionClient(baseUrl);
  const ts = Date.now().toString().slice(-6);
  const createdResources = {
    tag: ts,
    targetDb: targetDbExpected,
    targetSchool: targetSchoolExpected,
    syntheticMediaAssets: [],
    syntheticDrafts: [],
    records: {},
  };

  console.log(`\nRunning Strict Isolated School Lifecycle Verification against ${baseUrl} (tag=${ts}, targetDb=${targetDbExpected}, targetSchool=${targetSchoolExpected})...`);

  // 1. Strict Health, Runtime Identity, Isolation & Public Readiness Checks
  const healthRes = await client.call('/api/v1/health');
  assert(healthRes.status === 200 && healthRes.body?.data?.database === 'connected', `Health failed: ${JSON.stringify(healthRes.body)}`);
  assert(healthRes.body?.data?.appEnv !== 'production', 'Target server reported appEnv=production');
  assert(Boolean(healthRes.body?.data?.databaseTls?.verified), 'Target DB reported unverified TLS');

  const actualDbIdentity = String(healthRes.body?.data?.databaseIdentity || '').trim().toLowerCase();
  if (!actualDbIdentity || actualDbIdentity === 'unknown') {
    throw new Error(`SAFETY BLOCK: Running server returned unknown databaseIdentity (${actualDbIdentity || 'missing'}).`);
  }
  if (actualDbIdentity !== targetDbExpected) {
    throw new Error(
      `SAFETY BLOCK: Running server databaseIdentity '${actualDbIdentity}' does not match expected --target-db='${targetDbExpected}'.`
    );
  }
  const allowDisposableHosted =
    args['allow-disposable-hosted'] === 'true' ||
    String(process.env.ALLOW_DISPOSABLE_HOSTED_LIFECYCLE || '').toLowerCase() === 'true';
  if (actualDbIdentity !== 'local' && !allowDisposableHosted) {
    throw new Error(
      `SAFETY BLOCK: Running server targets hosted database '${actualDbIdentity}' (protecting live/demo data). Pass --allow-disposable-hosted=true strictly on a disposable staging/sandbox DB.`
    );
  }
  assert(
    Boolean(healthRes.body?.data?.integrations?.cloudinary),
    'Cloudinary integration is disabled; strict lifecycle verification requires active Cloudinary.'
  );

  const settingsRes = await client.call('/api/v1/school-settings');
  assert(settingsRes.status === 200, 'Public /school-settings returned 200');
  const actualSchoolCode = String(
    settingsRes.body?.data?.schoolCode || healthRes.body?.data?.schoolCode || ''
  ).trim().toUpperCase();
  if (!actualSchoolCode || actualSchoolCode !== targetSchoolExpected) {
    throw new Error(
      `SAFETY BLOCK: Target server schoolCode '${actualSchoolCode || 'missing'}' does not match expected --target-school='${targetSchoolExpected}'.`
    );
  }
  const sessions = settingsRes.body?.data?.availableAdmissionSessions || [];
  assert(sessions.length > 0, 'Available admission sessions returned');
  const activeSess = settingsRes.body?.data?.activeAcademicSession || sessions[0];

  const publicNotices = await client.call('/api/v1/notices/public');
  assert(publicNotices.status === 200, 'Public notices returned 200');

  const holidaysRes = await client.call(`/api/v1/holidays?academicSessionId=${encodeURIComponent(activeSess.id)}`);
  assert(holidaysRes.status === 200, 'Holidays endpoint returned 200');
  const workdayIso = pickNonHolidayWorkday(activeSess, holidaysRes.body?.data || []);

  // 2. Public Draft, Unfinalized-Asset Rejection, Private Access Auth, Cloudinary Submit & Tracking
  const draftRes = await client.call('/api/v1/admissions/drafts', {
    method: 'POST',
    body: JSON.stringify({ academicSessionId: activeSess.id, applyingForClass: 'Class 6' }),
  });
  assert(draftRes.status === 201, `Draft creation failed: ${JSON.stringify(draftRes.body)}`);
  const draftData = draftRes.body.data;
  createdResources.syntheticDrafts.push(draftData.draftId);
  const requiredDocs = (draftData.documentRequirements || []).filter((r) => r.isRequired);
  assert(requiredDocs.length > 0, 'At least one required admission document rule must exist for full lifecycle test');

  // Negative Check: unfinalized pending asset cannot be previewed anonymously or attached to application
  const unfinalizedSign = await signDocUpload({
    client,
    purpose: 'admission_document',
    fileName: 'unfinalized_test.pdf',
    mimeType: 'application/pdf',
    bytesBuffer: SAMPLE_PDF_BYTES,
    documentType: requiredDocs[0].documentType,
    draftId: draftData.draftId,
    draftToken: draftData.draftToken,
    academicSessionId: activeSess.id,
  });
  createdResources.syntheticMediaAssets.push({ assetId: unfinalizedSign.assetId, stage: 'unfinalized_negative_check' });
  const unauthAccessRes = await new HttpSessionClient(baseUrl).call(`/api/v1/media/${unfinalizedSign.assetId}/access`);
  assert([401, 403, 404].includes(unauthAccessRes.status), `Unauthenticated media access should fail, got ${unauthAccessRes.status}`);

  const unfinalizedSubmit = await client.call('/api/v1/admissions', {
    method: 'POST',
    body: JSON.stringify({
      draftId: draftData.draftId,
      draftToken: draftData.draftToken,
      academicSessionId: activeSess.id,
      applyingForClass: 'Class 6',
      studentFirstName: 'Blocked',
      studentLastName: `Draft${ts}`,
      dateOfBirth: '2014-05-12',
      gender: 'female',
      parentName: `Parent ${ts}`,
      parentRelationship: 'father',
      email: `e2e.blocked.${ts}@silverdemo.invalid`,
      phone: `99901${ts.padStart(5, '0').slice(0, 5)}`,
      addressLine1: '101 Blocked Lane',
      city: 'Ballia',
      state: 'Uttar Pradesh',
      pincode: '277124',
      documents: [{ mediaAssetId: unfinalizedSign.assetId, documentType: requiredDocs[0].documentType, uploadToken: unfinalizedSign.uploadToken }],
    }),
  });
  assert(unfinalizedSubmit.status >= 400 && unfinalizedSubmit.status < 500, `Unfinalized media attachment should fail 4xx, got ${unfinalizedSubmit.status}`);

  const uploadedDocs = [];
  for (const rule of requiredDocs) {
    const up = await uploadSyntheticDocViaCloudinary({
      client,
      draftId: draftData.draftId,
      draftToken: draftData.draftToken,
      academicSessionId: activeSess.id,
      reqRule: rule,
    });
    createdResources.syntheticMediaAssets.push({ assetId: up.mediaAssetId, stage: `admission_${rule.documentType}` });
    uploadedDocs.push(up);
  }

  // Authorized draft owner preview succeeds; anonymous access to verified private asset fails
  const draftAccessAnon = await new HttpSessionClient(baseUrl).call(`/api/v1/media/${uploadedDocs[0].mediaAssetId}/access`);
  assert([401, 403].includes(draftAccessAnon.status), `Anonymous verified doc access must return 401/403, got ${draftAccessAnon.status}`);

  const draftAccessOk = await client.call(
    `/api/v1/media/${uploadedDocs[0].mediaAssetId}/access?draftId=${encodeURIComponent(draftData.draftId)}`,
    { headers: { 'x-draft-token': draftData.draftToken } }
  );
  assert(draftAccessOk.status === 200 && draftAccessOk.body?.data?.url, 'Authorized draft owner preview failed');
  const streamCheck = await client.call(draftAccessOk.body.data.url);
  assert(streamCheck.status === 200, `Authorized media stream failed with HTTP ${streamCheck.status}`);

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
  const { id: applicationId, applicationNumber: appNo, trackingToken } = admRes.body.data;
  assert(applicationId && appNo && trackingToken, 'Admission tracking token missing');

  const statusRes = await client.call('/api/v1/admissions/status', {
    method: 'POST',
    body: JSON.stringify({ applicationNumber: appNo, trackingToken }),
  });
  assert(statusRes.status === 200, 'Public admission status tracking failed');
  console.log(`  [1/11] Draft, unfinalized block, private preview, Cloudinary submit & tracking verified (${appNo})`);

  // 3. Admin Login, Rejection & Correction Resubmit Cycle, Blocked Approval Guard, Approve + Replay
  const loginRes = await client.call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: adminEmail, password: adminPassword, loginContext: 'admin' }),
  });
  assert(loginRes.status === 200, `Admin login failed: ${loginRes.body?.error?.message}`);
  assert(!loginRes.body.data.user.mustChangePassword, 'Change initial admin password before running lifecycle suite.');

  const dashRes = await client.call(`/api/v1/admin/dashboard?academicSessionId=${encodeURIComponent(activeSess.id)}`);
  assert(dashRes.status === 200, `Admin dashboard returned HTTP ${dashRes.status}`);

  const admDetailRes = await client.call(`/api/v1/admissions/${applicationId}`);
  assert(admDetailRes.status === 200, 'Admin admission detail fetch failed');
  const admDocs = admDetailRes.body?.data?.documents || [];
  assert(admDocs.length > 0, 'Admission detail returned zero documents');

  // Verify docs 1..N, reject doc 0 and request correction from applicant
  for (let i = 1; i < admDocs.length; i++) {
    const revOk = await client.call(`/api/v1/admissions/${applicationId}/documents/${admDocs[i].id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'verified', remarks: 'Verified batch 1' }),
    });
    assert(revOk.status === 200, `Doc verification failed for ${admDocs[i].id}`);
  }
  const rejectDocRes = await client.call(`/api/v1/admissions/${applicationId}/documents/${admDocs[0].id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'rejected', remarks: 'Requires clearer replacement scan' }),
  });
  assert(rejectDocRes.status === 200, `Doc rejection failed: ${JSON.stringify(rejectDocRes.body)}`);

  const corrReqRes = await client.call(`/api/v1/admissions/${applicationId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'correction_requested', remarks: 'Re-upload rejected document' }),
  });
  assert(corrReqRes.status === 200, `Correction request transition failed: ${JSON.stringify(corrReqRes.body)}`);

  const structRes = await client.call(`/api/v1/classes/structure?academicSessionId=${activeSess.id}`);
  assert(structRes.status === 200, 'Fetched class structure');
  const offerings = structRes.body?.data?.offerings || [];
  const subjects = structRes.body?.data?.subjects || [];
  assert(subjects.length > 0, 'School must have at least one configured subject');
  const off6 = offerings.find((o) => String(o.className).includes('6'));
  assert(off6 && off6.sections?.[0], 'Class 6 offering with section required');

  // Assert approval blocked while correction requested / doc rejected
  const blockedApprove = await client.call(`/api/v1/admissions/${applicationId}/approve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `lifecycle-blocked-${applicationId}` },
    body: JSON.stringify({ sectionId: off6.sections[0].id }),
  });
  assert(
    blockedApprove.status === 409 || blockedApprove.status === 422,
    `Approval must reject while document is rejected/unverified, got ${blockedApprove.status}`
  );

  // Applicant uploads replacement doc + resubmits correction
  const replacementRule = requiredDocs.find((r) => r.documentType === admDocs[0].documentType) || requiredDocs[0];
  const replacedDoc = await uploadSyntheticDocViaCloudinary({
    client: new HttpSessionClient(baseUrl),
    academicSessionId: activeSess.id,
    reqRule: replacementRule,
    applicationNumber: appNo,
    trackingToken,
  });
  createdResources.syntheticMediaAssets.push({ assetId: replacedDoc.mediaAssetId, stage: `replacement_${replacementRule.documentType}` });
  const resubmitRes = await new HttpSessionClient(baseUrl).call('/api/v1/admissions/status/resubmit', {
    method: 'POST',
    body: JSON.stringify({
      applicationNumber: appNo,
      trackingToken,
      documents: [replacedDoc],
      applicantRemarks: 'Uploaded clear scan',
    }),
  });
  assert(resubmitRes.status === 200, `Applicant correction resubmit failed: ${JSON.stringify(resubmitRes.body)}`);

  // Admin re-verifies replaced doc, approves & replays
  const refreshedDetail = await client.call(`/api/v1/admissions/${applicationId}`);
  const docToVerify = (refreshedDetail.body?.data?.documents || []).find((d) => d.documentType === replacementRule.documentType);
  assert(Boolean(docToVerify), 'Replaced admission document missing on refreshed detail');
  const verifyReplacement = await client.call(`/api/v1/admissions/${applicationId}/documents/${docToVerify.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'verified', remarks: 'Replacement approved' }),
  });
  assert(verifyReplacement.status === 200, 'Replacement document verification failed');

  const stuTempPwd = `Stu@${ts}Pass!`;
  const approvePayload = JSON.stringify({
    sectionId: off6.sections[0].id,
    initialPassword: stuTempPwd,
    remarks: 'E2E strict approval',
  });
  const approveRes = await client.call(`/api/v1/admissions/${applicationId}/approve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `lifecycle-approve-${applicationId}` },
    body: approvePayload,
  });
  assert(approveRes.status === 200, `Admission approval failed: ${JSON.stringify(approveRes.body)}`);
  const { studentId, enrollmentId, admissionNumber } = approveRes.body.data;
  assert(studentId && enrollmentId && admissionNumber, 'Student identity + enrollment missing');

  const approveReplay = await client.call(`/api/v1/admissions/${applicationId}/approve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `lifecycle-approve-${applicationId}` },
    body: approvePayload,
  });
  assert(
    approveReplay.status === 200 && approveReplay.body?.data?.studentId === studentId,
    'Idempotent double-approve replay failed or returned mismatched studentId'
  );

  // Recoverable Provisioning Check: create student without initialPassword, verify list visibility, recover via retry-provisioning
  const directUnprovRes = await client.call('/api/v1/students', {
    method: 'POST',
    body: JSON.stringify({
      firstName: 'Retry',
      lastName: `Student${ts}`,
      dateOfBirth: '2014-06-15',
      gender: 'male',
      academicSessionId: activeSess.id,
      sectionId: off6.sections[0].id,
      contactPhone: `99902${ts.padStart(5, '0').slice(0, 5)}`,
    }),
  });
  assert(directUnprovRes.status === 201, `Direct unprovisioned student creation failed: ${JSON.stringify(directUnprovRes.body)}`);
  const unprovId = directUnprovRes.body.data.id;
  const unprovAdm = directUnprovRes.body.data.admissionNumber;
  const listUnprov = await client.call(`/api/v1/students?academicSessionId=${encodeURIComponent(activeSess.id)}&search=${encodeURIComponent(unprovAdm)}`);
  assert(listUnprov.status === 200 && (listUnprov.body?.data || []).some((s) => s.id === unprovId), 'Unprovisioned student missing from scoped student list');
  const retryProvRes = await client.call(`/api/v1/students/${unprovId}/retry-provisioning`, {
    method: 'POST',
    body: JSON.stringify({ initialPassword: `Rec@${ts}Pass!` }),
  });
  assert(
    retryProvRes.status === 200 &&
      (retryProvRes.body?.data?.temporaryPassword ||
        retryProvRes.body?.data?.activationLink ||
        ['temporary_password', 'active', 'provisioned', 'activation_sent'].includes(
          String(retryProvRes.body?.data?.provisioningStatus || '')
        )),
    `Retry provisioning recovery failed: ${JSON.stringify(retryProvRes.body)}`
  );

  // Provision Guardian account via Guardians directory
  const grdListRes = await client.call(`/api/v1/guardians?search=${encodeURIComponent(admissionNumber)}`);
  assert(grdListRes.status === 200 && (grdListRes.body?.data || []).length > 0, 'Guardian record missing after approval');
  const guardianRow = grdListRes.body.data[0];
  const grdTempPwd = `Grd@${ts}Pass!`;
  const provGrd = await client.call(`/api/v1/admin/guardians/${guardianRow.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ action: 'provision_account', initialPassword: grdTempPwd }),
  });
  assert(provGrd.status === 200, `Guardian provisioning failed: ${JSON.stringify(provGrd.body)}`);
  console.log(`  [2/11] Correction resubmit, approval replay & provisioning recovery verified (${admissionNumber})`);

  // 4. Teacher Provisioning, Negative Section Allocation Check, Non-Holiday Attendance & Homework + Exam Flow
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

  const unallocatedSection = offerings
    .flatMap((o) => o.sections || [])
    .find((sec) => sec.id !== off6.sections[0].id);
  assert(Boolean(unallocatedSection), 'Need a second section in school structure to verify negative teacher allocation isolation');

  // Create Exam using Class 6 + Subject 0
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
  const examId = exRes.body.data.id;
  const subjsRes = await client.call(`/api/v1/results/subjects?examId=${examId}`);
  assert(subjsRes.status === 200 && (subjsRes.body?.data || []).length > 0, 'Exam subject lookup failed');
  const examSubjectId = subjsRes.body.data[0].id;

  // 5. Fee Billing, Cash Replay, Cumulative Partial Refunds, Cash Closing & Receipts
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
    body: JSON.stringify({ academicSessionId: activeSess.id, feeStructureId: fsRes.body.data.id, periodKey: '2035-99' }),
  });
  assert(badFeeGen.status === 422, `Invalid fee period 2035-99 should reject 422, got ${badFeeGen.status}`);

  for (const monthName of ['May', 'June']) {
    const genRes = await client.call('/api/v1/fees/generate', {
      method: 'POST',
      body: JSON.stringify({ academicSessionId: activeSess.id, feeStructureId: fsRes.body.data.id, periodKey: monthName }),
    });
    assert(genRes.status === 201, `Monthly fee generation failed for ${monthName}: ${JSON.stringify(genRes.body)}`);
  }

  const stuFeesRes = await client.call(`/api/v1/fees/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(stuFeesRes.status === 200, 'Student fee statement fetch failed');
  const chargesList = stuFeesRes.body?.data?.charges || [];
  const mayFee = chargesList.find((c) => String(c.periodKey).endsWith('-05'));
  const juneFee = chargesList.find((c) => String(c.periodKey).endsWith('-06'));
  assert(Boolean(mayFee && juneFee), 'May & June fee charges missing on student statement');

  const cashIdemKey = `e2e-cash-${ts}-0001`;
  const cashPayload = JSON.stringify({
    studentId,
    collectionDate: workdayIso,
    allocations: [
      { studentFeeId: mayFee.id, amountPaise: 100000 },
      { studentFeeId: juneFee.id, amountPaise: 100000 },
    ],
    remarks: 'Multi-month counter cash payment E2E',
  });
  const cashRes = await client.call('/api/v1/fees/payments/cash', {
    method: 'POST',
    headers: { 'Idempotency-Key': cashIdemKey },
    body: cashPayload,
  });
  assert(cashRes.status === 201, `Cash payment failed: ${JSON.stringify(cashRes.body)}`);
  const { paymentId, receiptId, receiptNumber } = cashRes.body.data;
  assert(paymentId && receiptId && receiptNumber, 'Cash collection did not return paymentId/receiptId/receiptNumber');

  const cashReplay = await client.call('/api/v1/fees/payments/cash', {
    method: 'POST',
    headers: { 'Idempotency-Key': cashIdemKey },
    body: cashPayload,
  });
  assert(
    cashReplay.status === 201 && cashReplay.body?.data?.receiptNumber === receiptNumber,
    'Cash idempotency replay produced mismatched receiptNumber'
  );

  // Partial + cumulative refund reconciliation check
  const ref1 = await client.call(`/api/v1/fees/payments/${paymentId}/refund`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `ref1-${ts}` },
    body: JSON.stringify({ amountPaise: 60000, reason: 'Partial refund cycle 1' }),
  });
  assert(ref1.status === 200 && ref1.body?.data?.paymentStatus === 'partially_refunded', `1st refund failed: ${JSON.stringify(ref1.body)}`);

  const ref2 = await client.call(`/api/v1/fees/payments/${paymentId}/refund`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `ref2-${ts}` },
    body: JSON.stringify({ amountPaise: 70000, reason: 'Cumulative refund cycle 2 across charges' }),
  });
  assert(ref2.status === 200 && ref2.body?.data?.paymentStatus === 'partially_refunded', `2nd cumulative refund failed: ${JSON.stringify(ref2.body)}`);

  const excessRef = await client.call(`/api/v1/fees/payments/${paymentId}/refund`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `ref-excess-${ts}` },
    body: JSON.stringify({ amountPaise: 80000, reason: 'Excess over-refund guard check' }),
  });
  assert(excessRef.status === 422, `Excess refund above remaining refundable balance must fail 422, got ${excessRef.status}`);

  const afterRefundFees = await client.call(`/api/v1/fees/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(afterRefundFees.status === 200, 'Post-refund statement fetch failed');
  const postSummary = afterRefundFees.body?.data?.summary;
  assert(
    postSummary.totalPaidPaise === 70000 && postSummary.totalOutstandingPaise === 230000,
    `Expected paid=70000, outstanding=230000 after 200000-(60000+70000) refund, got ${JSON.stringify(postSummary)}`
  );

  // Cash closing verification + closed-day immutability check
  const closingCheckBefore = await client.call(`/api/v1/fees/cash-closing?closingDate=${encodeURIComponent(workdayIso)}`);
  assert(closingCheckBefore.status === 200, 'Cash closing summary fetch failed');
  const expectedDrawerPaise = Math.max(0, Number(closingCheckBefore.body.data.liveSystemCashPaise || 0));
  const closeDrawer = await client.call('/api/v1/fees/cash-closing', {
    method: 'POST',
    body: JSON.stringify({
      closingDate: workdayIso,
      declaredCashPaise: expectedDrawerPaise,
      notes: 'Lifecycle automated cash closing',
    }),
  });
  assert(closeDrawer.status === 201 || closeDrawer.status === 409, `Unexpected cash closing status ${closeDrawer.status}`);

  const closedDayCashAttempt = await client.call('/api/v1/fees/payments/cash', {
    method: 'POST',
    headers: { 'Idempotency-Key': `closed-day-${ts}` },
    body: JSON.stringify({
      studentId,
      collectionDate: workdayIso,
      allocations: [{ studentFeeId: juneFee.id, amountPaise: 10000 }],
    }),
  });
  assert(closedDayCashAttempt.status === 409, `Collecting cash into closed date ${workdayIso} must reject 409, got ${closedDayCashAttempt.status}`);

  const rcptRes = await client.call(`/api/v1/receipts/${encodeURIComponent(receiptId)}`);
  assert(rcptRes.status === 200 && Number(rcptRes.body?.data?.amountPaise) === 200000, 'Official receipt lookup mismatch');
  console.log(`  [3/11] Fees, replay, cumulative partial refunds, cash closing lock & official receipt (${receiptNumber}) verified`);

  // 6. Teacher Activation, Allocation Negative Check, Non-Holiday Attendance, Homework & Marks -> Review -> Publish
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

  const negAtt = await teacherClient.call('/api/v1/attendance', {
    method: 'POST',
    body: JSON.stringify({
      academicSessionId: activeSess.id,
      sectionId: unallocatedSection.id,
      date: workdayIso,
      records: [{ enrollmentId, status: 'present' }],
    }),
  });
  assert(negAtt.status === 403, `Teacher attendance on unallocated section must return 403, got ${negAtt.status}`);

  const attRes = await teacherClient.call('/api/v1/attendance', {
    method: 'POST',
    body: JSON.stringify({
      academicSessionId: activeSess.id,
      sectionId: off6.sections[0].id,
      date: workdayIso,
      records: [{ enrollmentId, status: 'present', remarks: 'Strict workday check' }],
    }),
  });
  assert(attRes.status === 200, `Strict non-holiday attendance on ${workdayIso} failed: ${JSON.stringify(attRes.body)}`);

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
  const homeworkId = hwRes.body.data.id;

  // Complete marks for section A via teacher, and any other Class 6 section students via admin so readiness is 100%
  const teacherRosterRes = await teacherClient.call(`/api/v1/results/subjects?examSubjectId=${examSubjectId}&sectionId=${off6.sections[0].id}`);
  assert(teacherRosterRes.status === 200, 'Teacher marks roster fetch failed');
  const secARoster = teacherRosterRes.body?.data?.roster || [];
  assert(secARoster.length > 0, 'Section A exam marks roster must be non-empty');

  const secAEntries = secARoster.map((r) => ({
    enrollmentId: r.enrollmentId,
    assessmentStatus: r.enrollmentId === enrollmentId ? 'present' : 'exempt',
    marksObtained: r.enrollmentId === enrollmentId ? 88 : null,
  }));
  const marksRes = await teacherClient.call('/api/v1/results/marks', {
    method: 'POST',
    body: JSON.stringify({ examSubjectId, submitForReview: true, entries: secAEntries }),
  });
  assert(marksRes.status === 200, `Teacher marks submission failed: ${JSON.stringify(marksRes.body)}`);

  const fullRosterRes = await client.call(`/api/v1/results/subjects?examSubjectId=${examSubjectId}`);
  const remainingEntries = (fullRosterRes.body?.data?.roster || [])
    .filter((r) => r.sectionId !== off6.sections[0].id && (r.assessmentStatus === 'not_entered' || !r.submissionState || r.submissionState === 'draft'))
    .map((r) => ({ enrollmentId: r.enrollmentId, assessmentStatus: 'exempt', marksObtained: null }));
  if (remainingEntries.length > 0) {
    const fillOtherSecs = await client.call('/api/v1/results/marks', {
      method: 'POST',
      body: JSON.stringify({ examSubjectId, submitForReview: true, entries: remainingEntries }),
    });
    assert(fillOtherSecs.status === 200, 'Filling sibling section readiness failed');
  }

  const revExRes = await client.call(`/api/v1/results/exams/${examId}/review`, {
    method: 'POST',
    body: JSON.stringify({ decision: 'reviewed' }),
  });
  assert(revExRes.status === 200, `Admin exam review failed: ${JSON.stringify(revExRes.body)}`);

  const pubExRes = await client.call(`/api/v1/results/exams/${examId}/publish`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  assert(pubExRes.status === 200 && Number(pubExRes.body?.data?.reportCards || 0) >= 1, `Admin exam publish failed: ${JSON.stringify(pubExRes.body)}`);
  console.log('  [4/11] Teacher negative section check, workday attendance, homework & exam publish verified');

  // 7. Student Activation, Homework Submit -> Teacher Review, Report Cards & Isolation
  const stuClient = new HttpSessionClient(baseUrl);
  const sLogin = await stuClient.call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: admissionNumber, password: stuTempPwd, loginContext: 'student' }),
  });
  assert(sLogin.status === 200, 'Student login failed');
  const sChgPwd = await stuClient.call('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: stuTempPwd, newPassword: `NewStu@${ts}!` }),
  });
  assert(sChgPwd.status === 200, 'Student password activation failed');

  const ownFees = await stuClient.call(`/api/v1/fees/student/${studentId}`);
  assert(ownFees.status === 200, 'Student fee statement fetch failed');
  const ownAtt = await stuClient.call(`/api/v1/attendance/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(
    ownAtt.status === 200 && (ownAtt.body?.data?.records || []).some((r) => String(r.attendanceDate || r.attendance_date || '').startsWith(workdayIso)),
    'Student persisted non-holiday attendance record missing'
  );

  const subHw = await stuClient.call(`/api/v1/homework/${homeworkId}/submit`, {
    method: 'POST',
    body: JSON.stringify({ submissionText: 'Completed exercises 1-5.' }),
  });
  assert(subHw.status === 201 && subHw.body?.data?.id, `Student homework submit failed: ${JSON.stringify(subHw.body)}`);

  const revHw = await teacherClient.call(`/api/v1/homework/${homeworkId}/submit`, {
    method: 'PATCH',
    body: JSON.stringify({ submissionId: subHw.body.data.id, teacherFeedback: 'Well done, clear steps.' }),
  });
  assert(revHw.status === 200 && revHw.body?.data?.status === 'reviewed', `Teacher homework review failed: ${JSON.stringify(revHw.body)}`);

  const ownResults = await stuClient.call(`/api/v1/results/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(
    ownResults.status === 200 && (ownResults.body?.data || []).some((rc) => Number(rc.snapshotJson?.totalObtained ?? rc.snapshot_json?.totalObtained) === 88),
    'Published report card with 88 marks missing for student'
  );

  const stuVaultDocs = await stuClient.call(`/api/v1/students/${studentId}/documents`);
  assert(stuVaultDocs.status === 200 && (stuVaultDocs.body?.data || []).length >= 1, 'Student document vault missing vaulted admission docs');
  const firstVaultAssetId = stuVaultDocs.body.data[0].mediaAssetId;
  const vaultPreviewRes = await stuClient.call(`/api/v1/media/${firstVaultAssetId}/access`);
  assert(vaultPreviewRes.status === 200 && vaultPreviewRes.body?.data?.url, 'Student vault private document preview failed');

  assert((await stuClient.call('/api/v1/admin/dashboard')).status === 403, 'Student blocked from admin dashboard');
  assert((await stuClient.call('/api/v1/reports/enrollment')).status === 403, 'Student blocked from admin reports');
  console.log('  [5/11] Student homework review, attendance, report card, private vault & 403 isolation verified');

  // 8. Independent Guardian Activation & Linked Child Access
  const grdClient = new HttpSessionClient(baseUrl);
  const gLogin = await grdClient.call('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: familyEmail, password: grdTempPwd, loginContext: 'parent' }),
  });
  assert(gLogin.status === 200, `Guardian login failed: ${JSON.stringify(gLogin.body)}`);
  const gChg = await grdClient.call('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: grdTempPwd, newPassword: `NewGrd@${ts}!` }),
  });
  assert(gChg.status === 200, 'Guardian password activation failed');
  const myChildrenRes = await grdClient.call('/api/v1/guardians');
  assert(
    myChildrenRes.status === 200 && (myChildrenRes.body?.data || []).some((c) => c.studentId === studentId || c.id === studentId),
    'Guardian failed to see linked newly admitted child'
  );
  console.log('  [6/11] Independent Guardian activation & linked child access verified');

  // 9. Next-Year Session Prep, Promotion Preview/Execute, Rollover Activation & Historical Preservation
  const allSessRes = await client.call('/api/v1/classes/sessions');
  assert(allSessRes.status === 200, 'Academic sessions lookup failed');
  const nextSessSpec = deriveNextConsecutiveSessionSpec(activeSess, allSessRes.body?.data || []);
  const nextSessName = nextSessSpec.name;
  let nextSessId = nextSessSpec.existingDraftId;
  if (!nextSessId) {
    const createNextSess = await client.call('/api/v1/classes/sessions', {
      method: 'POST',
      body: JSON.stringify({
        name: nextSessSpec.name,
        startDate: nextSessSpec.startDate,
        endDate: nextSessSpec.endDate,
        setAsDefault: false,
      }),
    });
    assert(createNextSess.status === 201, `Draft next session creation failed: ${JSON.stringify(createNextSess.body)}`);
    nextSessId = createNextSess.body.data.id;
  }

  createdResources.records = {
    applicationId,
    applicationNumber: appNo,
    studentId,
    admissionNumber,
    retryStudentId: unprovId,
    guardianId: guardianRow.id,
    teacherId,
    examId,
    homeworkId,
    paymentId,
    receiptNumber,
    sourceSessionId: activeSess.id,
    nextSessionId: nextSessId,
    nextSessionName: nextSessName,
  };

  const bootNext = await client.call('/api/v1/classes', {
    method: 'POST',
    body: JSON.stringify({ action: 'bootstrap_catalog', academicSessionId: nextSessId }),
  });
  assert(bootNext.status === 201 || bootNext.status === 200, `Bootstrapping target session failed: ${JSON.stringify(bootNext.body)}`);

  const nextStruct = await client.call(`/api/v1/classes/structure?academicSessionId=${nextSessId}`);
  const off7Next = (nextStruct.body?.data?.offerings || []).find((o) => String(o.className).includes('7'));
  assert(off7Next && off7Next.sections?.[0], 'Target Class 7 offering required for promotion rollover check');

  const promoItems = [
    {
      sourceEnrollmentId: enrollmentId,
      decision: 'promote',
      targetOfferingId: off7Next.id,
      targetSectionId: off7Next.sections[0].id,
    },
  ];
  const promoPreview = await client.call('/api/v1/promotions/preview', {
    method: 'POST',
    body: JSON.stringify({ sourceSessionId: activeSess.id, targetSessionId: nextSessId, items: promoItems }),
  });
  assert(
    promoPreview.status === 200 && promoPreview.body?.data?.ready && promoPreview.body?.data?.previewHash,
    `Promotion preview failed: ${JSON.stringify(promoPreview.body)}`
  );

  const promoExec = await client.call('/api/v1/promotions/execute', {
    method: 'POST',
    headers: { 'Idempotency-Key': `promo-exec-${ts}` },
    body: JSON.stringify({
      sourceSessionId: activeSess.id,
      targetSessionId: nextSessId,
      expectedPreviewHash: promoPreview.body.data.previewHash,
      items: promoItems,
    }),
  });
  assert(promoExec.status === 201, `Promotion execution failed: ${JSON.stringify(promoExec.body)}`);

  const activateNext = await client.call(`/api/v1/classes/sessions/${nextSessId}/activate`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  assert(activateNext.status === 200, `Next session activation failed: ${JSON.stringify(activateNext.body)}`);

  // Historical preservation check across Student & Guardian portals after rollover activation
  const histStuAtt = await stuClient.call(`/api/v1/attendance/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(histStuAtt.status === 200 && (histStuAtt.body?.data?.records || []).length >= 1, 'Historical student attendance lost after rollover');
  const histGrdResults = await grdClient.call(`/api/v1/results/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(histGrdResults.status === 200 && (histGrdResults.body?.data || []).length >= 1, 'Historical guardian report card lost after rollover');
  const histGrdFees = await grdClient.call(`/api/v1/fees/student/${studentId}?academicSessionId=${activeSess.id}`);
  assert(histGrdFees.status === 200 && histGrdFees.body?.data?.summary?.totalPaidPaise === 70000, 'Historical fee summary corrupted after rollover');
  console.log(`  [7/11] Next-year prep, promotion execute, activation (${nextSessName}) & historical preservation verified`);

  // 10. Reports Pagination + Complete CSV Export Headers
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
      repCsv.headers.get('x-report-truncated') !== null &&
      repCsv.text.includes(receiptNumber),
    `Complete CSV export check failed (${repCsv.status})`
  );
  console.log('  [8/11] Paginated reports JSON & CSV truncation/completeness headers verified');

  // Safe orphan/draft media dry-run inspection (never mutates pre-existing records)
  const opsDryRun = await client.call('/api/v1/admin/ops-health', {
    method: 'POST',
    body: JSON.stringify({ action: 'cleanup_media_dry_run' }),
  });
  assert(opsDryRun.status === 200, `Ops media cleanup dry-run check failed: ${JSON.stringify(opsDryRun.body)}`);

  const slowCalls = client.timings.filter((t) => t.elapsedMs > 1000);
  console.log('\nCreated Lifecycle Resource Manifest (preserved cleanly — zero pre-existing data removed):');
  console.log(JSON.stringify(createdResources, null, 2));
  console.log('\nAPI Latency Summary (Admin Session):');
  for (const t of client.timings) {
    console.log(`   ${t.method.padEnd(5)} ${t.routePath.padEnd(45)} ${t.status} (${t.elapsedMs}ms)`);
  }
  if (slowCalls.length > 0) {
    console.warn(`   WARNING: ${slowCalls.length} endpoints exceeded 1000ms warm latency target.`);
  }

  assert(fsSync.existsSync(repoRoot), 'Repo root exists');
  console.log('\nStrict Isolated School Lifecycle Verification PASSED cleanly!');
}

main().catch((err) => {
  console.error('School lifecycle verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
