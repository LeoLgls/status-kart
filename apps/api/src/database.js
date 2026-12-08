import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultPath = fileURLToPath(new URL('../data/status-kart.sqlite', import.meta.url));
const databasePath = resolve(process.env.DATABASE_PATH ?? defaultPath);
mkdirSync(dirname(databasePath), { recursive: true });

const db = new Database(databasePath);
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL,
    level INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    finished INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS questions (
    run_id TEXT NOT NULL REFERENCES runs(run_id),
    question_id TEXT NOT NULL,
    situation TEXT NOT NULL,
    lanes TEXT NOT NULL,
    answer_index INTEGER NOT NULL,
    code TEXT NOT NULL,
    explanation TEXT NOT NULL,
    PRIMARY KEY (run_id, question_id)
  );
  CREATE TABLE IF NOT EXISTS answers (
    run_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    lane INTEGER NOT NULL,
    PRIMARY KEY (run_id, question_id),
    FOREIGN KEY (run_id, question_id) REFERENCES questions(run_id, question_id)
  );
`);

// Pause et reprise (contrat v0.2) : une partie appartient au joueur, a un état, et le back ne compte
// que le temps de jeu (active_ms cumulé + tranche en cours depuis segment_start).
const columns = db.prepare('PRAGMA table_info(runs)').all().map((c) => c.name);
// Deux processus peuvent migrer la même base en même temps (tests en parallèle) : une colonne
// ajoutée entre-temps par l'autre n'est pas une erreur.
const addColumn = (name, definition) => {
  if (columns.includes(name)) return;
  try {
    db.exec(`ALTER TABLE runs ADD COLUMN ${name} ${definition}`);
  } catch (err) {
    if (!/duplicate column/i.test(err.message)) throw err;
  }
};
addColumn('player_id', 'TEXT');
addColumn('status', "TEXT NOT NULL DEFAULT 'in_progress'");
addColumn('active_ms', 'INTEGER NOT NULL DEFAULT 0');
addColumn('segment_start', 'INTEGER');
addColumn('paused_at', 'INTEGER');

// Une sauvegarde expire 24 h après la pause.
export const PAUSE_TTL_MS = 24 * 60 * 60 * 1000;

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const insertRun = db.prepare(`
  INSERT INTO runs (run_id, token_hash, player_id, level, started_at, segment_start)
  VALUES (@runId, @tokenHash, @playerId, @level, @startedAt, @startedAt)
`);
const insertQuestion = db.prepare(`
  INSERT INTO questions (run_id, question_id, situation, lanes, answer_index, code, explanation)
  VALUES (@runId, @id, @situation, @lanes, @answer, @code, @explanation)
`);

export const saveRun = db.transaction((run) => {
  insertRun.run({ ...run, tokenHash: hashToken(run.token) });
  for (const question of run.questions) {
    insertQuestion.run({
      runId: run.runId,
      id: question.id,
      situation: question.situation,
      lanes: JSON.stringify(question.lanes),
      answer: question.answer,
      code: question.code,
      explanation: question.explanation,
    });
  }
});

// La partie et ses réponses (dans l'ordre), ou null. Le contrôle du joueur est fait par l'app.
export const getRun = (runId) => {
  const row = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(runId);
  if (!row) return null;

  const questions = db.prepare(`
    SELECT question_id AS id, situation, lanes, answer_index AS answer, code, explanation
    FROM questions WHERE run_id = ? ORDER BY question_id
  `).all(runId).map((question) => ({ ...question, lanes: JSON.parse(question.lanes) }));
  const answers = db.prepare(`
    SELECT question_id AS questionId, lane FROM answers WHERE run_id = ? ORDER BY question_id
  `).all(runId);

  return {
    runId: row.run_id,
    playerId: row.player_id,
    tokenHash: row.token_hash,
    level: row.level,
    startedAt: row.started_at,
    status: row.finished ? 'finished' : row.status,
    activeMs: row.active_ms,
    segmentStart: row.segment_start,
    pausedAt: row.paused_at,
    questions,
    answers,
    finished: Boolean(row.finished),
  };
};

// Temps de jeu mesuré par le back, pauses exclues.
export const elapsedMs = (run, now = Date.now()) =>
  run.activeMs + (run.status === 'in_progress' && run.segmentStart !== null ? Math.max(0, now - run.segmentStart) : 0);

export const isExpired = (run, now = Date.now()) =>
  run.status === 'paused' && run.pausedAt !== null && now - run.pausedAt > PAUSE_TTL_MS;

// false si la partie n'était pas en cours.
export const pauseRun = (runId, now = Date.now()) => db.prepare(`
  UPDATE runs SET status = 'paused', active_ms = active_ms + MAX(0, ? - segment_start),
    segment_start = NULL, paused_at = ?
  WHERE run_id = ? AND status = 'in_progress' AND finished = 0
`).run(now, now, runId).changes === 1;

// Le chrono repart à restartAt (après le compte à rebours du front). false si la partie n'était pas en pause.
export const resumeRun = (runId, restartAt) => db.prepare(`
  UPDATE runs SET status = 'in_progress', segment_start = ?, paused_at = NULL
  WHERE run_id = ? AND status = 'paused' AND finished = 0
`).run(restartAt, runId).changes === 1;

// Plafond de pagination : évite de renvoyer une liste non bornée sur GET /api/runs.
export const MAX_LIST_RUNS = 50;

// Les parties d'un joueur, la plus récente d'abord (borné à MAX_LIST_RUNS).
export const listRuns = (playerId, limit = MAX_LIST_RUNS) => db.prepare(`
  SELECT run_id FROM runs WHERE player_id = ? ORDER BY COALESCE(paused_at, started_at) DESC LIMIT ?
`).all(playerId, Math.max(1, Math.min(limit, MAX_LIST_RUNS))).map((row) => getRun(row.run_id));

export const saveAnswer = (runId, questionId, lane) => {
  db.prepare('INSERT INTO answers (run_id, question_id, lane) VALUES (?, ?, ?)')
    .run(runId, questionId, lane);
};

export const finishRun = (runId) => {
  db.prepare("UPDATE runs SET finished = 1, status = 'finished' WHERE run_id = ?").run(runId);
};
