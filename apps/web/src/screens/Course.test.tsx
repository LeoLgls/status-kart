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
}));

vi.mock('../race/Race', async () => {
  const { forwardRef } = await import('react');
  return {
    Race: forwardRef<unknown, RaceEvents & { verdicts: (number | null)[] }>((props, _ref) => {
      mocks.events = props;
      return null;
    }),
  };
});

vi.mock('../api/queries', async () => {
  const { useState } = await import('react');
  return {
    isApiError: () => false,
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
    act(() => root.render(<Course run={run} onArrive={onArrive} onDone={onDone} />));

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
});
