// Application Express de Status Kart : implémente contracts/openapi.yaml et seule à parler au hub.
// Exportée sans écouter de port, pour que les tests la démarrent eux-mêmes.
import express from 'express';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getMe, postScore, HubError } from './hub.js';
import { COUNTDOWN_MS, LEVELS, NAMES, scoreFor, shuffle } from './questions.js';
import { manifest, validateManifest } from './manifest.js';
import {
  PAUSE_TTL_MS, elapsedMs, finishRun, getRun, hashToken, isExpired, listRuns, pauseRun, resumeRun, saveAnswer, saveRun,
} from './database.js';
import {
  answerBody, formatTokenCookie, listRunsQuery, parseCookieToken, runIdSchema, startRunBody,
} from './validation.js';
import { applySecurity } from './securite.js';

const app = express();
app.disable('x-powered-by');
applySecurity(app);
app.use(express.json({ limit: '16kb' }));
// Corps JSON invalide ou trop volumineux : réponse JSON au format du contrat, sans pile d'erreur.
app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return fail(res, 413, 'PAYLOAD_TOO_LARGE', 'Corps de requête trop volumineux (16 ko max)');
  }
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return fail(res, 422, 'VALIDATION_ERROR', 'Corps JSON invalide');
  }
  next(err);
});

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });
const finishingRuns = new Set();

// Le manifeste doit respecter le schéma du hub : on refuse de démarrer sinon.
const manifestErrors = validateManifest();
if (manifestErrors.length) throw new Error(`Manifeste invalide : ${manifestErrors.join(', ')}`);
app.get('/fsq-manifest.json', (req, res) => res.json(manifest));

// Le fsq_token arrive dans Authorization: Bearer ou le cookie HttpOnly, et n'est renvoyé qu'au hub.
const tokenOf = (req) => {
  const auth = req.get('Authorization');
  if (auth !== undefined) return /^Bearer\s+(\S+)$/i.exec(auth.trim())?.[1] ?? null;
  return parseCookieToken(req.get('Cookie'));
};
const isHttps = (req) => req.secure || req.get('x-forwarded-proto') === 'https' || (process.env.PUBLIC_URL ?? '').startsWith('https://');
const setTokenCookie = (req, res, token) => res.append('Set-Cookie', formatTokenCookie(token, isHttps(req)));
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

// Une partie appartient au joueur (playerId du hub), pas au jeton : on la reprend depuis un autre
// appareil, avec un autre jeton. Le cache associe le hash du jeton au playerId (TTL 5 min, taille bornée).
const PLAYER_CACHE_TTL_MS = 5 * 60 * 1000;
const PLAYER_CACHE_MAX = 1000;
const players = new Map();
const getCachedPlayer = (token) => {
  const key = hashToken(token);
  const entry = players.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) { players.delete(key); return null; }
  return entry.playerId;
};
const setCachedPlayer = (token, playerId) => {
  const key = hashToken(token);
  if (!players.has(key) && players.size >= PLAYER_CACHE_MAX) players.delete(players.keys().next().value);
  players.set(key, { playerId, expiresAt: Date.now() + PLAYER_CACHE_TTL_MS });
};
const requirePlayer = async (req, res, next) => {
  try {
    let playerId = getCachedPlayer(req.token);
    if (!playerId) {
      playerId = (await getMe(req.token)).playerId;
      setCachedPlayer(req.token, playerId);
    }
    req.playerId = playerId;
    next();
  } catch (err) {
    hubFailure(res, err);
  }
};

// GET /api/session (getSession)
app.get('/api/session', requireToken, async (req, res) => {
  try {
    const player = await getMe(req.token);
    setCachedPlayer(req.token, player.playerId);
    setTokenCookie(req, res, req.token);
    res.json(player);
  } catch (err) {
    hubFailure(res, err);
  }
});

// POST /api/runs (startRun) : six questions sans les réponses
app.post('/api/runs', requireToken, requirePlayer, (req, res) => {
  const parsed = startRunBody.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 422, 'VALIDATION_ERROR', 'level : entier 1 attendu');
  }
  const { level } = parsed.data;
  const cfg = LEVELS[level];
  if (!cfg) return fail(res, 422, 'VALIDATION_ERROR', `Le niveau ${level} n'est pas encore disponible`);
  const runId = `r_${randomBytes(3).toString('hex')}`;
  const questions = shuffle(cfg.bank).slice(0, 6).map((q, i) => {
    const lanes = shuffle([q.a, ...q.o]);
    return { id: `q_${i + 1}`, situation: q.s, lanes, answer: lanes.indexOf(q.a), code: q.a, explanation: q.e };
  });
  saveRun({ runId, token: req.token, playerId: req.playerId, level, startedAt: Date.now(), questions });
  log(runId, `partie démarrée (v0.2, joueur ${req.playerId})`);
  res.status(201).json({
    runId, level, circuit: cfg.circuit, status: 'in_progress',
    questions: questions.map(({ id, situation, lanes }) => ({ id, situation, lanes })),
  });
});

