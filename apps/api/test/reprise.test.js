// listRuns et resumeRun : retrouver ses parties en pause depuis un autre appareil et les reprendre.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';

const PLAYERS = { 'jeton-pc': 'p_42', 'jeton-tel': 'p_42', 'jeton-autre': 'p_7' };
const hub = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const player = PLAYERS[(req.headers.authorization ?? '').replace('Bearer ', '')];
  if (!player) { res.statusCode = 401; return res.end(JSON.stringify({ error: { code: 'INVALID_TOKEN', message: 'jeton invalide' } })); }
  if (req.url === '/api/v1/me') return res.end(JSON.stringify({ playerId: player, pseudo: 'Neo', level: 7 }));
  res.statusCode = 201;
  res.end(JSON.stringify({ accepted: true, xpGained: 0 }));
});

const dir = mkdtempSync(join(tmpdir(), 'status-kart-reprise-'));
const dbPath = join(dir, 'runs.sqlite');
let back, base;
const call = (method, path, token = 'jeton-pc', body) => fetch(`${base}${path}`, {
  method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
});
const pausedRun = async (answers = 2) => {
  const run = await (await call('POST', '/api/runs', 'jeton-pc', { level: 1 })).json();
  for (const q of run.questions.slice(0, answers)) await call('POST', `/api/runs/${run.runId}/answers`, 'jeton-pc', { questionId: q.id, lane: 0 });
  await call('POST', `/api/runs/${run.runId}/pause`);
  return run;
};

before(async () => {
  await new Promise((r) => hub.listen(0, r));
  process.env.HUB_URL = `http://127.0.0.1:${hub.address().port}`;
  process.env.DATABASE_PATH = dbPath;
  const { default: app } = await import('../src/app.js');
  back = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${back.address().port}`;
});
after(() => {
  back.close(); hub.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows : la base reste ouverte jusqu'à la fin du processus */ }
});

test('listRuns montre les parties en pause du joueur, depuis un autre appareil', async () => {
  const run = await pausedRun();
  const list = await (await call('GET', '/api/runs?status=paused', 'jeton-tel')).json();
  const mine = list.find((r) => r.runId === run.runId);
  assert.equal(mine.status, 'paused');
  assert.equal(mine.answeredCount, 2);
  const others = await (await call('GET', '/api/runs?status=paused', 'jeton-autre')).json();
  assert.equal(others.some((r) => r.runId === run.runId), false);
});

test('listRuns refuse un statut inconnu (422)', async () => {
  assert.equal((await call('GET', '/api/runs?status=pause')).status, 422);
});

test('resumeRun renvoie les questions, les réponses corrigées et le temps joué', async () => {
  const run = await pausedRun(2);
  const res = await call('POST', `/api/runs/${run.runId}/resume`, 'jeton-tel');
  assert.equal(res.status, 200);
  const resumed = await res.json();
  assert.equal(resumed.status, 'in_progress');
  assert.equal(resumed.questions.length, 6);
  assert.equal(resumed.answers.length, 2);
  assert.equal(typeof resumed.answers[0].verdict.correct, 'boolean');
  assert.ok(resumed.elapsedMs >= 0);
  const list = await (await call('GET', '/api/runs?status=paused')).json();
  assert.equal(list.some((r) => r.runId === run.runId), false);
});

test('une partie en cours ou terminée ne se reprend pas (409 RUN_NOT_RESUMABLE)', async () => {
  const run = await (await call('POST', '/api/runs', 'jeton-pc', { level: 1 })).json();
  const res = await call('POST', `/api/runs/${run.runId}/resume`);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'RUN_NOT_RESUMABLE');
});

test('une sauvegarde de plus de 24 h répond 410 RUN_EXPIRED et disparaît de la liste', async () => {
  const run = await pausedRun(1);
  const db = new Database(dbPath);
  db.prepare('UPDATE runs SET paused_at = ? WHERE run_id = ?').run(Date.now() - 25 * 60 * 60 * 1000, run.runId);
  db.close();
  const res = await call('POST', `/api/runs/${run.runId}/resume`);
  assert.equal(res.status, 410);
  assert.equal((await res.json()).error.code, 'RUN_EXPIRED');
  const list = await (await call('GET', '/api/runs?status=paused')).json();
  assert.equal(list.some((r) => r.runId === run.runId), false);
});
