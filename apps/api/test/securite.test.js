import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allowedOrigins, applySecurity } from '../src/securite.js';

const hub = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ playerId: 'p_42', pseudo: 'Neo', level: 7 }));
});

const dir = mkdtempSync(join(tmpdir(), 'status-kart-sec-'));
let back;
let base;

before(async () => {
  await new Promise((resolve) => hub.listen(0, resolve));
  process.env.HUB_URL = `http://127.0.0.1:${hub.address().port}`;
  process.env.DATABASE_PATH = join(dir, 'runs.sqlite');
  process.env.ALLOWED_ORIGINS = 'http://localhost:4000,https://status-kart.example';
  process.env.RATE_LIMIT_MAX = '3';
  const { default: app } = await import('../src/app.js');
  back = await new Promise((resolve) => {
    const server = app.listen(0, () => resolve(server));
  });
  base = `http://127.0.0.1:${back.address().port}`;
});

after(async () => {
  await Promise.all([
    new Promise((resolve, reject) => back.close((error) => error ? reject(error) : resolve())),
    new Promise((resolve, reject) => hub.close((error) => error ? reject(error) : resolve())),
  ]);
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    // SQLite keeps the test database open until the test worker exits on Windows.
    if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code)) throw error;
  }
});

test('la liste CORS par défaut ajoute PUBLIC_URL et une configuration invalide échoue', () => {
  const previousOrigins = process.env.ALLOWED_ORIGINS;
  const previousPublicUrl = process.env.PUBLIC_URL;
  const previousRateLimit = process.env.RATE_LIMIT_MAX;
  try {
    delete process.env.ALLOWED_ORIGINS;
    process.env.PUBLIC_URL = 'https://status-kart.example/game';
    assert.deepEqual(allowedOrigins(), [
      'http://localhost:4000',
      'http://localhost:5173',
      'https://status-kart.example',
    ]);

    process.env.ALLOWED_ORIGINS = 'https://allowed.example';
    assert.deepEqual(allowedOrigins(), ['https://allowed.example']);
    process.env.ALLOWED_ORIGINS = 'https://allowed.example/path';
    assert.throws(() => allowedOrigins(), /ALLOWED_ORIGINS/);

    process.env.ALLOWED_ORIGINS = 'https://allowed.example';
    process.env.RATE_LIMIT_MAX = '0';
    assert.throws(() => applySecurity({ use() {} }), /RATE_LIMIT_MAX/);
  } finally {
    if (previousOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = previousOrigins;
    if (previousPublicUrl === undefined) delete process.env.PUBLIC_URL;
    else process.env.PUBLIC_URL = previousPublicUrl;
    if (previousRateLimit === undefined) delete process.env.RATE_LIMIT_MAX;
    else process.env.RATE_LIMIT_MAX = previousRateLimit;
  }
});

test('Helmet configure CSP, Referrer-Policy et les en-têtes de sécurité', async () => {
  const response = await fetch(`${base}/fsq-manifest.json`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-powered-by'), null);
  const csp = response.headers.get('content-security-policy') ?? '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
});

test('CORS autorise uniquement les origines configurées et leurs pré-requêtes', async () => {
  const allowed = await fetch(`${base}/fsq-manifest.json`, {
    headers: { Origin: 'https://status-kart.example' },
  });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://status-kart.example');

  const preflight = await fetch(`${base}/api/session`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://status-kart.example',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET,POST');

  const blocked = await fetch(`${base}/fsq-manifest.json`, {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(blocked.headers.get('access-control-allow-origin'), null);
});

test('la limite de débit renvoie une erreur JSON 429 après le quota', async () => {
  for (let index = 0; index < 3; index++) {
    const response = await fetch(`${base}/api/session`, {
      headers: { Authorization: 'Bearer jeton' },
    });
    assert.equal(response.status, 200);
  }

  const limited = await fetch(`${base}/api/session`, {
    headers: { Authorization: 'Bearer jeton' },
  });
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error.code, 'RATE_LIMITED');
});
