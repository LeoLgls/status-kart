// Handlers MSW des écrans du niveau 1, construits sur les types du contrat.
// Un cas d'erreur par écran, choisi avec ?scenario=... dans l'URL :
//   jeton-expire      écran titre  : 401 INVALID_TOKEN
//   deja-repondu      écran course : 409 ALREADY_ANSWERED
//   hub-indisponible  écran fin    : 502 HUB_UNAVAILABLE
import { http, HttpResponse, delay, type PathParams, type DefaultBodyType } from 'msw';
import type { components } from '../api/schema';

type S = components['schemas'];
// Corps de réponse possibles d'un handler : le succès prévu par le contrat ou une erreur du contrat.
type Body<T> = T | S['Error'];
const scenario = new URLSearchParams(window.location.search).get('scenario');
const error = (status: number, code: S['Error']['error']['code'], message: string) =>
  HttpResponse.json<S['Error']>({ error: { code, message } }, { status });

const QUESTIONS = [
  { id: 'q_1', situation: 'GET /joueurs/42 : le joueur existe, on renvoie sa fiche.', lanes: ['404', '200', '500'], answer: 1, code: '200', name: 'OK', explanation: 'tout s’est bien passé, la ressource est renvoyée.' },
  { id: 'q_2', situation: 'GET /joueurs/999 : aucun joueur avec cet identifiant.', lanes: ['200', '500', '404'], answer: 2, code: '404', name: 'Not Found', explanation: 'la ressource demandée n’existe pas.' },
  { id: 'q_3', situation: 'Le serveur lève une exception que personne n’a gérée.', lanes: ['500', '404', '400'], answer: 0, code: '500', name: 'Internal Server Error', explanation: 'erreur côté serveur, le client n’y est pour rien.' },
  { id: 'q_4', situation: 'GET /classement sans aucun jeton de connexion.', lanes: ['200', '401', '500'], answer: 1, code: '401', name: 'Unauthorized', explanation: 'il faut s’authentifier d’abord.' },
  { id: 'q_5', situation: 'La page /regles a déménagé pour de bon vers /aide.', lanes: ['301', '404', '200'], answer: 0, code: '301', name: 'Moved Permanently', explanation: 'redirection permanente vers la nouvelle adresse.' },
  { id: 'q_6', situation: 'La base de données est en maintenance, reviens plus tard.', lanes: ['400', '404', '503'], answer: 2, code: '503', name: 'Service Unavailable', explanation: 'service temporairement indisponible.' },
];
const answered = new Map<string, number>();
// Parties en pause (mock) : la partie simulée, avec l'heure de la pause.
const paused = new Map<string, { pausedAt: number; elapsedMs: number }>();
const DAY_MS = 24 * 60 * 60 * 1000;
const summary = (runId: string, p: { pausedAt: number; elapsedMs: number }): S['RunSummary'] => ({
  runId, level: 1, circuit: 'PRAIRIE', status: 'paused', answeredCount: answered.size, total: 6, elapsedMs: p.elapsedMs,
  pausedAt: new Date(p.pausedAt).toISOString(), expiresAt: new Date(p.pausedAt + DAY_MS).toISOString(),
});

