// Écran titre : le pilote vient de getSession, « JOUER » lance startRun, et les parties en pause
// (listRuns) se reprennent d'ici, depuis n'importe quel appareil.
import type { Run } from '../api/client';
import { usePausedRuns, useSession, useStartRun } from '../api/queries';
import { pauseEnabled } from '../flags';
import { ErrorBox } from './ErrorBox';

type Props = {
  onStart: (run: Run) => void;
  onResume?: (runId: string) => void;   // reprendre une partie (resumeRun), géré par App
  resuming?: boolean;
  resumeError?: unknown;
};

const hour = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export function Titre({ onStart, onResume, resuming, resumeError }: Props) {
  const session = useSession();
  const start = useStartRun();
  const withPause = pauseEnabled();                    // flag VITE_PAUSE
  const saves = usePausedRuns(withPause && !!session.data);

  return (
    <main className="wrap">
      <div className="screen">
        <h1 className="logo">STATUS KART</h1>
        {session.isPending && <p className="pill">CONNEXION AU HUB…</p>}
        {session.data && <p className="pill">PILOTE {session.data.pseudo.toUpperCase()} · NIVEAU {session.data.level}</p>}
        <ul className="bars">
          <li>Une situation HTTP s’affiche</li>
          <li>3 couloirs, 3 codes : prends le bon</li>
          <li><b className="g">Bon code</b> : boost et turbo</li>
          <li><b className="r">Mauvais code</b> : carapace, turbo à zéro</li>
        </ul>
        {withPause && saves.data && saves.data.length > 0 && (
          <section className="saves" aria-label="Parties en pause">
            <h2>PARTIES EN PAUSE</h2>
            <ul>
              {saves.data.map((s) => (
                <li key={s.runId}>
                  <span>
                    <b>{s.circuit}</b> · barrière {s.answeredCount}/{s.total} · {(s.elapsedMs / 1000).toFixed(0)} s
                    <small>expire {hour(s.expiresAt)}</small>
                  </span>
                  {onResume && <button className="alt" onClick={() => onResume(s.runId)} disabled={resuming}>REPRENDRE</button>}
                </li>
              ))}
            </ul>
          </section>
        )}
        <ErrorBox error={session.error ?? start.error ?? resumeError} />
        {withPause && <ErrorBox error={saves.error} onRetry={() => { void saves.refetch(); }} />}
        {session.data && (
          <button className="start" onClick={() => start.mutate(1, { onSuccess: onStart })} disabled={start.isPending}>
            JOUER
          </button>
        )}
      </div>
    </main>
  );
}
