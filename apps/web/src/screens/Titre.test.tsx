// @vitest-environment jsdom
// Écran titre : les parties en pause (listRuns) s'affichent et se reprennent.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Titre } from './Titre';

const mocks = vi.hoisted(() => ({ saves: [] as unknown[] }));

vi.mock('../api/queries', () => ({
  isApiError: () => false,
  useSession: () => ({ data: { playerId: 'p_42', pseudo: 'Neo', level: 7 }, isPending: false, error: null }),
  useStartRun: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  usePausedRuns: () => ({ data: mocks.saves }),
}));

const save = {
  runId: 'r_7f3a9c', level: 1, circuit: 'PRAIRIE', status: 'paused', answeredCount: 3, total: 6, elapsedMs: 29400,
  pausedAt: '2026-12-07T13:10:00Z', expiresAt: '2026-12-08T13:10:00Z',
};

afterEach(() => { mocks.saves = []; document.body.innerHTML = ''; vi.unstubAllEnvs(); });

const render = (props: Parameters<typeof Titre>[0]) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<Titre {...props} />));
  return { container, root };
};

describe('écran titre', () => {
  it('sans partie en pause, la liste est masquée', () => {
    vi.stubEnv('VITE_PAUSE', '1');
    const { container, root } = render({ onStart: vi.fn(), onResume: vi.fn() });
    expect(container.textContent).not.toContain('PARTIES EN PAUSE');
    act(() => root.unmount());
  });

  it("sans le flag VITE_PAUSE, l'écran titre reste celui d'avant", () => {
    mocks.saves = [save];
    const { container, root } = render({ onStart: vi.fn(), onResume: vi.fn() });
    expect(container.textContent).not.toContain('PARTIES EN PAUSE');
    act(() => root.unmount());
  });

  it('montre les parties en pause et reprend celle choisie', () => {
    vi.stubEnv('VITE_PAUSE', '1');
    mocks.saves = [save];
    const onResume = vi.fn();
    const { container, root } = render({ onStart: vi.fn(), onResume });
    expect(container.textContent).toContain('PARTIES EN PAUSE');
    expect(container.textContent).toContain('barrière 3/6');
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'REPRENDRE')!.click());
    expect(onResume).toHaveBeenCalledWith('r_7f3a9c');
    act(() => root.unmount());
  });
});
