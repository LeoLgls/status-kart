// @vitest-environment jsdom
// Écran titre : SAUVEGARDES ouvre le menu des parties en pause (listRuns), qui se reprennent de là.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Titre } from './Titre';

const mocks = vi.hoisted(() => ({
  saves: [] as unknown[],
  savesError: null as unknown,
  refetch: vi.fn(),
  usePausedRuns: vi.fn(),
}));

vi.mock('../api/queries', () => ({
  isApiError: () => false,
  useSession: () => ({ data: { playerId: 'p_42', pseudo: 'Neo', level: 7 }, isPending: false, error: null }),
  useStartRun: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  usePausedRuns: (enabled: boolean) => {
    mocks.usePausedRuns(enabled);
    return { data: mocks.saves, error: mocks.savesError, refetch: mocks.refetch };
  },
}));

const save = {
  runId: 'r_7f3a9c', level: 1, circuit: 'PRAIRIE', status: 'paused', answeredCount: 3, total: 6, elapsedMs: 29400,
  pausedAt: '2026-12-07T13:10:00Z', expiresAt: '2026-12-08T13:10:00Z',
};

afterEach(() => {
  mocks.saves = [];
  mocks.savesError = null;
  mocks.refetch.mockReset();
  mocks.usePausedRuns.mockReset();
  document.body.innerHTML = '';
  vi.unstubAllEnvs();
});

const render = (props: Parameters<typeof Titre>[0]) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<Titre {...props} />));
  return { container, root };
};

describe('écran titre', () => {
  it('sans partie en pause, pas de bouton SAUVEGARDES', () => {
    vi.stubEnv('VITE_PAUSE', '1');
    const { container, root } = render({ onStart: vi.fn(), onResume: vi.fn() });
    expect(container.textContent).not.toContain('SAUVEGARDES');
    expect(mocks.usePausedRuns).toHaveBeenLastCalledWith(true);
    act(() => root.unmount());
  });

  it("sans le flag VITE_PAUSE, l'écran titre reste celui d'avant", () => {
    mocks.saves = [save];
    const { container, root } = render({ onStart: vi.fn(), onResume: vi.fn() });
    expect(container.textContent).not.toContain('SAUVEGARDES');
    expect(mocks.usePausedRuns).toHaveBeenLastCalledWith(false);
    act(() => root.unmount());
  });

  it('ouvre le menu des sauvegardes et reprend celle choisie', () => {
    vi.stubEnv('VITE_PAUSE', '1');
    mocks.saves = [save];
    const onResume = vi.fn();
    const { container, root } = render({ onStart: vi.fn(), onResume });
    const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;
    act(() => button('SAUVEGARDES').click());
    expect(container.querySelector('.slots')).not.toBeNull();
    expect(container.querySelector('[aria-label="barrière 3/6"]')).not.toBeNull();
    expect(container.textContent).toContain('PRAIRIE');
    expect(container.textContent).toContain('0:29');
    expect(container.textContent).toContain('EXPIRE');
    act(() => button('REPRENDRE').click());
    expect(onResume).toHaveBeenCalledWith('r_7f3a9c');
    act(() => button('RETOUR').click());
    expect(container.querySelector('.slots')).toBeNull();
    expect(button('JOUER')).toBeDefined();
    act(() => root.unmount());
  });

  it('ne propose pas la reprise sans onResume', () => {
    vi.stubEnv('VITE_PAUSE', '1');
    mocks.saves = [save];
    const { container, root } = render({ onStart: vi.fn() });
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'SAUVEGARDES')!.click());
    expect(container.textContent).toContain('PRAIRIE');
    expect(container.textContent).not.toContain('REPRENDRE');
    act(() => root.unmount());
  });

  it('affiche une erreur de chargement des sauvegardes et permet de réessayer', () => {
    vi.stubEnv('VITE_PAUSE', '1');
    mocks.savesError = new Error('offline');
    const { container, root } = render({ onStart: vi.fn() });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Le serveur ne répond pas.');
    act(() => container.querySelector<HTMLButtonElement>('[role="alert"] button')?.click());
    expect(mocks.refetch).toHaveBeenCalledOnce();
    act(() => root.unmount());
  });
});
