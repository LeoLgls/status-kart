// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { usePauseRun, useResumeRun } from './queries';

const mocks = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('./client', () => ({ api: { POST: mocks.post } }));

describe('cache des parties en pause', () => {
  it('invalide la liste après une pause, une reprise ou une reprise échouée', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    let pause: ReturnType<typeof usePauseRun>;
    let resume: ReturnType<typeof useResumeRun>;
    function Hooks() {
      pause = usePauseRun();
      resume = useResumeRun();
      return null;
    }
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<QueryClientProvider client={client}><Hooks /></QueryClientProvider>));

    client.setQueryData(['runs', 'paused'], []);
    mocks.post.mockResolvedValueOnce({ data: {} });
    await act(async () => { await pause.mutateAsync('r_1'); });
    expect(client.getQueryState(['runs', 'paused'])?.isInvalidated).toBe(true);

    client.setQueryData(['runs', 'paused'], []);
    mocks.post.mockResolvedValueOnce({ data: {} });
    await act(async () => { await resume.mutateAsync('r_1'); });
    expect(client.getQueryState(['runs', 'paused'])?.isInvalidated).toBe(true);

    client.setQueryData(['runs', 'paused'], []);
    mocks.post.mockResolvedValueOnce({ error: { error: { code: 'RUN_EXPIRED', message: 'Expirée' } } });
    await act(async () => { await expect(resume.mutateAsync('r_1')).rejects.toMatchObject({ error: { code: 'RUN_EXPIRED' } }); });
    expect(client.getQueryState(['runs', 'paused'])?.isInvalidated).toBe(true);
    act(() => root.unmount());
    client.clear();
    mocks.post.mockReset();
  });
});
