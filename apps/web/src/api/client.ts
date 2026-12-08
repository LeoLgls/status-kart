// Client typé à partir du contrat : une route ou un champ renommé dans openapi.yaml casse le build.
import createClient from 'openapi-fetch';
import type { paths, components } from './schema';

export type Player = components['schemas']['Player'];
export type Run = components['schemas']['Run'];
export type Verdict = components['schemas']['Verdict'];
export type RunResult = components['schemas']['RunResult'];
export type ApiError = components['schemas']['Error'];
export type RunSummary = components['schemas']['RunSummary'];
export type ResumedRun = components['schemas']['ResumedRun'];
export type AnsweredQuestion = components['schemas']['AnsweredQuestion'];

// Le fsq_token est retiré de l'URL dès le chargement et n'est jamais écrit en stockage navigateur.
// En production, le back le déplace en cookie HttpOnly ; l'en-tête Bearer sert de repli en dev Vite.
export function consumeUrlToken(
  loc: Pick<Location, 'href'> = window.location,
  hist: Pick<History, 'replaceState'> = window.history,
): string | null {
  const url = new URL(loc.href);
  const token = url.searchParams.get('fsq_token');
  if (url.searchParams.has('fsq_token')) {
    url.searchParams.delete('fsq_token');
    hist.replaceState(null, '', url);
  }
  return token;
}

const token = consumeUrlToken();
export const api = createClient<paths>({
  credentials: 'same-origin',
  headers: token ? { Authorization: `Bearer ${token}` } : {},
});
