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

async function waitForUrlWithDiagnostics(page, pattern, stepLabel, diagnostics) {
  try {
    await page.waitForURL(pattern, { waitUntil: 'domcontentloaded', timeout: 20000 });
  } catch (err) {
    const bodySnippet = await page
      .locator('body')
      .innerText()
      .then((t) => t.replace(/\s+/g, ' ').trim().slice(0, 220))
      .catch(() => '');
    const recentApi = diagnostics.apiFailures.slice(-5).join(' | ') || 'none';
    const recentPageErrs = diagnostics.pageErrors.slice(-3).join(' | ') || 'none';
    throw new Error(
      `PLAYWRIGHT ACCEPTANCE FAILED [${stepLabel}]: expected URL ${pattern}, actual URL=${page.url()}, apiFailures=[${recentApi}], pageErrors=[${recentPageErrs}], body="${bodySnippet}" (${err instanceof Error ? err.message : String(err)})`
    );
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
    const recentApiStatuses = [];
    const diagnostics = { apiFailures: [], pageErrors: [] };

    const runRoleStep = async (stepLabel, fn) => {
      console.log(`  [STEP] ${browserName}: ${stepLabel}...`);
      try {
        return await fn();
      } catch (err) {
        const me = await context.request.get(`${BASE_URL}/api/v1/auth/me`, { timeout: 5000 }).catch(() => null);
        const meBody = me ? await me.json().catch(() => null) : null;
        const cookies = await context.cookies(BASE_URL).catch(() => []);
        console.error(
          `  [FAIL] ${browserName}: ${stepLabel}; path=${new URL(page.url()).pathname}; auth/me=${me?.status() ?? 'unavailable'}; role=${meBody?.data?.user?.activeRole ?? 'none'}; error=${meBody?.error?.code ?? 'none'}; cookies=${cookies.map((c) => c.name).join(',') || 'none'}; recentApi=${recentApiStatuses.slice(-12).join(', ')}`
        );
        throw err;
      }
    };

    page.on('pageerror', (err) => {
      diagnostics.pageErrors.push(err?.message || String(err));
    });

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
      if (url.includes('/api/v1/')) {
        recentApiStatuses.push(`${res.request().method()} ${new URL(url).pathname} ${status}`);
        if (recentApiStatuses.length > 30) recentApiStatuses.shift();
        if ((status === 401 || status >= 403) && !url.includes('/auth/login')) {
          diagnostics.apiFailures.push(`${res.request().method()} ${new URL(url).pathname} -> ${status}`);
        }
      }
    });

    // 1. Public Homepage + WebsiteIntro regression (never blocks /admission or /login)
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    assert(!http431Seen, `${browserName}: HTTP 431 encountered on homepage`);
    assert(apiErrors.length === 0, `${browserName}: Server 5xx encountered on homepage: ${apiErrors.join(', ')}`);
    assert(schoolSettingsCalls <= 2, `${browserName}: Excessive /api/v1/school-settings calls (${schoolSettingsCalls})`);
    assert(publicNoticesCalls <= 2, `${browserName}: Excessive /api/v1/notices/public calls (${publicNoticesCalls})`);

    const introSelector = '[aria-label="Samudri Devi Inter College Cinematic Experience"]';
    // Even if homepage intro appeared first, navigating straight to /admission & /login must clear it completely
    await page.goto(`${BASE_URL}/admission`, { waitUntil: 'domcontentloaded' });
    assert((await page.locator(introSelector).count()) === 0, `${browserName}: WebsiteIntro leaked onto /admission`);
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
    assert((await page.locator(introSelector).count()) === 0, `${browserName}: WebsiteIntro leaked onto /login`);

    // Verify Skip Intro & reduced-motion behavior cleanly on a fresh homepage page
    const skipContext = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const skipPage = await skipContext.newPage();
    await skipPage.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    const skipBtn = skipPage.getByRole('button', { name: /Skip Intro/i });
    if ((await skipBtn.count()) > 0) {
      await skipBtn.first().click();
      await skipPage.locator(introSelector).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
    }
    await skipContext.close();

    const reducedContext = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      reducedMotion: 'reduce',
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    assert(
      (await reducedPage.locator(introSelector).count()) === 0,
      `${browserName}: WebsiteIntro mounted despite prefers-reduced-motion`
    );
    await reducedContext.close();

    const cookieJar = await context.cookies(BASE_URL);
    console.log(
      `  [OK] ${browserName} homepage & WebsiteIntro safety verified (school-settings=${schoolSettingsCalls}, notices=${publicNoticesCalls}, cookies=${cookieJar.length}, 431=${http431Seen})`
    );

    // 2. Verify 3 Login Tabs UI immediately clickable (zero pointer interception)
    await page.getByRole('tab', { name: 'Teacher' }).click();
    await page.getByPlaceholder(/EMP-/i).waitFor();
    await page.getByRole('tab', { name: 'Student / Parent' }).click();
    await page.getByRole('button', { name: /Parent \/ Guardian/i }).click();
    await page.getByPlaceholder(/GRD-/i).waitFor();
    await page.getByRole('tab', { name: 'Admin' }).click();
    console.log(`  [OK] ${browserName} 3-option login tabs render cleanly without pointer interception`);

    if (!ADMIN_PASSWORD) {
      assert(
        process.env.E2E_REQUIRE_FULL_E2E !== 'true',
        `${browserName}: E2E_ADMIN_PASSWORD is required when E2E_REQUIRE_FULL_E2E=true`
      );
      console.log(`  [SKIP] E2E_ADMIN_PASSWORD not provided; skipping live credential login flow on ${browserName}.`);
      await context.close();
      return;
    }

    // 4. Test wrong-role rejection before valid login (Admin email via Teacher tab -> 403 error box, zero cookies)
    await page.getByRole('tab', { name: 'Teacher' }).click();
    await page.getByPlaceholder(/EMP-/i).fill(ADMIN_EMAIL);
    await page.getByLabel('Password').fill(ADMIN_PASSWORD);
    const mismatchResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/auth/login') && res.request().method() === 'POST',
      { timeout: 20000 }
    );
    await page.getByRole('button', { name: /Sign In to Teacher Portal/i }).click();
    const mismatchRes = await mismatchResPromise;
    const mismatchStatus = mismatchRes.status();
    const mismatchBody = await mismatchRes.json().catch(() => null);
    assert(
      mismatchStatus === 403,
      `${browserName}: Wrong-role rejection expected HTTP 403 but got HTTP ${mismatchStatus} (${mismatchBody?.error?.code || 'unknown'}: ${mismatchBody?.error?.message || 'no error message'}). Ensure E2E_ADMIN_PASSWORD matches ${ADMIN_EMAIL} and wait 60s if rate-limited.`
    );
    const mismatchAlert = page.locator('.bg-rose-50').first();
    await mismatchAlert.waitFor({ timeout: 10000 });
    const mismatchText = (await mismatchAlert.innerText()).trim();
    assert(
      /Teacher portal assignment|Employee ID|not authorized/i.test(mismatchText),
      `${browserName}: Unexpected error banner text on wrong-role 403 rejection: "${mismatchText}"`
    );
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
    const adminLoginResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/auth/login') && res.request().method() === 'POST',
      { timeout: 20000 }
    );
    await page.getByRole('button', { name: /Sign In to Admin Portal/i }).click();
    const adminLoginRes = await adminLoginResPromise;
    if (adminLoginRes.status() !== 200) {
      const adminErrBody = await adminLoginRes.json().catch(() => null);
      throw new Error(
        `PLAYWRIGHT ACCEPTANCE FAILED: ${browserName}: Admin login returned HTTP ${adminLoginRes.status()} (${adminErrBody?.error?.code || 'unknown'}: ${adminErrBody?.error?.message || 'no error message'})`
      );
    }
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

    // Verify simplified 9 primary Admin navigation items
    const adminNavLinks = page.locator('aside nav[aria-label="admin sidebar navigation"] a');
    await adminNavLinks.first().waitFor({ timeout: 10000 });
    const navLabels = (await adminNavLinks.allInnerTexts()).map((t) => t.trim());
    assert(navLabels.length <= 9, `${browserName}: Expected <= 9 simplified admin nav links, got ${navLabels.length}`);
    for (const reqLabel of ['Dashboard', 'Admissions', 'Students', 'Teachers', 'Academics', 'Fees', 'Website', 'Reports', 'Settings']) {
      assert(navLabels.some((l) => l.includes(reqLabel)), `${browserName}: Missing primary nav item '${reqLabel}'`);
    }

    // Verify simplified 5-tab Fees workspace (UPI reconciliation hidden when deferred)
    await page.goto(`${BASE_URL}/admin/fees`, { waitUntil: 'networkidle' });
    const activationBannerCount = await page.getByText('Account Activation Required').count();
    assert(
      activationBannerCount === 0,
      `${browserName}: ${ADMIN_EMAIL} still has must_change_password=true ("Account Activation Required"). Complete password change in UI first before running workspace acceptance checks.`
    );
    for (const feeTab of ['Collect Fees', 'Outstanding Dues', 'Fee Structure', 'Receipts', 'Daily Collection']) {
      await page.getByRole('button', { name: new RegExp(feeTab, 'i') }).first().waitFor();
    }

    // 6. Browser refresh, navigation, Back/Forward, and multi-tab logout sync
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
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
    await tab2.close();
    console.log(`  [OK] ${browserName} simplified admin nav, fees tabs, Back/Forward & multi-tab logout verified`);

    // 7. Teacher / Student / Parent account switching cycle + Parent Child Context check
    const optionalAccounts = [
      { tab: 'Teacher', subButton: null, placeholder: /EMP-/i, id: TEACHER_ID, pwd: TEACHER_PASSWORD, expectedUrl: /\/teacher/, name: 'Teacher' },
      { tab: 'Student / Parent', subButton: /^Student$/i, placeholder: /ADM-/i, id: STUDENT_ADM_NO, pwd: STUDENT_PASSWORD, expectedUrl: /\/student/, name: 'Student' },
      { tab: 'Student / Parent', subButton: /Parent \/ Guardian/i, placeholder: /GRD-/i, id: GUARDIAN_ID, pwd: GUARDIAN_PASSWORD, expectedUrl: /\/parent/, name: 'Parent' },
    ];

    for (const acc of optionalAccounts) {
      if (!acc.id || !acc.pwd) {
        assert(
          process.env.E2E_REQUIRE_FULL_E2E !== 'true' && process.env.E2E_REQUIRE_ALL_ROLES !== 'true',
          `${browserName}: Missing credentials for ${acc.name} portal cycle`
        );
        console.log(`  [SKIP] ${browserName}: ${acc.name} credentials not supplied`);
        continue;
      }

      const returnedJson = await runRoleStep(`${acc.name} (${acc.id}) login`, async () => {
        await page.getByRole('tablist', { name: 'Portal login options' }).waitFor({ timeout: 10000 });
        await page.getByRole('tab', { name: acc.tab }).click();
        if (acc.subButton) await page.getByRole('button', { name: acc.subButton }).click();
        await page.getByPlaceholder(acc.placeholder).fill(acc.id);
        await page.getByLabel('Password').fill(acc.pwd);
        const portalResPromise = page.waitForResponse(
          (res) => res.url().includes('/api/v1/auth/login') && res.request().method() === 'POST',
          { timeout: 20000 }
        );
        await page.getByRole('button', { name: /Sign In to/i }).click();
        const portalRes = await portalResPromise;
        const portalJson = await portalRes.json().catch(() => null);
        if (portalRes.status() !== 200) {
          throw new Error(
            `${browserName}: ${acc.name} (${acc.id}) login returned HTTP ${portalRes.status()} (${portalJson?.error?.code || 'unknown'}: ${portalJson?.error?.message || 'no error message'}).`
          );
        }
        return portalJson;
      });

      const returnedPortalPath = returnedJson?.data?.portalPath;
      const returnedActiveRole = returnedJson?.data?.user?.activeRole;
      assert(
        expectedPathMatches(returnedPortalPath, acc.expectedUrl),
        `${browserName}: ${acc.name} returned unexpected portalPath="${returnedPortalPath}" (activeRole="${returnedActiveRole}")`
      );
      assert(
        !returnedJson?.data?.user?.mustChangePassword,
        `${browserName}: ${acc.name} (${acc.id}) has mustChangePassword=true; complete activation before acceptance`
      );

      await runRoleStep(`${acc.name} dashboard hydration`, async () => {
        await waitForUrlWithDiagnostics(page, acc.expectedUrl, `${browserName} ${acc.name} login -> dashboard`, diagnostics);
        await page.getByRole('button', { name: /Sign Out/i }).waitFor({ timeout: 20000 });
        const meRes = await context.request.get(`${BASE_URL}/api/v1/auth/me`, { timeout: 10000 });
        assert(meRes.status() === 200, `${browserName}: ${acc.name} /auth/me failed after navigation (${meRes.status()})`);
        const meBody = await meRes.json();
        const expectedRole = acc.name === 'Parent' ? 'guardian' : acc.name.toLowerCase();
        assert(meBody?.data?.user?.activeRole === expectedRole, `${browserName}: ${acc.name} role mismatch (${meBody?.data?.user?.activeRole})`);
      });
      assert(!http431Seen, `${browserName}: HTTP 431 on ${acc.name} login`);

      if (acc.name === 'Parent') {
        await runRoleStep('Parent linked children & multi-page child switching', async () => {
          await page.waitForLoadState('networkidle');
          const childSelect = page.getByLabel('Select Linked Child');
          await childSelect.waitFor({ state: 'visible', timeout: 20000 });
          await childSelect.locator('option').first().waitFor({ state: 'attached', timeout: 20000 });
          const requireMulti =
            process.env.E2E_EXPECT_MULTI_CHILD === 'true' ||
            ['parent.demo@silverdemo.invalid', 'parent.a@sdicusasa.test', 'grd-001'].includes(acc.id.toLowerCase());
          if (requireMulti) {
            await childSelect.locator('option').nth(1).waitFor({ state: 'attached', timeout: 15000 });
          }
          const opts = await childSelect.locator('option').all();
          assert(!requireMulti || opts.length >= 2, `${browserName}: Expected >= 2 linked children for multi-child Parent test, got ${opts.length}`);

          if (opts.length > 1) {
            const secondVal = await opts[1].getAttribute('value');
            assert(Boolean(secondVal), `${browserName}: Second child option value is empty`);
            await childSelect.selectOption(secondVal);

            const navChecks = [
              { path: '/student/attendance', pattern: /\/student\/attendance/, label: 'Attendance Log', checkParam: true },
              { path: '/student/results', pattern: /\/student\/results/, label: 'Exam Report Card', checkParam: true },
              { path: '/student/fees', pattern: /\/student\/fees/, label: 'Fee Payment & Receipts', checkParam: true },
              { path: '/student/documents', pattern: /\/student\/documents/, label: 'Document Vault', checkParam: true },
              { path: '/student/notices', pattern: /\/student\/notices/, label: 'Circulars & Notices', checkParam: false },
            ];

            for (const check of navChecks) {
              const linkSelector = check.checkParam
                ? `aside a[href*="${check.path}"][href*="studentId=${secondVal}"]`
                : `aside a[href="${check.path}"]`;
              const link = page.locator(linkSelector).first();
              await link.waitFor({ state: 'visible', timeout: 10000 });
              await link.click();
              await waitForUrlWithDiagnostics(page, check.pattern, `${browserName} Parent -> ${check.label}`, diagnostics);
              if (check.checkParam) {
                assert(
                  page.url().includes(`studentId=${secondVal}`),
                  `${browserName}: Selected child lost on ${check.label} (url=${page.url()})`
                );
              }
              assert(
                (await page.getByText('Access Restricted').count()) === 0,
                `${browserName}: Unexpected Access Restricted screen on ${check.label} for full-access parent`
              );
            }

            await page.goBack();
            await waitForUrlWithDiagnostics(page, /\/student\/documents/, `${browserName} Parent browser Back`, diagnostics);
            assert(
              page.url().includes(`studentId=${secondVal}`),
              `${browserName}: Selected child lost on browser Back (url=${page.url()})`
            );

            const overviewLink = page.locator('aside a[href="/parent"]').first();
            await overviewLink.click();
            await waitForUrlWithDiagnostics(page, /\/parent/, `${browserName} Parent -> Family Overview`, diagnostics);
            const retainedVal = await page.getByLabel('Select Linked Child').inputValue();
            assert(
              retainedVal === secondVal,
              `${browserName}: Selected child reset on Family Overview (expected=${secondVal}, got=${retainedVal})`
            );
          } else {
            console.log(`  [SKIP] ${browserName}: Single-child guardian; multi-child switching skipped`);
          }
        });
      }

      await runRoleStep(`${acc.name} logout`, async () => {
        await page.getByRole('button', { name: /Sign Out/i }).click();
        await waitForUrlWithDiagnostics(page, /\/login/, `${browserName} ${acc.name} sign-out`, diagnostics);
        const cookies = await context.cookies(BASE_URL);
        assert(!cookies.some((c) => c.name === 'sms_session'), `${browserName}: sms_session cookie remained after ${acc.name} logout`);
      });
      console.log(`  [OK] ${browserName} ${acc.name} portal cycle & clean signout verified`);
    }

    assert(apiErrors.length === 0, `${browserName}: Server 5xx encountered during run: ${apiErrors.join(', ')}`);

    // 8. Mobile viewport responsive smoke check (zero horizontal overflow or 431)
    await page.setViewportSize({ width: 390, height: 844 });
    for (const mobilePath of ['/', '/login']) {
      await page.goto(`${BASE_URL}${mobilePath}`, { waitUntil: 'domcontentloaded' });
      assert(!http431Seen, `${browserName}: HTTP 431 on mobile ${mobilePath}`);
      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      assert(overflowPx <= 4, `${browserName}: Horizontal overflow (${overflowPx}px) on mobile ${mobilePath}`);
    }

    await context.close();
  } finally {
    await browser.close();
  }
}

function expectedPathMatches(portalPath, pattern) {
  return typeof portalPath === 'string' && pattern.test(portalPath);
}

async function main() {
  const only = (process.env.E2E_BROWSER || '').toLowerCase();
  const targets = [];
  if (!only || only === 'chromium') {
    targets.push([chromium, 'Chromium']);
  }
  if (!only || only === 'firefox') {
    targets.push([firefox, 'Firefox']);
  }

  const failures = [];
  for (const [browserType, label] of targets) {
    try {
      await runBrowserSuite(browserType, label);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`\n[FAIL] ${label}: ${msg}`);
      failures.push(`${label}: ${msg}`);
    }
  }

  if (failures.length > 0) {
    throw new Error(`Cross-browser acceptance failed in ${failures.length} browser(s):\n - ${failures.join('\n - ')}`);
  }

  console.log('\nALL CROSS-BROWSER PLAYWRIGHT ACCEPTANCE CHECKS PASSED.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
