// Tests du hub simulé contre les règles de contracts/integration-v1.yaml.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHubApp } from '../src/hub-simule.js';

let server, base;

before(async () => {
  const app = createHubApp({ validToken: 'bon-jeton', validGameKey: 'bonne-cle' });
  server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); });

test('GET /api/v1/me renvoie le joueur avec un bon jeton et 401 sinon', async () => {
  const ok = await fetch(`${base}/api/v1/me`, { headers: { Authorization: 'Bearer bon-jeton' } });
  assert.equal(ok.status, 200);
  const player = await ok.json();
  assert.match(player.playerId, /^p_[0-9]+$/);

  const bad = await fetch(`${base}/api/v1/me`, { headers: { Authorization: 'Bearer faux' } });
  assert.equal(bad.status, 401);
  assert.equal((await bad.json()).error.code, 'INVALID_TOKEN');
});

test('POST /api/v1/scores vérifie jeton, clé de jeu et corps', async () => {
  const valid = { gameId: 'status-kart', level: 1, score: 850, durationMs: 60000 };

  const noKey = await fetch(`${base}/api/v1/scores`, {
    method: 'POST',
    headers: { Authorization: 'Bearer bon-jeton', 'Content-Type': 'application/json' },
    body: JSON.stringify(valid),
  });
  assert.equal(noKey.status, 403);
  assert.equal((await noKey.json()).error.code, 'INVALID_GAME_KEY');

  const badBody = await fetch(`${base}/api/v1/scores`, {
    method: 'POST',
    headers: { Authorization: 'Bearer bon-jeton', 'X-Game-Key': 'bonne-cle', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...valid, extra: true }),
  });
  assert.equal(badBody.status, 422);
  assert.equal((await badBody.json()).error.code, 'VALIDATION_ERROR');

  const badJson = await fetch(`${base}/api/v1/scores`, {
    method: 'POST',
    headers: { Authorization: 'Bearer bon-jeton', 'X-Game-Key': 'bonne-cle', 'Content-Type': 'application/json' },
    body: '{invalide',
  });
  assert.equal(badJson.status, 422);

  const ok = await fetch(`${base}/api/v1/scores`, {
    method: 'POST',
    headers: { Authorization: 'Bearer bon-jeton', 'X-Game-Key': 'bonne-cle', 'Content-Type': 'application/json' },
    body: JSON.stringify(valid),
  });
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).accepted, true);
});

test('les méthodes non prévues renvoient 405 avec en-tête Allow', async () => {
  const me = await fetch(`${base}/api/v1/me`, { method: 'DELETE' });
  assert.equal(me.status, 405);
  assert.equal(me.headers.get('allow'), 'GET');

  const scores = await fetch(`${base}/api/v1/scores`, { method: 'GET' });
  assert.equal(scores.status, 405);
  assert.equal(scores.headers.get('allow'), 'POST');
});
