import readline from 'node:readline';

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

async function promptSecret(label) {
  if (!process.stdin.isTTY) {
    throw new Error(`Missing --password or ADMIN_PASSWORD in non-interactive shell (${label}).`);
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.stdoutMuted = true;
    rl._writeToOutput = function _writeToOutput(str) {
      if (rl.stdoutMuted) {
        if (str.includes('\n') || str.includes('\r')) rl.output.write('\n');
      } else {
        rl.output.write(str);
      }
    };
    rl.stdoutMuted = false;
    rl.question(label, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
    rl.stdoutMuted = true;
  });
}

function getSetCookies(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function applySetCookies(jar, setCookieHeaders) {
  for (const raw of setCookieHeaders) {
    const parts = raw.split(';').map((p) => p.trim());
    const [nameVal, ...attrs] = parts;
    const eq = nameVal.indexOf('=');
    if (eq <= 0) continue;
    const name = nameVal.slice(0, eq).trim();
    const value = nameVal.slice(eq + 1);
    const isDelete =
      value === '' ||
      attrs.some((a) => /^max-age=0$/i.test(a)) ||
      attrs.some((a) => /^expires=Thu, 01 Jan 1970/i.test(a));
    if (isDelete) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
}

function buildCookieHeader(jar) {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function requestWithJar(baseUrl, path, jar, options = {}) {
  const cookieHeader = buildCookieHeader(jar);
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(options.headers || {}),
    },
  });
  const setCookies = getSetCookies(res.headers);
  applySetCookies(jar, setCookies);
  const body = await res.json().catch(() => null);
  return { res, setCookies, body };
}

