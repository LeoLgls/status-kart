// Une partie en pause ne reçoit ni réponse ni fin, et le temps en pause ne compte pas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';

const scores = [];
let holdScore;
const hub = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', async () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/v1/me') return res.end(JSON.stringify({ playerId: 'p_42', pseudo: 'Neo', level: 7 }));
    scores.push(JSON.parse(body));
    if (holdScore) await holdScore;
    res.statusCode = 201;
    res.end(JSON.stringify({ accepted: true, xpGained: 0 }));
  });
});

const dir = mkdtempSync(join(tmpdir(), 'status-kart-regles-'));
const dbPath = join(dir, 'runs.sqlite');
let back, base;
const call = (method, path, body) => fetch(`${base}${path}`, {
  method, headers: { Authorization: 'Bearer jeton-pc', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const start = async () => {
  const res = await call('POST', '/api/runs', { level: 1 });
  assert.equal(res.status, 201);
  return res.json();
};
const answerAll = async (run, questions = run.questions) => {
  for (const q of questions) {
    const res = await call('POST', `/api/runs/${run.runId}/answers`, { questionId: q.id, lane: 0 });
    assert.equal(res.status, 200);
  }
};

before(async () => {
  await new Promise((resolve) => hub.listen(0, resolve));
  process.env.HUB_URL = `http://127.0.0.1:${hub.address().port}`;
  process.env.DATABASE_PATH = dbPath;
  process.env.FSQ_GAME_KEY = 'cle-de-test';
  const { default: app } = await import('../src/app.js');
  back = await new Promise((resolve) => { const server = app.listen(0, () => resolve(server)); });
  base = `http://127.0.0.1:${back.address().port}`;
});
after(() => {
  back.close(); hub.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows : la base reste ouverte jusqu'à la fin du processus */ }
});

test('answerQuestion et finishRun refusent une partie en pause sans envoyer de score', async () => {
  const run = await start();
  const scoreCount = scores.length;
  assert.equal((await call('POST', `/api/runs/${run.runId}/pause`)).status, 200);
  const answer = await call('POST', `/api/runs/${run.runId}/answers`, { questionId: 'q_1', lane: 0 });
  assert.equal(answer.status, 409);
  assert.equal((await answer.json()).error.code, 'RUN_PAUSED');
  const finish = await call('POST', `/api/runs/${run.runId}/finish`);
  assert.equal(finish.status, 409);
  assert.equal((await finish.json()).error.code, 'RUN_PAUSED');
  assert.equal(scores.length, scoreCount);
});

test('le temps de pause est exclu et le score est envoyé une seule fois à la fin', async () => {
  const run = await start();
  await answerAll(run, run.questions.slice(0, 3));
  const pause = await call('POST', `/api/runs/${run.runId}/pause`);
  assert.equal(pause.status, 200);
  const paused = await pause.json();
  await wait(1500);
  const resumedAt = Date.now();
  const resume = await call('POST', `/api/runs/${run.runId}/resume`);
  assert.equal(resume.status, 200);
  const resumed = await resume.json();
  assert.equal(resumed.elapsedMs, paused.elapsedMs);
  await answerAll(run, run.questions.slice(3));
  const before = scores.length;
  const finish = await call('POST', `/api/runs/${run.runId}/finish`);
  const finishedAt = Date.now();
  assert.equal(finish.status, 200);
  const result = await finish.json();
  assert.ok(result.timeMs >= resumed.elapsedMs);
  assert.ok(result.timeMs <= resumed.elapsedMs + finishedAt - resumedAt);
  assert.equal(scores.length - before, 1);
  assert.equal(scores[before].durationMs, result.timeMs);
  assert.equal((await call('POST', `/api/runs/${run.runId}/finish`)).status, 409);
  assert.equal(scores.length - before, 1);
});

test('une ancienne partie conserve le temps écoulé depuis son démarrage', async () => {
  const run = await start();
  const db = new Database(dbPath);
  db.prepare('UPDATE runs SET player_id = NULL, segment_start = NULL, started_at = ? WHERE run_id = ?')
    .run(Date.now() - 30000, run.runId);
  db.close();
  await answerAll(run);
  const finish = await call('POST', `/api/runs/${run.runId}/finish`);
  assert.equal(finish.status, 200);
  assert.ok((await finish.json()).timeMs >= 30000);
});

test('la pause est refusée pendant la finalisation auprès du hub', async () => {
  const run = await start();
  await answerAll(run);
  let release;
  holdScore = new Promise((resolve) => { release = resolve; });
  const before = scores.length;
  const finish = call('POST', `/api/runs/${run.runId}/finish`);
  try {
    for (let attempt = 0; attempt < 100 && scores.length === before; attempt++) await wait(10);
    assert.equal(scores.length, before + 1);
    const pause = await call('POST', `/api/runs/${run.runId}/pause`);
    assert.equal(pause.status, 409);
    assert.equal((await pause.json()).error.code, 'RUN_NOT_PAUSABLE');
  } finally {
    release();
    holdScore = null;
    await finish;
  }
});
