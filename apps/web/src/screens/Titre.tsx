// Écran titre : le pilote vient de getSession, « JOUER » lance startRun, et « SAUVEGARDES » ouvre
// le menu des parties en pause (listRuns), à reprendre depuis n'importe quel appareil.
import { useState } from 'react';
import type { Run } from '../api/client';
import { usePausedRuns, useSession, useStartRun } from '../api/queries';
import { pauseEnabled } from '../flags';
import { ErrorBox } from './ErrorBox';
import { Sauvegardes } from './Sauvegardes';

type Props = {
  onStart: (run: Run) => void;
  onResume?: (runId: string) => void;   // reprendre une partie (resumeRun), géré par App
  resuming?: boolean;
  resumeError?: unknown;
};

export function Titre({ onStart, onResume, resuming, resumeError }: Props) {
  const session = useSession();
  const start = useStartRun();
  const withPause = pauseEnabled();                    // flag VITE_PAUSE
  const saves = usePausedRuns(withPause && !!session.data);
  const [slotsOpen, setSlotsOpen] = useState(false);
  const count = withPause ? saves.data?.length ?? 0 : 0;

  if (slotsOpen && count > 0) {
    return <Sauvegardes saves={saves.data!} onResume={onResume} resuming={resuming} onBack={() => setSlotsOpen(false)} />;
  }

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
        <ErrorBox error={session.error ?? start.error ?? resumeError} />
        {withPause && <ErrorBox error={saves.error} onRetry={() => { void saves.refetch(); }} />}
        {session.data && (
          <div className="menu">
            <button className="start" onClick={() => start.mutate(1, { onSuccess: onStart })} disabled={start.isPending}>
              JOUER
            </button>
            {count > 0 && <button className="start alt" onClick={() => setSlotsOpen(true)}>SAUVEGARDES</button>}
          </div>
        )}
      </div>
    </main>
  );
}