async function main() {
  const args = parseArgs();
  const baseUrl = (args['base-url'] || process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const email = (args.email || process.env.ADMIN_EMAIL || 'admin@gmail.com').trim();
  const password = args.password || process.env.ADMIN_PASSWORD || (await promptSecret(`Password for ${email}: `));
  const cycles = Math.max(1, Number(args.cycles || 3));

  if (!password) {
    throw new Error('Password is required to verify authenticated cookie lifecycle.');
  }

  const jar = new Map();

  // 1. Public health, school-settings & notices checks
  for (const endpoint of ['/api/v1/health', '/api/v1/school-settings', '/api/v1/notices/public']) {
    const { res } = await requestWithJar(baseUrl, endpoint, jar);
    if (res.status !== 200) {
      throw new Error(`Expected HTTP 200 from ${endpoint}, got ${res.status}`);
    }
  }
  console.log('[OK] Public endpoints returned HTTP 200.');

  // 2. Verify stale Supabase cookies alone NEVER authenticate and get scrubbed
  jar.set('sb-wagvcxzrdxquekkqnnog-auth-token.0', 'stale_chunk_0_payload');
  jar.set('sb-wagvcxzrdxquekkqnnog-auth-token.1', 'stale_chunk_1_payload');
  const staleMe = await requestWithJar(baseUrl, '/api/v1/auth/me', jar);
  if (staleMe.res.status !== 401) {
    throw new Error(`Expected 401 when only stale sb-* cookies are sent, got ${staleMe.res.status}`);
  }
  if (jar.has('sb-wagvcxzrdxquekkqnnog-auth-token.0') || jar.has('sb-wagvcxzrdxquekkqnnog-auth-token.1')) {
    throw new Error('Expected stale sb-*-auth-token* cookies to be cleared by /api/v1/auth/me.');
  }
  console.log('[OK] Stale sb-* cookies rejected with 401 and scrubbed automatically.');

  // 3. Verify role mismatch issues ZERO cookies
  const mismatch = await requestWithJar(baseUrl, '/api/v1/auth/login', jar, {
    method: 'POST',
    body: JSON.stringify({ identifier: email, password, loginContext: 'teacher' }),
  });
  if (mismatch.res.status !== 403 || jar.size !== 0) {
    throw new Error(`Expected 403 and 0 cookies on admin->teacher loginContext mismatch; got status=${mismatch.res.status}, cookies=${jar.size}`);
  }
  console.log('[OK] Role-mismatch login rejected (403) with 0 cookies set.');

  // 4. Repeat login -> me -> dashboard -> logout cycles to prove zero cookie growth / HTTP 431
  let lastActiveSessionCookieValue = '';
  for (let i = 1; i <= cycles; i++) {
    jar.set('sb-wagvcxzrdxquekkqnnog-auth-token.0', 'stale_prelogin_chunk');
    const loginRes = await requestWithJar(baseUrl, '/api/v1/auth/login', jar, {
      method: 'POST',
      body: JSON.stringify({ identifier: email, password, loginContext: 'admin' }),
    });
    if (loginRes.res.status !== 200) {
      throw new Error(`Cycle ${i} login failed with status ${loginRes.res.status}: ${loginRes.body?.error?.message || ''}`);
    }

    const cookieNames = Array.from(jar.keys());
    const headerBytes = Buffer.byteLength(buildCookieHeader(jar), 'utf8');
    console.log(
      `[OK] Cycle ${i} login succeeded -> cookies=[${cookieNames.join(', ')}], Cookie header bytes=${headerBytes}`
    );

    if (cookieNames.some((n) => n.startsWith('sb-'))) {
      throw new Error(`Cycle ${i}: sb-* cookie leaked into browser jar: ${cookieNames.join(', ')}`);
    }
    if (headerBytes > 512) {
      throw new Error(`Cycle ${i}: Cookie header exceeded 512 bytes (${headerBytes} bytes)`);
    }
    lastActiveSessionCookieValue = jar.get('sms_session') || '';

    const meRes = await requestWithJar(baseUrl, '/api/v1/auth/me', jar);
    if (meRes.res.status !== 200) {
      throw new Error(`Cycle ${i} /api/v1/auth/me failed with status ${meRes.res.status}`);
    }

    const mustChangePassword = Boolean(meRes.body?.data?.user?.mustChangePassword);
    const dashRes = await requestWithJar(baseUrl, '/api/v1/admin/dashboard', jar);
    if (mustChangePassword) {
      if (dashRes.res.status !== 403) {
        throw new Error(
          `Cycle ${i} expected 403 on /api/v1/admin/dashboard while mustChangePassword=true, got ${dashRes.res.status}`
        );
      }
      console.log(`[OK] Cycle ${i} mustChangePassword=true read-lock verified (dashboard blocked with 403).`);
    } else if (dashRes.res.status !== 200) {
      throw new Error(
        `Cycle ${i} /api/v1/admin/dashboard failed with status ${dashRes.res.status}: ${dashRes.body?.error?.message || ''}`
      );
    }

    const logoutRes = await requestWithJar(baseUrl, '/api/v1/auth/logout', jar, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (logoutRes.res.status !== 200 || jar.size !== 0) {
      throw new Error(`Cycle ${i} logout failed cleanly: status=${logoutRes.res.status}, remainingCookies=${jar.size}`);
    }
  }

  // 5. Verify revoked sms_session replay is rejected cleanly
  if (lastActiveSessionCookieValue) {
    const replayJar = new Map([['sms_session', lastActiveSessionCookieValue]]);
    const replayMe = await requestWithJar(baseUrl, '/api/v1/auth/me', replayJar);
    if (replayMe.res.status !== 401) {
      throw new Error(`Expected 401 on logged-out sms_session replay, got ${replayMe.res.status}`);
    }
    console.log('[OK] Logged-out sms_session replay strictly rejected with HTTP 401.');
  }

  console.log(`ALL AUTH COOKIE & SESSION CHECKS PASSED (${cycles} cycle(s), max Cookie header <= 512 bytes).`);
}

main().catch((err) => {
  console.error('Auth cookie verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
