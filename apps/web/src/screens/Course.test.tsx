// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Run, Verdict } from '../api/client';
import type { RaceEvents } from '../race/engine';
import { Course } from './Course';

const mocks = vi.hoisted(() => ({
  events: null as (RaceEvents & { verdicts: (number | null)[] }) | null,
  requests: [] as { runId: string; questionId: string; lane: number }[],
  handle: { move: vi.fn(), pause: vi.fn(), unpause: vi.fn() },
  paused: [] as string[],
  resumed: [] as string[],
}));

vi.mock('../race/Race', async () => {
  const { forwardRef } = await import('react');
  return {
    Race: forwardRef<unknown, RaceEvents & { verdicts: (number | null)[] }>((props, ref) => {
      mocks.events = props;
      if (typeof ref === 'function') ref(mocks.handle); else if (ref) ref.current = mocks.handle;
      return null;
    }),
  };
});

vi.mock('../api/queries', async () => {
  const { useState } = await import('react');
  return {
    isApiError: () => false,
    usePauseRun: () => {
      const [isSuccess, setSuccess] = useState(false);
      return {
        error: null, isPending: false, isSuccess,
        mutate: (runId: string) => { mocks.paused.push(runId); setSuccess(true); },
        reset: () => setSuccess(false),
      };
    },
    useResumeRun: () => ({
      error: null, isPending: false,
      mutate: (runId: string, callbacks: { onSuccess: () => void }) => { mocks.resumed.push(runId); callbacks.onSuccess(); },
    }),
    useAnswer: () => {
      const [error, setError] = useState<unknown>(null);
      return {
        error,
        mutate: (request: { runId: string; questionId: string; lane: number }, callbacks: {
          onSuccess: (verdict: Verdict) => void;
          onError: () => void;
        }) => {
          mocks.requests.push(request);
          if (mocks.requests.length === 1) {
            setError(new Error('offline'));
            callbacks.onError();
          } else {
            setError(null);
            callbacks.onSuccess({ correct: false, correctLane: 2, code: '404', name: 'Not Found', explanation: 'Absente' });
          }
        },
      };
    },
  };
});

const run: Run = {
  runId: 'r_test', level: 1, circuit: 'PRAIRIE',
  questions: [{ id: 'q_1', situation: 'Ressource absente', lanes: ['200', '500', '404'] }],
};

afterEach(() => {
  vi.useRealTimers();
  mocks.events = null;
  mocks.requests.length = 0;
  mocks.paused.length = 0;
  mocks.resumed.length = 0;
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  document.body.innerHTML = '';
});

describe('écran course', () => {
  it('réessaie le couloir verrouillé et attend la bannière avant les résultats', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.useFakeTimers();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const onArrive = vi.fn();
    const onDone = vi.fn();
    act(() => root.render(<Course run={run} onArrive={onArrive} onDone={onDone} onPaused={vi.fn()} />));

    expect(mocks.events).not.toBeNull();
    act(() => {
      mocks.events?.onQuestion?.(0);
      mocks.events?.onLock?.(0, 1);
    });
    expect(container.textContent).toContain('Ressource absente');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('RÉESSAYER');
    expect(mocks.events?.verdicts).toEqual([null]);
    act(() => container.querySelector<HTMLButtonElement>('[role="alert"] button')?.click());
    expect(mocks.requests).toEqual([
      { runId: 'r_test', questionId: 'q_1', lane: 1 },
      { runId: 'r_test', questionId: 'q_1', lane: 1 },
    ]);
    expect(mocks.events?.verdicts).toEqual([2]);

    act(() => mocks.events?.onResolve?.(0, false, 0, 0));
    expect(container.textContent).toContain('CARAPACE !');
    act(() => mocks.events?.onFinish?.(1000));
    expect(onArrive).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('ARRIVEE !');
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2500));
    expect(onDone).toHaveBeenCalledWith([{ code: '404', situation: 'Ressource absente' }]);
    act(() => root.unmount());
  });

  it("sans le flag VITE_PAUSE, pas de bouton Pause (front d'avant)", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(<Course run={run} onArrive={vi.fn()} onDone={vi.fn()} onPaused={vi.fn()} />));
    expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'PAUSE')).toBe(false);
    act(() => root.unmount());
  });

  it('PAUSE fige la course et ouvre le menu ; SAUVEGARDER ET QUITTER revient au titre', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubEnv('VITE_PAUSE', '1');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const onPaused = vi.fn();
    act(() => root.render(<Course run={run} onArrive={vi.fn()} onDone={vi.fn()} onPaused={onPaused} />));
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'PAUSE')!;
    act(() => button.click());
    expect(mocks.handle.pause).toHaveBeenCalledOnce();
    expect(mocks.paused).toEqual(['r_test']);
    expect(onPaused).not.toHaveBeenCalled();
    const save = [...container.querySelectorAll('button')].find((b) => b.textContent === 'SAUVEGARDER ET QUITTER')!;
    act(() => save.click());
    expect(onPaused).toHaveBeenCalledOnce();
    act(() => root.unmount());
  });

  it('CONTINUER relance la partie avec resumeRun, puis le décompte', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubEnv('VITE_PAUSE', '1');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const onPaused = vi.fn();
    act(() => root.render(<Course run={run} onArrive={vi.fn()} onDone={vi.fn()} onPaused={onPaused} />));
    const button = () => [...container.querySelectorAll('button')].find((b) => b.textContent === 'PAUSE')!;
    act(() => button().click());
    const keep = [...container.querySelectorAll('button')].find((b) => b.textContent === 'CONTINUER')!;
    act(() => keep.click());
    expect(mocks.resumed).toEqual(['r_test']);
    expect(mocks.handle.unpause).toHaveBeenCalledWith({ countdown: true });
    expect(onPaused).not.toHaveBeenCalled();
    expect(container.querySelector('.pausemenu')).toBeNull();
    expect(button().disabled).toBe(false);
    act(() => root.unmount());
  });

  it('pas de pause tant que le verdict du couloir verrouillé est attendu', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubEnv('VITE_PAUSE', '1');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(<Course run={run} onArrive={vi.fn()} onDone={vi.fn()} onPaused={vi.fn()} />));
    act(() => { mocks.events?.onQuestion?.(0); mocks.events?.onLock?.(0, 1); });
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'PAUSE')!;
    expect(button.disabled).toBe(true);
    act(() => root.unmount());
  });

  it('une partie reprise garde ses verdicts et repart à la barrière suivante', () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const two: Run = { ...run, questions: [...run.questions, { id: 'q_2', situation: 'Tout va bien', lanes: ['200', '404', '500'] }] };
    const resumed = {
      answers: [{ questionId: 'q_1', lane: 2, verdict: { correct: true, correctLane: 2, code: '404', name: 'Not Found', explanation: 'Absente' } }],
      elapsedMs: 12000,
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(<Course run={two} resumed={resumed} onArrive={vi.fn()} onDone={vi.fn()} onPaused={vi.fn()} />));
    expect(mocks.events?.verdicts).toEqual([2, null]);
    expect(mocks.events?.resume).toEqual({ answered: [{ lane: 2, correctLane: 2 }], elapsedMs: 12000 });
    expect(container.textContent).toContain('COMBO 1');
    // Dès le décompte, le HUD montre la barrière suivante et le temps déjà joué.
    expect(container.textContent).toContain('Q 2/2');
    expect(container.textContent).toContain('TEMPS 0:12.0');
    act(() => root.unmount());
  });
});
