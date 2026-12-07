// Application Express de Status Kart : implémente contracts/openapi.yaml et seule à parler au hub.
// Exportée sans écouter de port, pour que les tests la démarrent eux-mêmes.
import express from 'express';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getMe, postScore, HubError } from './hub.js';
import { LEVELS, NAMES, scoreFor, shuffle } from './questions.js';
import { manifest, validateManifest } from './manifest.js';
import { finishRun, getRun, saveAnswer, saveRun } from './database.js';

const app = express();
app.use(express.json());

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });
const finishingRuns = new Set();

// Le manifeste doit respecter le schéma du hub : on refuse de démarrer sinon.
const manifestErrors = validateManifest();
if (manifestErrors.length) throw new Error(`Manifeste invalide : ${manifestErrors.join(', ')}`);
app.get('/fsq-manifest.json', (req, res) => res.json(manifest));

// Le fsq_token arrive dans Authorization: Bearer et n'est renvoyé qu'au hub.
const tokenOf = (req) => (req.get('Authorization') ?? '').replace(/^Bearer\s+/i, '') || null;
const requireToken = (req, res, next) => {
  req.token = tokenOf(req);
  if (!req.token) return fail(res, 401, 'INVALID_TOKEN', 'Jeton absent : relance le jeu depuis le hub');
  next();
};
const hubFailure = (res, err) => {
  if (err instanceof HubError && err.status === 401) return fail(res, 401, 'INVALID_TOKEN', 'Le jeton a expiré : relance le jeu depuis le hub');
  console.error('Hub :', err.status, err.code, err.message);
  return fail(res, 502, 'HUB_UNAVAILABLE', 'Le hub ne répond pas, réessaie dans un instant');
};

// GET /api/session (getSession)
app.get('/api/session', requireToken, async (req, res) => {
  try {
    res.json(await getMe(req.token));
  } catch (err) {
    hubFailure(res, err);
  }
});

// POST /api/runs (startRun) : six questions sans les réponses
app.post('/api/runs', requireToken, (req, res) => {
  const { level, ...rest } = req.body ?? {};
  if (!Number.isInteger(level) || level < 1 || level > 4 || Object.keys(rest).length) {
    return fail(res, 422, 'VALIDATION_ERROR', 'level : entier entre 1 et 4 attendu');
  }
  const cfg = LEVELS[level];
  if (!cfg) return fail(res, 422, 'VALIDATION_ERROR', `Le niveau ${level} n'est pas encore disponible`);
  const runId = `r_${randomBytes(3).toString('hex')}`;
  const questions = shuffle(cfg.bank).slice(0, 6).map((q, i) => {
    const lanes = shuffle([q.a, ...q.o]);
    return { id: `q_${i + 1}`, situation: q.s, lanes, answer: lanes.indexOf(q.a), code: q.a, explanation: q.e };
  });
  saveRun({ runId, token: req.token, level, startedAt: Date.now(), questions });
  res.status(201).json({
    runId, level, circuit: cfg.circuit,
    questions: questions.map(({ id, situation, lanes }) => ({ id, situation, lanes })),
  });
});

const findRun = (req, res) => {
  const run = getRun(req.params.runId, req.token);
  if (!run) { fail(res, 404, 'RUN_NOT_FOUND', 'Aucun niveau en cours avec cet identifiant'); return null; }
  return run;
};

// POST /api/runs/:runId/answers (answerQuestion)
app.post('/api/runs/:runId/answers', requireToken, (req, res) => {
  const run = findRun(req, res);
  if (!run) return;
  const { questionId, lane, ...rest } = req.body ?? {};
  const q = run.questions.find((x) => x.id === questionId);
  if (!q || !Number.isInteger(lane) || lane < 0 || lane > 2 || Object.keys(rest).length) {
    return fail(res, 422, 'VALIDATION_ERROR', 'questionId connu et lane entier entre 0 et 2 attendus');
  }
  if (run.answers.some((answer) => answer.questionId === questionId)) {
    return fail(res, 409, 'ALREADY_ANSWERED', `La question ${questionId} a déjà été corrigée`);
  }
  saveAnswer(req.params.runId, questionId, lane);
  res.json({ correct: lane === q.answer, correctLane: q.answer, code: q.code, name: NAMES[q.code], explanation: q.explanation });
});

// POST /api/runs/:runId/finish (finishRun) : score calculé ici, puis envoyé au hub
app.post('/api/runs/:runId/finish', requireToken, async (req, res, next) => {
  const run = findRun(req, res);
  if (!run) return;
  const { runId } = req.params;
  const missing = run.questions.length - run.answers.length;
  if (run.finished || finishingRuns.has(runId) || missing > 0) {
    return fail(res, 409, 'RUN_NOT_FINISHABLE', run.finished || finishingRuns.has(runId)
      ? 'Ce niveau est déjà terminé ou en cours de finalisation'
      : `Il reste ${missing} questions sans réponse`);
  }
  const timeMs = Date.now() - run.startedAt;
  const correctCount = run.questions.filter((q) => run.answers
    .some((answer) => answer.questionId === q.id && answer.lane === q.answer)).length;
  const score = scoreFor(run.level, timeMs);
  finishingRuns.add(runId);
  try {
    let hub;
    try {
      hub = await postScore(run.token, { level: run.level, score, durationMs: timeMs });
    } catch (err) {
      return hubFailure(res, err);
    }
    if (hub.accepted) finishRun(runId);
    res.json({ level: run.level, correctCount, total: run.questions.length, timeMs, score, xpGained: hub.xpGained, sentToHub: hub.accepted });
  } catch (err) {
    next(err);
  } finally {
    finishingRuns.delete(runId);
  }
});

// Le build du front (apps/web/dist) est servi sur la même origine que /api : un seul service.
// Toute autre URL en GET renvoie index.html, pour que le front gère ses propres écrans.
const webDist = process.env.WEB_DIST ?? fileURLToPath(new URL('../../web/dist', import.meta.url));
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^\/(?!api\/|fsq-manifest\.json$).*/, (req, res) => res.sendFile('index.html', { root: webDist }));
}

export default app;
