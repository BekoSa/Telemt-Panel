'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough-for-tests-1234567890';
process.env.PANEL_PASSWORD_HASH = '';
process.env.PANEL_PASSWORD = 'test-password';
process.env.TELEMT_API_URL = 'http://127.0.0.1:1';
delete process.env.GEOIP_API_URL;
delete process.env.GEOIP_API_KEY;
delete process.env.GEOIP_DISABLED;

const { createApp } = require('../app');

let server;
let baseUrl;

before(async () => {
  const app = createApp();
  await new Promise((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test('GET /healthz is public process liveness', async () => {
  const response = await fetch(`${baseUrl}/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: 'telemt-panel' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('GET /auth/me remains protected by session state', async () => {
  const response = await fetch(`${baseUrl}/auth/me`);
  assert.equal(response.status, 401);
});

test('CSP only permits local scripts and browser connections', async () => {
  const response = await fetch(`${baseUrl}/auth/me`);
  const csp = response.headers.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /connect-src 'self';/);
  assert.doesNotMatch(csp, /cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|ip-api\.com/);
});

test('GeoIP enrichment is enabled securely by default while private IPs stay local', async () => {
  const login = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test-password' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  const loginBody = await login.json();
  assert.ok(cookie);
  assert.ok(loginBody.csrfToken);

  const configResponse = await fetch(`${baseUrl}/panel/config`, { headers: { Cookie: cookie } });
  assert.equal(configResponse.status, 200);
  const configBody = await configResponse.json();
  assert.equal(configBody.data.geoIpEnabled, true);
  assert.equal(configBody.data.geoIpProvider, 'ip-api.io');

  const response = await fetch(`${baseUrl}/panel/geo`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      'X-CSRF-Token': loginBody.csrfToken,
    },
    body: JSON.stringify({ ips: ['127.0.0.1'] }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, data: [], meta: { sent: 1, resolved: 0 } });
});

test('logout invalidates the original cookie and requires the session CSRF token', async()=>{
  const login=await fetch(baseUrl+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:'admin',password:'test-password'})});
  const headers={Cookie:login.headers.get('set-cookie').split(';')[0]};
  const logout=()=>fetch(baseUrl+'/auth/logout',{method:'POST',headers});
  assert.equal((await logout()).status,403);
  headers['X-CSRF-Token']=(await login.json()).csrfToken;
  assert.equal((await logout()).status,200);
  assert.equal((await fetch(baseUrl+'/auth/me',{headers})).status,401);
});

test('JSON parser errors omit submitted values',async()=>{
  const response=await fetch(baseUrl+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"password":demo_marker}'});
  assert.equal(response.status,400);
  assert.deepEqual(await response.json(),{ok:false,error:{code:'invalid_body',message:'Invalid request body'}});
});
