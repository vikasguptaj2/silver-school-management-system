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

async function assertMobileViewportClean(page, browserName, label, options = {}) {
  const prev = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('main, body').first().waitFor({ state: 'visible', timeout: 10000 });
  const overflowPx = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  assert(
    overflowPx <= 4,
    `${browserName}: Horizontal overflow (${overflowPx}px) at 390px mobile viewport on ${label}`
  );

  if (options.checkPortalDrawerAndModal) {
    const menuBtn = page.getByRole('button', { name: 'Open Navigation Menu' });
    await menuBtn.waitFor({ state: 'visible', timeout: 10000 });
    await menuBtn.click();
    const drawerDialog = page.locator('[role="dialog"]').first();
    await drawerDialog.waitFor({ state: 'visible', timeout: 5000 });
    const drawerBox = await drawerDialog.boundingBox();
    assert(drawerBox && drawerBox.width <= 390, `${browserName}: Mobile drawer exceeded 390px width on ${label}`);
    await page.locator('[role="dialog"] .backdrop-blur-xs, [role="dialog"] > div.fixed').first().click({ force: true, position: { x: 360, y: 120 } });
    await drawerDialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);

    const pwdBtn = page.getByRole('button', { name: 'Change Password' });
    if ((await pwdBtn.count()) > 0 && (await pwdBtn.first().isVisible())) {
      await pwdBtn.first().click();
      const modalHeading = page.getByRole('heading', { name: /Change Account Password|Password Change Required/i });
      await modalHeading.waitFor({ state: 'visible', timeout: 5000 });
      const modalBox = await page.locator('[role="dialog"]').last().boundingBox();
      assert(
        modalBox && modalBox.width <= 390,
        `${browserName}: Dialog overflowed 390px viewport on ${label}`
      );
      const closeBtn = page.getByRole('button', { name: 'Close modal' });
      if ((await closeBtn.count()) > 0) {
        await closeBtn.first().click();
        await modalHeading.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
      }
    }
  }

  if (prev) {
    await page.setViewportSize(prev);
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
        apiErrors.push(`${status} ${new URL(url).pathname}`);
      }
      if (url.includes('/api/v1/')) {
        recentApiStatuses.push(`${res.request().method()} ${new URL(url).pathname} ${status}`);
        if (recentApiStatuses.length > 30) recentApiStatuses.shift();
        if ((status === 401 || status >= 403) && !url.includes('/auth/login')) {
          diagnostics.apiFailures.push(`${res.request().method()} ${new URL(url).pathname} -> ${status}`);
        }
      }
    });

    // 1. Public Homepage + WebsiteIntro regression (explicit readiness checks, no networkidle)
    const homeSettingsRes = page.waitForResponse(
      (res) => res.url().includes('/api/v1/school-settings') && res.request().method() === 'GET',
      { timeout: 15000 }
    );
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await homeSettingsRes;
    assert(!http431Seen, `${browserName}: HTTP 431 encountered on homepage`);
    assert(apiErrors.length === 0, `${browserName}: Server 5xx encountered on homepage: ${apiErrors.join(', ')}`);
    assert(schoolSettingsCalls <= 2, `${browserName}: Excessive /api/v1/school-settings calls (${schoolSettingsCalls})`);
    assert(publicNoticesCalls <= 2, `${browserName}: Excessive /api/v1/notices/public calls (${publicNoticesCalls})`);

    const introSelector = '[aria-label="Samudri Devi Inter College Cinematic Experience"]';
    await page.goto(`${BASE_URL}/admission`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading').first().waitFor({ state: 'visible', timeout: 10000 });
    assert((await page.locator(introSelector).count()) === 0, `${browserName}: WebsiteIntro leaked onto /admission`);

    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tablist', { name: 'Portal login options' }).waitFor({ state: 'visible', timeout: 10000 });
    assert((await page.locator(introSelector).count()) === 0, `${browserName}: WebsiteIntro leaked onto /login`);

    // Keyboard navigation verification on /login
    await page.keyboard.press('Tab');
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName?.toLowerCase() || '');
    assert(['a', 'button', 'input', 'select', 'textarea'].includes(focusedTag), `${browserName}: Keyboard Tab focus did not land on an interactive element (got '${focusedTag}')`);

    // Verify Skip Intro & reduced-motion behavior cleanly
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
    await reducedPage.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await reducedPage.locator('main, header').first().waitFor({ state: 'visible', timeout: 10000 });
    assert(
      (await reducedPage.locator(introSelector).count()) === 0,
      `${browserName}: WebsiteIntro mounted despite prefers-reduced-motion`
    );
    await reducedContext.close();

    // 2. Verify 3 Login Tabs UI immediately clickable (zero pointer interception)
    await page.getByRole('tab', { name: 'Teacher' }).click();
    await page.getByPlaceholder(/EMP-/i).waitFor();
    await page.getByRole('tab', { name: 'Student / Parent' }).click();
    await page.getByRole('button', { name: /Parent \/ Guardian/i }).click();
    await page.getByPlaceholder(/GRD-/i).waitFor();
    await page.getByRole('tab', { name: 'Admin' }).click();
    console.log(`  [OK] ${browserName} 3-option login tabs & keyboard focus verified`);

    if (!ADMIN_PASSWORD) {
      assert(
        process.env.E2E_REQUIRE_FULL_E2E !== 'true',
        `${browserName}: E2E_ADMIN_PASSWORD is required when E2E_REQUIRE_FULL_E2E=true`
      );
      await assertMobileViewportClean(page, browserName, '/login');
      console.log(`  [SKIP] E2E_ADMIN_PASSWORD not provided; skipping live credential login flow on ${browserName}.`);
      await context.close();
      return;
    }

    // 3. Test wrong-role rejection before valid login (Admin email via Teacher tab -> 403 error box, zero cookies)
    await page.getByRole('tab', { name: 'Teacher' }).click();
    await page.getByPlaceholder(/EMP-/i).fill(ADMIN_EMAIL);
    await page.getByLabel('Password').fill(ADMIN_PASSWORD);
    const mismatchResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/auth/login') && res.request().method() === 'POST',
      { timeout: 20000 }
    );
    await page.getByRole('button', { name: /Sign In to Teacher Portal/i }).click();
    const mismatchRes = await mismatchResPromise;
    assert(
      mismatchRes.status() === 403,
      `${browserName}: Wrong-role rejection expected HTTP 403 but got HTTP ${mismatchRes.status()}`
    );
    const mismatchAlert = page.locator('.bg-rose-50').first();
    await mismatchAlert.waitFor({ timeout: 10000 });
    const mismatchCookies = await context.cookies(BASE_URL);
    assert(
      !mismatchCookies.some((c) => c.name === 'sms_session'),
      `${browserName}: sms_session leaked on wrong-role login rejection`
    );

    // 4. Sign in as Admin + verify Dashboard HTTP 200 (ERP-001) + rendered metrics + Reports + Fees + 390px mobile
    await page.getByRole('tab', { name: 'Admin' }).click();
    await page.getByPlaceholder('admin@gmail.com').fill(ADMIN_EMAIL);
    await page.getByLabel('Password').fill(ADMIN_PASSWORD);
    const adminLoginResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/auth/login') && res.request().method() === 'POST',
      { timeout: 20000 }
    );
    const dashApiPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/admin/dashboard') && res.request().method() === 'GET',
      { timeout: 20000 }
    ).catch(() => null);
    await page.getByRole('button', { name: /Sign In to Admin Portal/i }).click();
    const adminLoginRes = await adminLoginResPromise;
    assert(adminLoginRes.status() === 200, `${browserName}: Admin login failed (${adminLoginRes.status()})`);
    await waitForUrlWithDiagnostics(page, /\/admin/, `${browserName} Admin login -> dashboard`, diagnostics);
    const dashApi = await dashApiPromise;
    if (dashApi) {
      assert(dashApi.status() === 200, `${browserName}: /api/v1/admin/dashboard returned ${dashApi.status()}`);
    }
    const dashBodyText = await page.locator('main').innerText().catch(() => '');
    assert(!/Receipt null/i.test(dashBodyText), `${browserName}: Rendered dashboard showed 'Receipt null'`);

    // Cookie footprint check
    const postLoginCookies = await context.cookies(BASE_URL);
    const cookieHeaderBytes = postLoginCookies.reduce(
      (sum, c) => sum + Buffer.byteLength(`${c.name}=${c.value}; `, 'utf8'),
      0
    );
    assert(!postLoginCookies.some((c) => c.name.startsWith('sb-')), `${browserName}: Leaked Supabase sb-* cookies`);
    assert(cookieHeaderBytes <= 1024, `${browserName}: Cookie header too large (${cookieHeaderBytes} bytes)`);

    // Simplified 9 primary Admin nav links
    const adminNavLinks = page.locator('aside nav[aria-label="admin sidebar navigation"] a');
    await adminNavLinks.first().waitFor({ timeout: 10000 });
    const navLabels = (await adminNavLinks.allInnerTexts()).map((t) => t.trim());
    assert(navLabels.length <= 9, `${browserName}: Expected <= 9 admin nav links, got ${navLabels.length}`);

    // Admin mobile drawer, modal, and layout check on /admin
    await assertMobileViewportClean(page, browserName, '/admin', { checkPortalDrawerAndModal: true });

    // Simplified 5-tab Fees workspace + mobile check + receipt check if available
    await page.goto(`${BASE_URL}/admin/fees`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Collect Fees/i }).first().waitFor({ state: 'visible', timeout: 15000 });
    await assertMobileViewportClean(page, browserName, '/admin/fees');
    assert(
      (await page.getByText('Account Activation Required').count()) === 0,
      `${browserName}: ${ADMIN_EMAIL} still requires password activation`
    );

    // Admin Reports page check (ERP-024)
    const reportFetchPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/reports/') && res.request().method() === 'GET',
      { timeout: 15000 }
    ).catch(() => null);
    await page.goto(`${BASE_URL}/admin/reports`, { waitUntil: 'domcontentloaded' });
    const repRes = await reportFetchPromise;
    if (repRes) {
      assert(repRes.status() === 200, `${browserName}: Admin reports preview returned HTTP ${repRes.status()}`);
    }
    await page.getByRole('button', { name: /Export Complete CSV/i }).waitFor({ state: 'visible', timeout: 10000 });

    // Multi-tab logout verification
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    assert(page.url().includes('/admin'), `${browserName}: Session lost across reload`);

    const tab2 = await context.newPage();
    await tab2.goto(`${BASE_URL}/admin`, { waitUntil: 'domcontentloaded' });
    await tab2.getByRole('button', { name: /Sign Out/i }).waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /Sign Out/i }).click();
    await waitForUrlWithDiagnostics(page, /\/login/, `${browserName} Admin sign-out`, diagnostics);
    await waitForUrlWithDiagnostics(tab2, /\/login/, `${browserName} Admin tab2 sync logout`, diagnostics);
    await tab2.close();
    console.log(`  [OK] ${browserName} Admin dashboard, fees, reports, mobile & multi-tab logout verified`);

    // 5. Teacher / Student / Parent portal cycles with rendered data + 390px mobile checks
    const portalAccounts = [
      { tab: 'Teacher', subButton: null, placeholder: /EMP-/i, id: TEACHER_ID, pwd: TEACHER_PASSWORD, expectedUrl: /\/teacher/, name: 'Teacher', mobilePath: '/teacher' },
      { tab: 'Student / Parent', subButton: /^Student$/i, placeholder: /ADM-/i, id: STUDENT_ADM_NO, pwd: STUDENT_PASSWORD, expectedUrl: /\/student/, name: 'Student', mobilePath: '/student/fees' },
      { tab: 'Student / Parent', subButton: /Parent \/ Guardian/i, placeholder: /GRD-/i, id: GUARDIAN_ID, pwd: GUARDIAN_PASSWORD, expectedUrl: /\/parent/, name: 'Parent', mobilePath: '/parent' },
    ];

    for (const acc of portalAccounts) {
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
        assert(
          portalRes.status() === 200,
          `${browserName}: ${acc.name} (${acc.id}) login returned HTTP ${portalRes.status()} (${portalJson?.error?.message || 'error'})`
        );
        return portalJson;
      });

      assert(expectedPathMatches(returnedJson?.data?.portalPath, acc.expectedUrl), `${browserName}: Unexpected portalPath for ${acc.name}`);
      assert(!returnedJson?.data?.user?.mustChangePassword, `${browserName}: ${acc.name} requires password change`);

      await waitForUrlWithDiagnostics(page, acc.expectedUrl, `${browserName} ${acc.name} dashboard`, diagnostics);
      await page.getByRole('button', { name: /Sign Out/i }).waitFor({ timeout: 20000 });
      await assertMobileViewportClean(page, browserName, acc.mobilePath, { checkPortalDrawerAndModal: true });

      if (acc.name === 'Student') {
        await page.goto(`${BASE_URL}/student/fees`, { waitUntil: 'domcontentloaded' });
        const receiptBtn = page.getByRole('button', { name: /Receipt|Print|Download/i }).first();
        if ((await receiptBtn.count()) > 0 && (await receiptBtn.isVisible().catch(() => false))) {
          await receiptBtn.click();
          const rcptDialog = page.locator('[role="dialog"]').last();
          await rcptDialog.waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined);
          await assertMobileViewportClean(page, browserName, '/student/fees receipt dialog');
          const closeBtn = page.getByRole('button', { name: 'Close modal' });
          if ((await closeBtn.count()) > 0) {
            await closeBtn.first().click();
          }
        }
        await page.goto(`${BASE_URL}/student`, { waitUntil: 'domcontentloaded' });
      }

      if (acc.name === 'Parent') {
        await runRoleStep('Parent linked children & multi-page child switching', async () => {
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
          assert(!requireMulti || opts.length >= 2, `${browserName}: Expected >= 2 linked children for multi-child Parent test`);

          if (opts.length > 1) {
            const secondVal = await opts[1].getAttribute('value');
            const secondLabel = (await opts[1].innerText()).trim();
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
                assert(page.url().includes(`studentId=${secondVal}`), `${browserName}: Selected child lost on ${check.label}`);
              }
              assert((await page.getByText('Access Restricted').count()) === 0, `${browserName}: Access Restricted on ${check.label}`);
            }

            await page.goBack({ waitUntil: 'domcontentloaded' });
            await waitForUrlWithDiagnostics(page, /\/student\/documents/, `${browserName} Parent browser Back`, diagnostics);
            assert(page.url().includes(`studentId=${secondVal}`), `${browserName}: Selected child lost on browser Back`);

            await page.locator('aside a[href="/parent"]').first().click();
            await waitForUrlWithDiagnostics(page, /\/parent/, `${browserName} Parent -> Family Overview`, diagnostics);
            const retainedVal = await page.getByLabel('Select Linked Child').inputValue();
            assert(retainedVal === secondVal, `${browserName}: Selected child reset after Back (${retainedVal} != ${secondVal})`);
            assert(Boolean(secondLabel), 'Second child label verified');
          }
        });
      }

      await runRoleStep(`${acc.name} logout`, async () => {
        await page.getByRole('button', { name: /Sign Out/i }).click();
        await waitForUrlWithDiagnostics(page, /\/login/, `${browserName} ${acc.name} sign-out`, diagnostics);
        const cookies = await context.cookies(BASE_URL);
        assert(!cookies.some((c) => c.name === 'sms_session'), `${browserName}: sms_session leaked after ${acc.name} logout`);
      });
    }

    // 6. Public 390px mobile responsive check + final 5xx verification
    await page.setViewportSize({ width: 390, height: 844 });
    for (const mobilePath of ['/', '/login', '/admission']) {
      await page.goto(`${BASE_URL}${mobilePath}`, { waitUntil: 'domcontentloaded' });
      await page.locator('main, form, body').first().waitFor({ state: 'visible', timeout: 10000 });
      assert(!http431Seen, `${browserName}: HTTP 431 on mobile ${mobilePath}`);
      const overflowPx = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflowPx <= 4, `${browserName}: Horizontal overflow (${overflowPx}px) on mobile ${mobilePath}`);
    }

    assert(apiErrors.length === 0, `${browserName}: Server 5xx encountered during run: ${apiErrors.join(', ')}`);
    await context.close();
  } finally {
    await browser.close();
  }
}

function expectedPathMatches(portalPath, pattern) {
  return typeof portalPath === 'string' && pattern.test(portalPath);
}

async function main() {
  const only = (process.env.E2E_BROWSER || '').trim().toLowerCase();
  if (only && only !== 'chromium' && only !== 'firefox') {
    throw new Error(`Invalid E2E_BROWSER='${only}'. Supported values: chromium, firefox (or omit for both).`);
  }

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