// Ancien et nouveau comportement : une partie créée avant la v0.2 n'a pas de joueur, elle reste liée
// à son jeton ; une partie v0.2 appartient au joueur. Le journal dit lequel des deux est utilisé.
const log = (runId, message) => console.info(`[parties] ${runId} : ${message}`);
const findRun = (req, res) => {
  if (!runIdSchema.safeParse(req.params.runId).success) {
    fail(res, 404, 'RUN_NOT_FOUND', 'Aucun niveau en cours avec cet identifiant');
    return null;
  }
  const run = getRun(req.params.runId);
  const legacy = run && run.playerId === null;
  const mine = run && (legacy ? run.tokenHash === hashToken(req.token) : run.playerId === req.playerId);
  if (!mine) { fail(res, 404, 'RUN_NOT_FOUND', 'Aucun niveau en cours avec cet identifiant'); return null; }
  if (legacy) log(run.runId, 'ancienne partie (v0.1, liée au jeton, sans pause possible)');
  return run;
};

const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());
// RunSummary du contrat : la partie sans ses questions.
const summaryOf = (run) => ({
  runId: run.runId,
  level: run.level,
  circuit: LEVELS[run.level].circuit,
  status: run.status,
  answeredCount: run.answers.length,
  total: run.questions.length,
  elapsedMs: elapsedMs(run),
  pausedAt: run.status === 'paused' ? iso(run.pausedAt) : null,
  expiresAt: run.status === 'paused' ? iso(run.pausedAt + PAUSE_TTL_MS) : null,
});
const paused = (res, run) => {
  if (run.status !== 'paused') return false;
  fail(res, 409, 'RUN_PAUSED', "Cette partie est en pause : reprends-la d'abord");
  return true;
};

// POST /api/runs/:runId/answers (answerQuestion)
app.post('/api/runs/:runId/answers', requireToken, requirePlayer, (req, res) => {
  const run = findRun(req, res);
  if (!run || paused(res, run)) return;
  const parsed = answerBody.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 422, 'VALIDATION_ERROR', 'questionId connu et lane entier entre 0 et 2 attendus');
  }
  const { questionId, lane } = parsed.data;
  const q = run.questions.find((x) => x.id === questionId);
  if (!q) {
    return fail(res, 422, 'VALIDATION_ERROR', 'questionId connu et lane entier entre 0 et 2 attendus');
  }
  if (run.answers.some((answer) => answer.questionId === questionId)) {
    return fail(res, 409, 'ALREADY_ANSWERED', `La question ${questionId} a déjà été corrigée`);
  }
  saveAnswer(req.params.runId, questionId, lane);
  res.json({ correct: lane === q.answer, correctLane: q.answer, code: q.code, name: NAMES[q.code], explanation: q.explanation });
});

