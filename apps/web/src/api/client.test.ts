// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import createClient from 'openapi-fetch';
import { consumeUrlToken } from './client';

vi.mock('openapi-fetch', () => ({ default: vi.fn(() => ({})) }));

describe('gestion du fsq_token côté navigateur', () => {
  it('efface fsq_token de l’URL sans le stocker dans sessionStorage ni localStorage', () => {
    sessionStorage.clear();
    localStorage.clear();
    const replaceState = vi.fn();
    const loc = { href: 'http://localhost:4000/?fsq_token=jwt.secret.token&scenario=demo#course' };
    const hist = { replaceState };
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    const token = consumeUrlToken(loc, hist);

    expect(token).toBe('jwt.secret.token');
    expect(replaceState).toHaveBeenCalledOnce();
    const nextUrl = replaceState.mock.calls[0][2] as URL;
    expect(nextUrl.searchParams.has('fsq_token')).toBe(false);
    expect(nextUrl.searchParams.get('scenario')).toBe('demo');
    expect(nextUrl.hash).toBe('#course');
    expect(setItem).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('fsq_token')).toBeNull();
    expect(localStorage.getItem('fsq_token')).toBeNull();
    setItem.mockRestore();
  });

  it('renvoie null sans modifier l’historique quand fsq_token est absent', () => {
    const replaceState = vi.fn();
    const loc = { href: 'http://localhost:4000/' };
    const hist = { replaceState };

    expect(consumeUrlToken(loc, hist)).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('retire aussi un jeton vide ou présent plusieurs fois', () => {
    const replaceState = vi.fn();
    const loc = { href: 'http://localhost:4000/?fsq_token=&scenario=demo&fsq_token=secret' };
    expect(consumeUrlToken(loc, { replaceState })).toBe('');
    const nextUrl = replaceState.mock.calls[0][2] as URL;
    expect(nextUrl.searchParams.has('fsq_token')).toBe(false);
    expect(nextUrl.searchParams.get('scenario')).toBe('demo');
  });

  it('initialise les requêtes same-origin avec le jeton en mémoire, sans le stocker', async () => {
    const originalUrl = window.location.href;
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    try {
      window.history.replaceState(null, '', '/?fsq_token=jeton-test&scenario=demo');
      vi.mocked(createClient).mockClear();
      vi.resetModules();
      await import('./client');
      expect(createClient).toHaveBeenCalledWith({
        credentials: 'same-origin',
        headers: { Authorization: 'Bearer jeton-test' },
      });
      expect(window.location.search).toBe('?scenario=demo');
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, '', originalUrl);
      setItem.mockRestore();
    }
  });
});
