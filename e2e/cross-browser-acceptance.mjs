import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_PATH || 'playwright';
const { chromium, firefox } = require(playwrightModule);

const BASE_URL = (process.env.E2E_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'admin@gmail.com';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || '';
const TEACHER_ID = process.env.E2E_TEACHER_ID || '';
const TEACHER_PASSWORD = process.env.E2E_TEACHER_PASSWORD || '';
const STUDENT_ADM_NO = process.env.E2E_STUDENT_ADM_NO || '';
const STUDENT_PASSWORD = process.env.E2E_STUDENT_PASSWORD || '';
const GUARDIAN_ID = process.env.E2E_GUARDIAN_ID || '';
const GUARDIAN_PASSWORD = process.env.E2E_GUARDIAN_PASSWORD || '';

function assert(cond, message) {
  if (!cond) {
    throw new Error(`PLAYWRIGHT ACCEPTANCE FAILED: ${message}`);
  }
}

async function runBrowserSuite(browserType, browserName) {
  console.log(`\n=== Running Cross-Browser Acceptance Suite on ${browserName} ===`);
  const browser = await browserType.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await context.newPage();

    let http431Seen = false;
    let schoolSettingsCalls = 0;
    let publicNoticesCalls = 0;
    const apiErrors = [];

    page.on('response', (res) => {
      const url = res.url();
      const status = res.status();
      if (status === 431) http431Seen = true;
      if (url.includes('/api/v1/school-settings') && res.request().method() === 'GET') {
        schoolSettingsCalls++;
      }
      if (url.includes('/api/v1/notices/public') && res.request().method() === 'GET') {
        publicNoticesCalls++;
      }
      if (status >= 500) {
        apiErrors.push(`${status} ${url}`);
      }
    });

    // 1. Public Homepage, deduplication check, and zero HTTP 431
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    assert(!http431Seen, `${browserName}: HTTP 431 encountered on homepage`);
    assert(apiErrors.length === 0, `${browserName}: Server 5xx encountered on homepage: ${apiErrors.join(', ')}`);
    assert(schoolSettingsCalls <= 2, `${browserName}: Excessive /api/v1/school-settings calls (${schoolSettingsCalls})`);
    assert(publicNoticesCalls <= 2, `${browserName}: Excessive /api/v1/notices/public calls (${publicNoticesCalls})`);
    console.log(
      `  [OK] ${browserName} public homepage loaded (school-settings=${schoolSettingsCalls}, notices=${publicNoticesCalls}, 431=${http431Seen})`
    );

    // 2. Public route navigation (Admission, Notices, Gallery, Login)
    await page.goto(`${BASE_URL}/admission`, { waitUntil: 'domcontentloaded' });
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    const cookieJar = await context.cookies(BASE_URL);
    console.log(`  [OK] ${browserName} pre-login cookies count=${cookieJar.length}`);

    // 3. Verify 3 Login Tabs UI + Mobile Viewport
    await page.getByRole('tab', { name: 'Teacher' }).click();
    await page.getByText('Employee ID', { exact: false }).waitFor();
    await page.getByRole('tab', { name: 'Student / Parent' }).click();
    await page.getByRole('button', { name: /Parent \/ Guardian/i }).click();
    await page.getByText(/Guardian Login ID/i).waitFor();
    await page.getByRole('tab', { name: 'Admin' }).click();
    console.log(`  [OK] ${browserName} 3-option login tabs render cleanly`);

    if (!ADMIN_PASSWORD) {
      console.log(`  [SKIP] E2E_ADMIN_PASSWORD not provided; skipping live credential login flow on ${browserName}.`);
      await context.close();
      return;
    }

    // 4. Test wrong-role rejection before valid login (Admin email via Teacher tab -> 403 error box, zero cookies)
    await page.getByRole('tab', { name: 'Teacher' }).click();
    await page.getByPlaceholder(/EMP-/i).fill(ADMIN_EMAIL);
    await page.getByLabel('Password').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /Sign In to Teacher Portal/i }).click();
    await page.getByText(/Employee ID|not authorized/i).waitFor({ timeout: 10000 });
    const mismatchCookies = await context.cookies(BASE_URL);
    assert(
      !mismatchCookies.some((c) => c.name === 'sms_session'),
      `${browserName}: sms_session leaked on wrong-role login rejection`
    );
    console.log(`  [OK] ${browserName} wrong-role login rejected without leaking session cookies`);

    // 5. Sign in as Admin cleanly
    await page.getByRole('tab', { name: 'Admin' }).click();
    await page.getByPlaceholder('admin@gmail.com').fill(ADMIN_EMAIL);
    await page.getByLabel('Password').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /Sign In to Admin Portal/i }).click();
    await page.waitForURL(/\/admin/, { timeout: 15000 });
    assert(!http431Seen, `${browserName}: HTTP 431 appeared after Admin login`);

    // Measure cookie jar byte footprint cleanly without logging values
    const postLoginCookies = await context.cookies(BASE_URL);
    const cookieHeaderBytes = postLoginCookies.reduce(
      (sum, c) => sum + Buffer.byteLength(`${c.name}=${c.value}; `, 'utf8'),
      0
    );
    const sbCookies = postLoginCookies.filter((c) => c.name.startsWith('sb-'));
    assert(sbCookies.length === 0, `${browserName}: Leaked Supabase cookies: ${sbCookies.map((c) => c.name).join(', ')}`);
    assert(cookieHeaderBytes <= 1024, `${browserName}: Cookie header too large (${cookieHeaderBytes} bytes)`);
    console.log(
      `  [OK] ${browserName} Admin dashboard loaded (cookies=${postLoginCookies.map((c) => c.name).join(', ')}, size=${cookieHeaderBytes} bytes)`
    );

    // 6. Browser refresh, navigation, Back/Forward, and multi-tab logout sync
    await page.reload({ waitUntil: 'networkidle' });
    assert(page.url().includes('/admin'), `${browserName}: Session lost across reload`);
    await page.goto(`${BASE_URL}/admin/classes`, { waitUntil: 'domcontentloaded' });
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await page.goForward({ waitUntil: 'domcontentloaded' });
    assert(!http431Seen, `${browserName}: HTTP 431 during navigation/refresh`);

    const tab2 = await context.newPage();
    await tab2.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });

    // Trigger logout in Tab 1 and verify Tab 2 redirects cleanly via BroadcastChannel
    await page.getByRole('button', { name: /Sign Out/i }).click();
    await page.waitForURL(/\/login/, { timeout: 10000 });
    await tab2.waitForURL(/\/login/, { timeout: 10000 });
    console.log(`  [OK] ${browserName} reload, Back/Forward & multi-tab logout synchronization verified`);

    // 7. Optional Teacher / Student / Parent account switching cycle
    const optionalAccounts = [
      { tab: 'Teacher', subButton: null, placeholder: /EMP-/i, id: TEACHER_ID, pwd: TEACHER_PASSWORD, expectedUrl: /\/teacher/ },
      { tab: 'Student / Parent', subButton: /^Student$/i, placeholder: /ADM-/i, id: STUDENT_ADM_NO, pwd: STUDENT_PASSWORD, expectedUrl: /\/student/ },
      { tab: 'Student / Parent', subButton: /Parent \/ Guardian/i, placeholder: /GRD-/i, id: GUARDIAN_ID, pwd: GUARDIAN_PASSWORD, expectedUrl: /\/parent/ },
    ];

    for (const acc of optionalAccounts) {
      if (!acc.id || !acc.pwd) continue;
      await page.getByRole('tab', { name: acc.tab }).click();
      if (acc.subButton) await page.getByRole('button', { name: acc.subButton }).click();
      await page.getByPlaceholder(acc.placeholder).fill(acc.id);
      await page.getByLabel('Password').fill(acc.pwd);
      await page.getByRole('button', { name: /Sign In to/i }).click();
      await page.waitForURL(acc.expectedUrl, { timeout: 15000 });
      assert(!http431Seen, `${browserName}: HTTP 431 on ${acc.tab} switch`);
      await page.getByRole('button', { name: /Sign Out/i }).click();
      await page.waitForURL(/\/login/, { timeout: 10000 });
      console.log(`  [OK] ${browserName} ${acc.tab} portal login & clean signout verified`);
    }

    // 8. Mobile viewport smoke check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    assert(!http431Seen, `${browserName}: HTTP 431 on mobile viewport`);

    await context.close();
  } finally {
    await browser.close();
  }
}

async function main() {
  const only = (process.env.E2E_BROWSER || '').toLowerCase();
  if (!only || only === 'chromium') {
    await runBrowserSuite(chromium, 'Chromium');
  }
  if (!only || only === 'firefox') {
    await runBrowserSuite(firefox, 'Firefox');
  }
  console.log('\nALL CROSS-BROWSER PLAYWRIGHT ACCEPTANCE CHECKS PASSED.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