// Un handler par opération du contrat (operationId) : on peut couper les mocks un par un.
export const handlersByOperation = {
  getSession: http.get<PathParams, DefaultBodyType, Body<S['Player']>>('/api/session', async () => {
    await delay(300);
    if (scenario === 'jeton-expire') return error(401, 'INVALID_TOKEN', 'Le jeton a expiré : relance le jeu depuis le hub');
    return HttpResponse.json<S['Player']>({ playerId: 'p_42', pseudo: 'Neo', level: 7 });
  }),

  startRun: http.post<PathParams, DefaultBodyType, Body<S['Run']>>('/api/runs', async ({ request }) => {
    const body = (await request.json()) as Partial<S['StartRunRequest']>;
    if (!Number.isInteger(body.level)) return error(422, 'VALIDATION_ERROR', 'level : entier entre 1 et 4 attendu');
    answered.clear();
    return HttpResponse.json<S['Run']>({
      runId: 'r_7f3a9c', level: 1, circuit: 'PRAIRIE',
      questions: QUESTIONS.map(({ id, situation, lanes }) => ({ id, situation, lanes })),
    }, { status: 201 });
  }),

  answerQuestion: http.post<PathParams, DefaultBodyType, Body<S['Verdict']>>('/api/runs/:runId/answers', async ({ request }) => {
    const { questionId, lane } = (await request.json()) as S['AnswerRequest'];
    const q = QUESTIONS.find((x) => x.id === questionId);
    if (!q) return error(422, 'VALIDATION_ERROR', 'questionId inconnu');
    // Cas d'erreur de l'écran course : la 2e question est vue comme déjà corrigée (double envoi).
    if (answered.has(questionId) || (scenario === 'deja-repondu' && questionId === 'q_2')) {
      return error(409, 'ALREADY_ANSWERED', `La question ${questionId} a déjà été corrigée`);
    }
    answered.set(questionId, lane);
    return HttpResponse.json<S['Verdict']>({ correct: lane === q.answer, correctLane: q.answer, code: q.code, name: q.name, explanation: q.explanation });
  }),

  finishRun: http.post<PathParams, DefaultBodyType, Body<S['RunResult']>>('/api/runs/:runId/finish', async () => {
    await delay(500);
    if (scenario === 'hub-indisponible') return error(502, 'HUB_UNAVAILABLE', 'Le hub ne répond pas, réessaie dans un instant');
    const correctCount = QUESTIONS.filter((q) => answered.get(q.id) === q.answer).length;
    const timeMs = 58200 + (6 - correctCount) * 2960;
    const score = Math.round(1000 * (76000 - timeMs) / (76000 - 58200));
    return HttpResponse.json<S['RunResult']>({ level: 1, correctCount, total: 6, timeMs, score, xpGained: Math.round(score * 0.012), sentToHub: true });
  }),

  pauseRun: http.post<PathParams, DefaultBodyType, Body<S['RunSummary']>>('/api/runs/:runId/pause', async ({ params }) => {
    const runId = String(params.runId);
    if (paused.has(runId)) return error(409, 'RUN_NOT_PAUSABLE', 'Cette partie est déjà en pause');
    const p = { pausedAt: Date.now(), elapsedMs: 9800 * answered.size };
    paused.set(runId, p);
    return HttpResponse.json<S['RunSummary']>(summary(runId, p));
  }),

  listRuns: http.get<PathParams, DefaultBodyType, Body<S['RunSummary'][]>>('/api/runs', async () => {
    await delay(200);
    return HttpResponse.json<S['RunSummary'][]>([...paused].map(([runId, p]) => summary(runId, p)));
  }),

  // ?scenario=sauvegarde-expiree : la reprise répond 410 RUN_EXPIRED.
  resumeRun: http.post<PathParams, DefaultBodyType, Body<S['ResumedRun']>>('/api/runs/:runId/resume', async ({ params }) => {
    const runId = String(params.runId);
    const p = paused.get(runId);
    if (!p) return error(409, 'RUN_NOT_RESUMABLE', "Cette partie n'est pas en pause");
    if (scenario === 'sauvegarde-expiree') return error(410, 'RUN_EXPIRED', 'Cette sauvegarde a expiré (24 h)');
    paused.delete(runId);
    return HttpResponse.json<S['ResumedRun']>({
      runId, level: 1, circuit: 'PRAIRIE', status: 'in_progress',
      questions: QUESTIONS.map(({ id, situation, lanes }) => ({ id, situation, lanes })),
      answers: QUESTIONS.filter((q) => answered.has(q.id)).map((q) => {
        const lane = answered.get(q.id)!;
        return { questionId: q.id, lane, verdict: { correct: lane === q.answer, correctLane: q.answer, code: q.code, name: q.name, explanation: q.explanation } };
      }),
      elapsedMs: p.elapsedMs,
    });
  }),
};

export type Operation = keyof typeof handlersByOperation;
export const handlers = Object.values(handlersByOperation);
