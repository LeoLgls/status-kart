// Durcissement du back : validation zod liste blanche, propriétaire, limites, cookie HttpOnly et erreurs sans pile.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PLAYERS = { 'jeton-p1': 'p_42', 'jeton-p2': 'p_99' };
const hub = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const playerId = PLAYERS[token];
  if (!playerId) {
    res.statusCode = 401;
    return res.end(JSON.stringify({ error: { code: 'INVALID_TOKEN', message: 'jeton invalide' } }));
  }
  if (req.url === '/api/v1/me') return res.end(JSON.stringify({ playerId, pseudo: 'Neo', level: 7 }));
  res.statusCode = 201;
  res.end(JSON.stringify({ accepted: true, xpGained: 120 }));
});

const dir = mkdtempSync(join(tmpdir(), 'status-kart-val-'));
const dist = mkdtempSync(join(tmpdir(), 'status-kart-dist-'));
let back, base;
const call = (method, path, body, token = 'jeton-p1') => fetch(`${base}${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
});

before(async () => {
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Status Kart</title>');
  await new Promise((r) => hub.listen(0, r));
  process.env.HUB_URL = `http://127.0.0.1:${hub.address().port}`;
  process.env.DATABASE_PATH = join(dir, 'runs.sqlite');
  process.env.WEB_DIST = dist;
  const { default: app } = await import('../src/app.js');
  back = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${back.address().port}`;
});
after(() => {
  back.close(); hub.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows */ }
  try { rmSync(dist, { recursive: true, force: true }); } catch { /* Windows */ }
});

test('validation en liste blanche (zod) refuse les champs inconnus sur chaque route', async () => {
  const badStart = await call('POST', '/api/runs', { level: 1, score: 1000 });
  assert.equal(badStart.status, 422);
  assert.equal((await badStart.json()).error.code, 'VALIDATION_ERROR');

  const run = await (await call('POST', '/api/runs', { level: 1 })).json();
  const badAns = await call('POST', `/api/runs/${run.runId}/answers`, { questionId: 'q_1', lane: 0, correct: true });
  assert.equal(badAns.status, 422);

  const badQuery = await call('GET', '/api/runs?status=paused&admin=1');
  assert.equal(badQuery.status, 422);
});

test('le propriétaire est vérifié sur answers, pause, resume et finish (404 pour un autre joueur)', async () => {
  const run = await (await call('POST', '/api/runs', { level: 1 }, 'jeton-p1')).json();
  for (const [path, body] of [
    [`/api/runs/${run.runId}/answers`, { questionId: 'q_1', lane: 0 }],
    [`/api/runs/${run.runId}/pause`, undefined],
    [`/api/runs/${run.runId}/resume`, undefined],
    [`/api/runs/${run.runId}/finish`, undefined],
  ]) {
    const res = await call('POST', path, body, 'jeton-p2');
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'RUN_NOT_FOUND');
  }
});

test('limite de taille JSON (16 ko) et absence de X-Powered-By / trace de pile', async () => {
  const big = JSON.stringify({ level: 1, pad: 'x'.repeat(20_000) });
  const res = await call('POST', '/api/runs', big);
  assert.equal(res.status, 413);
  assert.equal(res.headers.get('x-powered-by'), null);
  const text = await res.text();
  assert.doesNotMatch(text, /<pre>|at\s+\w+\s+\(/);
  assert.equal(JSON.parse(text).error.code, 'PAYLOAD_TOO_LARGE');
});

test('GET /?fsq_token=... pose un cookie HttpOnly, nettoie l’URL et authentifie /api/session', async () => {
  const landing = await fetch(`${base}/?fsq_token=jeton-p1`, { redirect: 'manual' });
  assert.equal(landing.status, 302);
  assert.equal(landing.headers.get('location'), '/');
  const setCookie = landing.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /fsq_token=jeton-p1/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);

  const cookiePair = setCookie.split(';')[0];
  const session = await fetch(`${base}/api/session`, { headers: { Cookie: cookiePair } });
  assert.equal(session.status, 200);
  assert.equal((await session.json()).playerId, 'p_42');
});

test('GET /api/runs est plafonné à 50 parties', async () => {
  for (let i = 0; i < 55; i++) {
    const res = await call('POST', '/api/runs', { level: 1 }, 'jeton-p2');
    assert.equal(res.status, 201);
  }
  const list = await (await call('GET', '/api/runs', undefined, 'jeton-p2')).json();
  assert.equal(list.length, 50);
});
