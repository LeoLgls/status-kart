import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const apiDir = fileURLToPath(new URL('..', import.meta.url));
const tempDir = mkdtempSync(join(tmpdir(), 'status-kart-sqlite-'));
const databasePath = join(tempDir, 'runs.sqlite');
// Faux hub : startRun demande au hub qui joue (une partie appartient au joueur).
const hub = createHttpServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ playerId: 'p_42', pseudo: 'Neo', level: 7 }));
});
let hubUrl;

const serverScript = `
  import app from './src/app.js';
  const server = app.listen(Number(process.env.PORT), '127.0.0.1');
  process.on('message', () => server.close(() => process.exit(0)));
`;

const stopBack = async (child) => {
  if (child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.send('shutdown');
  await exited;
};

const startBack = async () => {
  const portProbe = createServer();
  portProbe.listen(0, '127.0.0.1');
  await once(portProbe, 'listening');
  const port = portProbe.address().port;
  await new Promise((resolve) => portProbe.close(resolve));

  const child = spawn(process.execPath, ['--input-type=module', '-e', serverScript], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_PATH: databasePath, HUB_URL: hubUrl, PORT: String(port) },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  try {
    for (let attempt = 0; attempt < 300; attempt++) {   // jusqu'à 15 s : les autres fichiers de test tournent en même temps
      if (child.exitCode !== null) throw new Error(`Back arrêté avant son démarrage (${child.exitCode}) : ${stderr}`);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/fsq-manifest.json`);
        if (response.ok) return { child, base: `http://127.0.0.1:${port}` };
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED') throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Le back n'a pas démarré : ${stderr}`);
  } catch (error) {
    if (child.exitCode === null) await stopBack(child);
    throw error;
  }
};

test('une partie et ses réponses survivent au redémarrage du back', async () => {
  const children = [];
  hub.listen(0, '127.0.0.1');
  await once(hub, 'listening');
  hubUrl = `http://127.0.0.1:${hub.address().port}`;
  try {
    let back = await startBack();
    children.push(back.child);
    const started = await fetch(`${back.base}/api/runs`, {
      method: 'POST',
      headers: { Authorization: 'Bearer jeton-persistant', 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 1 }),
    });
    assert.equal(started.status, 201);
    const run = await started.json();

    await stopBack(back.child);
    back = await startBack();
    children.push(back.child);

    const answerPath = `/api/runs/${run.runId}/answers`;
    const answer = await fetch(`${back.base}${answerPath}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer jeton-persistant', 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionId: run.questions[0].id, lane: 0 }),
    });
    assert.equal(answer.status, 200);
    assert.ok(Number.isInteger((await answer.json()).correctLane));

    await stopBack(back.child);
    back = await startBack();
    children.push(back.child);
    const duplicate = await fetch(`${back.base}${answerPath}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer jeton-persistant', 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionId: run.questions[0].id, lane: 0 }),
    });
    assert.equal(duplicate.status, 409);
  } finally {
    for (const child of children) {
      if (child.exitCode === null) await stopBack(child);
    }
    hub.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
