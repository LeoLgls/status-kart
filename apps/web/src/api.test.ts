// @vitest-environment jsdom
// Le client typé contre les handlers MSW du niveau 1 : chaque réponse simulée respecte le contrat.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupServer } from 'msw/node';
import createClient from 'openapi-fetch';
import type { paths } from './api/schema';
import { handlers } from './mocks/handlers';

const server = setupServer(...handlers);
// fetch est lu au moment de l'appel : MSW le remplace dans beforeAll, après la création du client
const api = createClient<paths>({ baseUrl: window.location.origin, fetch: (req) => globalThis.fetch(req) });

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('écran titre', () => {
  it('renvoie le joueur de la session', async () => {
    const { data, error } = await api.GET('/api/session');
    expect(error).toBeUndefined();
    expect(data?.playerId).toMatch(/^p_[0-9]+$/);
  });
});

describe('écran course', () => {
  it('démarre un niveau de six questions à trois couloirs, sans les réponses', async () => {
    const { data, response } = await api.POST('/api/runs', { body: { level: 1 } });
    expect(response.status).toBe(201);
    expect(data?.questions).toHaveLength(6);
    for (const q of data!.questions) {
      expect(q.lanes).toHaveLength(3);
      expect(q).not.toHaveProperty('answer');
    }
  });

  it('refuse un niveau envoyé en texte (422 VALIDATION_ERROR)', async () => {
    // le contrat attend un entier : on force le mauvais type pour vérifier l'erreur
    const { error, response } = await api.POST('/api/runs', { body: { level: '1' as unknown as number } });
    expect(response.status).toBe(422);
    expect(error?.error.code).toBe('VALIDATION_ERROR');
  });

  it('corrige un couloir puis refuse une deuxième réponse (409 ALREADY_ANSWERED)', async () => {
    const { data: run } = await api.POST('/api/runs', { body: { level: 1 } });
    const path = { params: { path: { runId: run!.runId } }, body: { questionId: 'q_1', lane: 1 } };
    const first = await api.POST('/api/runs/{runId}/answers', path);
    expect(first.data?.correct).toBe(true);
    const second = await api.POST('/api/runs/{runId}/answers', path);
    expect(second.response.status).toBe(409);
    expect(second.error?.error.code).toBe('ALREADY_ANSWERED');
  });
});

describe('écran résultats', () => {
  it('renvoie un score entre 0 et 1 000', async () => {
    const { data: run } = await api.POST('/api/runs', { body: { level: 1 } });
    for (const q of run!.questions) {
      await api.POST('/api/runs/{runId}/answers', { params: { path: { runId: run!.runId } }, body: { questionId: q.id, lane: 0 } });
    }
    const { data } = await api.POST('/api/runs/{runId}/finish', { params: { path: { runId: run!.runId } } });
    expect(data?.score).toBeGreaterThanOrEqual(0);
    expect(data?.score).toBeLessThanOrEqual(1000);
    expect(data?.total).toBe(6);
  });
});

describe('parties en pause', () => {
  it('conserve les réponses de chaque partie séparément à la reprise', async () => {
    const first = (await api.POST('/api/runs', { body: { level: 1 } })).data!;
    const firstPath = { path: { runId: first.runId } };
    await api.POST('/api/runs/{runId}/answers', { params: firstPath, body: { questionId: 'q_1', lane: 1 } });
    const saved = await api.POST('/api/runs/{runId}/pause', { params: firstPath });
    expect(saved.data?.answeredCount).toBe(1);

    const second = (await api.POST('/api/runs', { body: { level: 1 } })).data!;
    const secondPath = { path: { runId: second.runId } };
    await api.POST('/api/runs/{runId}/answers', { params: secondPath, body: { questionId: 'q_2', lane: 2 } });
    await api.POST('/api/runs/{runId}/answers', { params: secondPath, body: { questionId: 'q_3', lane: 0 } });
    await api.POST('/api/runs/{runId}/pause', { params: secondPath });
    const list = await api.GET('/api/runs', { params: { query: { status: 'paused' } } });
    expect(list.data?.find((s) => s.runId === first.runId)?.answeredCount).toBe(1);
    expect(list.data?.find((s) => s.runId === second.runId)?.answeredCount).toBe(2);

    const resumed = await api.POST('/api/runs/{runId}/resume', { params: firstPath });
    expect(resumed.data?.answers.map((answer) => [answer.questionId, answer.lane, answer.verdict.correct])).toEqual([['q_1', 1, true]]);
    const remaining = await api.GET('/api/runs', { params: { query: { status: 'paused' } } });
    expect(remaining.data?.some((s) => s.runId === first.runId)).toBe(false);
    expect(remaining.data?.some((s) => s.runId === second.runId)).toBe(true);
  });

  it('refuse la reprise d’une sauvegarde expirée', async () => {
    const run = (await api.POST('/api/runs', { body: { level: 1 } })).data!;
    const params = { path: { runId: run.runId } };
    await api.POST('/api/runs/{runId}/pause', { params });
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 24 * 60 * 60 * 1000);
    try {
      const resumed = await api.POST('/api/runs/{runId}/resume', { params });
      expect(resumed.response.status).toBe(410);
      expect(resumed.error?.error.code).toBe('RUN_EXPIRED');
    } finally {
      clock.mockRestore();
    }
  });

  it('accepte une partie démarrée par le vrai back lorsque startRun n’est pas simulé', async () => {
    vi.stubEnv('VITE_MOCK', 'answerQuestion,pauseRun,listRuns,resumeRun');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const params = { path: { runId: 'r_external' } };
      const answer = await api.POST('/api/runs/{runId}/answers', { params, body: { questionId: 'q_1', lane: 1 } });
      expect(answer.data?.correct).toBe(true);
      const paused = await api.POST('/api/runs/{runId}/pause', { params });
      expect(paused.data?.answeredCount).toBe(1);
      expect(warning).toHaveBeenCalledOnce();
    } finally {
      warning.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