// POST /api/runs/:runId/finish (finishRun) : score calculé ici, puis envoyé au hub
app.post('/api/runs/:runId/finish', requireToken, requirePlayer, async (req, res, next) => {
  const run = findRun(req, res);
  if (!run || paused(res, run)) return;
  const { runId } = req.params;
  const missing = run.questions.length - run.answers.length;
  if (run.finished || finishingRuns.has(runId) || missing > 0) {
    return fail(res, 409, 'RUN_NOT_FINISHABLE', run.finished || finishingRuns.has(runId)
      ? 'Ce niveau est déjà terminé ou en cours de finalisation'
      : `Il reste ${missing} questions sans réponse`);
  }
  const timeMs = run.playerId === null ? Date.now() - run.startedAt : elapsedMs(run);
  log(run.runId, `fin : ${timeMs} ms de jeu, pauses exclues`);
  const correctCount = run.questions.filter((q) => run.answers
    .some((answer) => answer.questionId === q.id && answer.lane === q.answer)).length;
  const score = scoreFor(run.level, timeMs);
  finishingRuns.add(runId);
  try {
    let hub;
    try {
      hub = await postScore(req.token, { level: run.level, score, durationMs: timeMs });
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

// POST /api/runs/:runId/pause (pauseRun) : sauvegarde la partie, le chrono du back s'arrête.
app.post('/api/runs/:runId/pause', requireToken, requirePlayer, (req, res) => {
  const run = findRun(req, res);
  if (!run) return;
  if (run.playerId === null || run.status !== 'in_progress' || finishingRuns.has(run.runId) || !pauseRun(run.runId)) {
    return fail(res, 409, 'RUN_NOT_PAUSABLE', run.status === 'paused' ? 'Cette partie est déjà en pause' : 'Cette partie ne peut pas être mise en pause');
  }
  const saved = getRun(run.runId);
  log(run.runId, `mise en pause (v0.2) après ${saved.answers.length} barrière(s), sauvegarde jusqu'au ${new Date(saved.pausedAt + PAUSE_TTL_MS).toISOString()}`);
  res.json(summaryOf(saved));
});

// GET /api/runs (listRuns) : les parties du joueur, tous appareils ; status=paused garde les sauvegardes valides.
app.get('/api/runs', requireToken, requirePlayer, (req, res) => {
  const parsed = listRunsQuery.safeParse(req.query);
  if (!parsed.success) {
    return fail(res, 422, 'VALIDATION_ERROR', 'status : in_progress, paused ou finished');
  }
  const { status } = parsed.data;
  const runs = listRuns(req.playerId).filter((run) => (!status || run.status === status) && !isExpired(run));
  res.json(runs.map(summaryOf));
});

// POST /api/runs/:runId/resume (resumeRun) : la partie repart là où elle s'était arrêtée.
// Le chrono ne repart qu'après le compte à rebours du front.
app.post('/api/runs/:runId/resume', requireToken, requirePlayer, (req, res) => {
  const run = findRun(req, res);
  if (!run) return;
  if (run.status !== 'paused') {
    return fail(res, 409, 'RUN_NOT_RESUMABLE', run.status === 'finished'
      ? 'Cette partie est terminée, elle ne peut pas être reprise'
      : "Cette partie n'est pas en pause");
  }
  if (isExpired(run)) return fail(res, 410, 'RUN_EXPIRED', 'Cette sauvegarde a expiré (24 h)');
  resumeRun(run.runId, Date.now() + COUNTDOWN_MS);
  log(run.runId, `reprise (v0.2) à la barrière ${run.answers.length + 1}, ${run.activeMs} ms déjà joués`);
  const answers = run.answers.map(({ questionId, lane }) => {
    const q = run.questions.find((x) => x.id === questionId);
    return {
      questionId, lane,
      verdict: { correct: lane === q.answer, correctLane: q.answer, code: q.code, name: NAMES[q.code], explanation: q.explanation },
    };
  });
  res.json({
    runId: run.runId, level: run.level, circuit: LEVELS[run.level].circuit, status: 'in_progress',
    questions: run.questions.map(({ id, situation, lanes }) => ({ id, situation, lanes })),
    answers, elapsedMs: run.activeMs,
  });
});

// Méthode HTTP non prévue par le contrat sur une route connue : 405 + en-tête Allow.
const methodNotAllowed = (methods) => (req, res) =>
  res.set('Allow', methods).status(405).json({ error: { code: 'METHOD_NOT_ALLOWED', message: `Méthode autorisée : ${methods}` } });
app.all('/api/session', methodNotAllowed('GET'));
app.all('/api/runs', methodNotAllowed('GET, POST'));
app.all('/api/runs/:runId/answers', methodNotAllowed('POST'));
app.all('/api/runs/:runId/pause', methodNotAllowed('POST'));
app.all('/api/runs/:runId/resume', methodNotAllowed('POST'));
app.all('/api/runs/:runId/finish', methodNotAllowed('POST'));

// Le build du front (apps/web/dist) est servi sur la même origine que /api : un seul service.
// Si fsq_token arrive dans l'URL, le back le déplace en cookie HttpOnly puis redirige sans le jeton.
// Toute autre URL en GET renvoie index.html, pour que le front gère ses propres écrans.
const webDist = process.env.WEB_DIST ?? fileURLToPath(new URL('../../web/dist', import.meta.url));
if (existsSync(webDist)) {
  app.get(/^\/(?!api\/|fsq-manifest\.json$).*/, (req, res, next) => {
    const token = typeof req.query.fsq_token === 'string' && /^\S+$/.test(req.query.fsq_token) ? req.query.fsq_token : null;
    if (!token) return next();
    setTokenCookie(req, res, token);
    const clean = new URL(req.originalUrl, 'http://localhost');
    clean.searchParams.delete('fsq_token');
    return res.redirect(302, `${clean.pathname}${clean.search}`);
  });
  app.use(express.static(webDist));
  app.get(/^\/(?!api\/|fsq-manifest\.json$).*/, (req, res) => res.sendFile('index.html', { root: webDist }));
}

// Dernier filet : aucune trace de pile ni détail interne ne sort vers le client.
app.use((err, req, res, _next) => {
  console.error('Erreur interne :', err);
  fail(res, 500, 'INTERNAL_ERROR', 'Erreur interne du serveur');
});

export default app;
