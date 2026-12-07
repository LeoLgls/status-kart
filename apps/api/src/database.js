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

const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const insertRun = db.prepare(`
  INSERT INTO runs (run_id, token_hash, level, started_at)
  VALUES (@runId, @tokenHash, @level, @startedAt)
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

export const getRun = (runId, token) => {
  const row = db.prepare('SELECT * FROM runs WHERE run_id = ?').get(runId);
  if (!row || row.token_hash !== hashToken(token)) return null;

  const questions = db.prepare(`
    SELECT question_id AS id, situation, lanes, answer_index AS answer, code, explanation
    FROM questions WHERE run_id = ? ORDER BY question_id
  `).all(runId).map((question) => ({ ...question, lanes: JSON.parse(question.lanes) }));
  const answers = db.prepare(`
    SELECT question_id AS questionId, lane FROM answers WHERE run_id = ?
  `).all(runId);

  return {
    token,
    level: row.level,
    startedAt: row.started_at,
    questions,
    answers,
    finished: Boolean(row.finished),
  };
};

export const saveAnswer = (runId, questionId, lane) => {
  db.prepare('INSERT INTO answers (run_id, question_id, lane) VALUES (?, ?, ?)')
    .run(runId, questionId, lane);
};

export const finishRun = (runId) => {
  db.prepare('UPDATE runs SET finished = 1 WHERE run_id = ?').run(runId);
};
