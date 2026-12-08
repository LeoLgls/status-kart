// Menu des sauvegardes : les parties en pause (listRuns) en grille, chacune avec une vue du circuit,
// sa progression et l'heure où elle expire.
import type { RunSummary } from '../api/client';

type Props = {
  saves: RunSummary[];
  onResume?: (runId: string) => void;
  resuming?: boolean;
  onBack: () => void;
};

const hour = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const fmtTime = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function Sauvegardes({ saves, onResume, resuming, onBack }: Props) {
  return (
    <main className="wrap">
      <div className="screen saveslots">
        <h1 className="slots-title">SAUVEGARDES</h1>
        <ul className="slots">
          {saves.map((s, i) => (
            <li key={s.runId} className="slot">
              {/* Le décor avance avec la progression : on voit où la partie s'est arrêtée. */}
              <div className="thumb" style={{ ['--progress' as string]: s.answeredCount / s.total }}>
                <span className="slot-num">{i + 1}</span>
                <span className="slot-circuit">{s.circuit}</span>
              </div>
              <div className="slot-info">
                <div className="pips" aria-label={`barrière ${s.answeredCount}/${s.total}`}>
                  {Array.from({ length: s.total }, (_, k) => <i key={k} className={k < s.answeredCount ? 'on' : ''} />)}
                  <span>{s.answeredCount}/{s.total}</span>
                </div>
                <dl>
                  <dt>TEMPS</dt><dd>{fmtTime(s.elapsedMs)}</dd>
                  <dt>EXPIRE</dt><dd>{hour(s.expiresAt)}</dd>
                </dl>
              </div>
              {onResume && <button onClick={() => onResume(s.runId)} disabled={resuming}>REPRENDRE</button>}
            </li>
          ))}
        </ul>
        <button className="alt" onClick={onBack}>RETOUR</button>
      </div>
    </main>
  );
}
