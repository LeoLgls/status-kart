// pauseRun : une partie appartient au joueur, se met en pause et sa sauvegarde expire 24 h après.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';

// Faux hub : deux jetons pour le même joueur (deux appareils), un jeton pour un autre joueur.
const PLAYERS = { 'jeton-pc': 'p_42', 'jeton-tel': 'p_42', 'jeton-autre': 'p_7' };
const hub = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const player = PLAYERS[(req.headers.authorization ?? '').replace('Bearer ', '')];
  if (!player) { res.statusCode = 401; return res.end(JSON.stringify({ error: { code: 'INVALID_TOKEN', message: 'jeton invalide' } })); }
  if (req.url === '/api/v1/me') return res.end(JSON.stringify({ playerId: player, pseudo: 'Neo', level: 7 }));
  res.statusCode = 201;
  res.end(JSON.stringify({ accepted: true, xpGained: 0 }));
});

const dir = mkdtempSync(join(tmpdir(), 'status-kart-pause-'));
let back, base;
const call = (method, path, token = 'jeton-pc', body) => fetch(`${base}${path}`, {
  method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
});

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
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows : la base reste ouverte jusqu'à la fin du processus */ }
});

test('startRun renvoie le statut in_progress', async () => {
  const run = await (await call('POST', '/api/runs', 'jeton-pc', { level: 1 })).json();
  assert.equal(run.status, 'in_progress');
});

test('pauseRun met la partie en pause avec une expiration à 24 h', async () => {
  const run = await (await call('POST', '/api/runs', 'jeton-pc', { level: 1 })).json();
  await call('POST', `/api/runs/${run.runId}/answers`, 'jeton-pc', { questionId: 'q_1', lane: 0 });
  const res = await call('POST', `/api/runs/${run.runId}/pause`);
  assert.equal(res.status, 200);
  const summary = await res.json();
  assert.equal(summary.status, 'paused');
  assert.equal(summary.answeredCount, 1);
  assert.equal(summary.total, 6);
  assert.equal(Date.parse(summary.expiresAt) - Date.parse(summary.pausedAt), 24 * 60 * 60 * 1000);
});

test('une partie déjà en pause répond 409 RUN_NOT_PAUSABLE', async () => {
  const run = await (await call('POST', '/api/runs', 'jeton-pc', { level: 1 })).json();
  await call('POST', `/api/runs/${run.runId}/pause`);
  const again = await call('POST', `/api/runs/${run.runId}/pause`);
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error.code, 'RUN_NOT_PAUSABLE');
});

test('une partie terminée répond 409 RUN_NOT_PAUSABLE', async () => {
  const run = await (await call('POST', '/api/runs', 'jeton-pc', { level: 1 })).json();
  for (const question of run.questions) {
    await call('POST', `/api/runs/${run.runId}/answers`, 'jeton-pc', { questionId: question.id, lane: 0 });
  }
  assert.equal((await call('POST', `/api/runs/${run.runId}/finish`)).status, 200);

  const pause = await call('POST', `/api/runs/${run.runId}/pause`);
  assert.equal(pause.status, 409);
  assert.equal((await pause.json()).error.code, 'RUN_NOT_PAUSABLE');
});

test('la partie appartient au joueur : autre appareil oui, autre joueur 404', async () => {
  const run = await (await call('POST', '/api/runs', 'jeton-pc', { level: 1 })).json();
  assert.equal((await call('POST', `/api/runs/${run.runId}/answers`, 'jeton-tel', { questionId: 'q_1', lane: 0 })).status, 200);
  const other = await call('POST', `/api/runs/${run.runId}/pause`, 'jeton-autre');
  assert.equal(other.status, 404);
  assert.equal((await other.json()).error.code, 'RUN_NOT_FOUND');
});

test('une ancienne partie (v0.1, sans joueur) marche toujours, mais sans pause', async () => {
  const run = await (await call('POST', '/api/runs', 'jeton-pc', { level: 1 })).json();
  // On la ramène à l'état d'avant la v0.2 : liée au jeton, sans joueur.
  const db = new Database(process.env.DATABASE_PATH);
  db.prepare('UPDATE runs SET player_id = NULL, token_hash = ? WHERE run_id = ?')
    .run(createHash('sha256').update('jeton-pc').digest('hex'), run.runId);
  db.close();
  assert.equal((await call('POST', `/api/runs/${run.runId}/answers`, 'jeton-pc', { questionId: 'q_1', lane: 0 })).status, 200);
  assert.equal((await call('POST', `/api/runs/${run.runId}/answers`, 'jeton-tel', { questionId: 'q_2', lane: 0 })).status, 404);
  const pause = await call('POST', `/api/runs/${run.runId}/pause`);
  assert.equal(pause.status, 409);
  assert.equal((await pause.json()).error.code, 'RUN_NOT_PAUSABLE');
});
