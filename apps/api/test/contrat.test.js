// Écarts trouvés par Schemathesis : JSON invalide (422), Bearer strict (401) et 405 + Allow.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const hub = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.headers.authorization !== 'Bearer bon-jeton') {
    res.statusCode = 401;
    return res.end(JSON.stringify({ error: { code: 'INVALID_TOKEN', message: 'jeton invalide' } }));
  }
  if (req.url === '/api/v1/me') return res.end(JSON.stringify({ playerId: 'p_42', pseudo: 'Neo', level: 7 }));
  res.statusCode = 201;
  res.end(JSON.stringify({ accepted: true, xpGained: 120 }));
});

const dir = mkdtempSync(join(tmpdir(), 'status-kart-contrat-'));
let back, base;

before(async () => {
  await new Promise((r) => hub.listen(0, r));
  process.env.HUB_URL = `http://127.0.0.1:${hub.address().port}`;
  process.env.DATABASE_PATH = join(dir, 'runs.sqlite');
  const { default: app } = await import('../src/app.js');
  back = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${back.address().port}`;
});
after(() => {
  back.close(); hub.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows */ }
});

test('un corps JSON invalide répond 422 VALIDATION_ERROR en JSON', async () => {
  for (const raw of ['{invalide', '"AAA"']) {
    const res = await fetch(`${base}/api/runs`, {
      method: 'POST',
      headers: { Authorization: 'Bearer bon-jeton', 'Content-Type': 'application/json' },
      body: raw,
    });
    assert.equal(res.status, 422);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    assert.equal((await res.json()).error.code, 'VALIDATION_ERROR');
  }
});

test('un en-tête Authorization sans préfixe Bearer répond 401 INVALID_TOKEN', async () => {
  for (const header of ['Basic dGVzdDp0ZXN0', 'bon-jeton', 'Bearer ']) {
    const res = await fetch(`${base}/api/session`, { headers: { Authorization: header } });
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, 'INVALID_TOKEN');
  }
});

test('une méthode HTTP non prévue répond 405 avec en-tête Allow', async () => {
  const cases = [
    ['DELETE', '/api/session', 'GET'],
    ['DELETE', '/api/runs', 'GET, POST'],
    ['GET', '/api/runs/r_123456/pause', 'POST'],
    ['GET', '/api/runs/r_123456/resume', 'POST'],
    ['GET', '/api/runs/r_123456/answers', 'POST'],
    ['GET', '/api/runs/r_123456/finish', 'POST'],
  ];
  for (const [method, path, allow] of cases) {
    const res = await fetch(`${base}${path}`, { method, headers: { Authorization: 'Bearer bon-jeton' } });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), allow);
  }
});
