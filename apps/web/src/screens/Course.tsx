// Écran course : les questions de startRun sur les barrières, answerQuestion quand le couloir se
// verrouille, puis boost ou carapace selon le verdict du back. Vitesse et chrono sont écrits
// directement dans le DOM à chaque image (onTick), sans re-rendre React.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AnsweredQuestion, Run, Verdict } from '../api/client';
import { useAnswer, usePauseRun, useResumeRun } from '../api/queries';
import { Race } from '../race/Race';
import { TURBO_MAX, TURBO_STEP, VERDICT_S } from '../race/engine';
import { pauseEnabled } from '../flags';
import { ErrorBox } from './ErrorBox';
import type { Miss } from './Resultats';
import './course.css';

type Toast = { kind: 'good' | 'bad'; big: string; small: string };
const ARROWS = ['◀ GAUCHE', '▲ CENTRE', 'DROITE ▶'];
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

type Props = {
  run: Run;
  resumed?: { answers: AnsweredQuestion[]; elapsedMs: number };   // partie reprise (resumeRun)
  onArrive: () => void;               // passage de la ligne : finishRun part tout de suite
  onDone: (misses: Miss[]) => void;   // après la bannière « ARRIVEE ! »
  onPaused: () => void;               // « SAUVEGARDER ET QUITTER » : retour à l'écran titre
};

export function Course({ run, resumed, onArrive, onDone, onPaused }: Props) {
  const answer = useAnswer();
  const pause = usePauseRun();
  const resumeRun = useResumeRun();
  const lanes = useMemo(() => run.questions.map((q) => q.lanes), [run]);
  // Partie reprise : les verdicts déjà reçus, et le moteur repart à la barrière suivante.
  const [verdicts, setVerdicts] = useState<(Verdict | null)[]>(() => run.questions.map((q) =>
    resumed?.answers.find((a) => a.questionId === q.id)?.verdict ?? null));
  const resume = useMemo(() => resumed && {
    answered: resumed.answers.map((a) => ({ lane: a.lane, correctLane: a.verdict.correctLane })),
    elapsedMs: resumed.elapsedMs,
  }, [resumed]);
  const [current, setCurrent] = useState<number | null>(null);
  const [panelOff, setPanelOff] = useState(true);
  const [lane, setLane] = useState(1);
  const [locked, setLocked] = useState<number | null>(null);    // couloir verrouillé de la barrière en cours
  const [settled, setSettled] = useState<boolean | null>(null); // verdict joué : bon couloir ou non
  const [combo, setCombo] = useState(() => {
    let n = 0;
    for (const a of [...(resumed?.answers ?? [])].reverse()) { if (!a.verdict.correct) break; n++; }
    return n;
  });
  const [count, setCount] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [finished, setFinished] = useState(false);
  const [failed, setFailed] = useState<{ index: number; lane: number } | null>(null);
  const misses = useRef<Miss[]>((resumed?.answers ?? []).filter((a) => !a.verdict.correct).map((a) => ({
    code: a.verdict.code, situation: run.questions.find((q) => q.id === a.questionId)?.situation ?? '',
  })));
  const speedEl = useRef<HTMLSpanElement>(null);
  const timeEl = useRef<HTMLSpanElement>(null);
  const race = useRef<{ move: (d: -1 | 1) => void; pause: () => void; unpause: (opts?: { countdown?: boolean }) => void }>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };

  // PAUSE ouvre le menu : le moteur s'arrête net et pauseRun arrête le chrono côté serveur.
  // Dans le menu, CONTINUER relance la partie (resumeRun, puis décompte), SAUVEGARDER ET QUITTER
  // ramène à l'écran titre : la partie y reste en pause.
  // Pas de pause entre le verrouillage et le verdict : la réponse est en route vers le back.
  const waitingVerdict = locked !== null && settled === null;
  const [menu, setMenu] = useState(false);
  function openMenu() {
    race.current?.pause();
    setMenu(true);
    pause.mutate(run.runId);
  }
  function keepPlaying() {
    if (!pause.isSuccess) { pause.reset(); setMenu(false); race.current?.unpause(); return; }
    resumeRun.mutate(run.runId, {
      onSuccess: () => { pause.reset(); setMenu(false); race.current?.unpause({ countdown: true }); },
    });
  }

  function send(index: number, chosen: number) {
    setFailed(null);
    answer.mutate({ runId: run.runId, questionId: run.questions[index].id, lane: chosen }, {
      onSuccess: (v) => setVerdicts((all) => all.map((x, i) => (i === index ? v : x))),
      onError: () => setFailed({ index, lane: chosen }),
    });
  }

  function resolve(i: number, ok: boolean, newCombo: number, lost: number) {
    const v = verdicts[i];
    setSettled(ok);
    setCombo(newCombo);
    if (v) {
      const name = `${v.code} ${v.name}`;
      setToast(ok
        ? { kind: 'good', big: 'BOOST !', small: `${name} : ${v.explanation}` }
        : { kind: 'bad', big: lost ? `CARAPACE ! TURBO -${lost}` : 'CARAPACE !', small: `Il fallait ${name} : ${v.explanation}` });
      if (!ok) misses.current.push({ code: v.code, situation: run.questions[i].situation });
    }
    later(() => setToast(null), VERDICT_S * 1000);
    if (i === run.questions.length - 1) later(() => setPanelOff(true), VERDICT_S * 1000);
  }

  const q = current === null ? null : run.questions[current];
  const v = current === null ? null : verdicts[current];
  const turbo = Math.min(combo, TURBO_MAX);
  // Pendant le décompte d'une reprise, le HUD montre déjà la barrière suivante et le temps joué.
  const qNumber = current !== null ? current + 1
    : resumed ? Math.min(resumed.answers.length + 1, run.questions.length) : 0;
  const lockline = settled === null
    ? (locked === null ? 'CHOISIS TON COULOIR AVANT LA BARRIERE' : 'COULOIR VERROUILLE')
    : (settled ? 'BON COULOIR' : `LE BON CODE : ${v?.code ?? ''}`);

  return (
    <main className="wrap">
      <div className="bar">
        <span><kbd>←</kbd> <kbd>→</kbd> ou <kbd>Q</kbd> <kbd>D</kbd> pour changer de couloir</span>
        {pauseEnabled() && (
          <button className="pause" onClick={openMenu} disabled={finished || waitingVerdict || menu}>PAUSE</button>
        )}
      </div>
      <div className="game">
        <div className="stage">
          <Race
            ref={race}
            lanes={lanes}
            resume={resume}
            verdicts={useMemo(() => verdicts.map((x) => x?.correctLane ?? null), [verdicts])}
            onCount={setCount}
            onTick={(kmh, s) => {
              if (speedEl.current) speedEl.current.textContent = String(kmh);
              if (timeEl.current) timeEl.current.textContent = fmtTime(s);
            }}
            onLane={setLane}
            onQuestion={(i) => { setCurrent(i); setPanelOff(false); setLocked(null); setSettled(null); }}
            onLock={(i, l) => { setLocked(l); send(i, l); }}
            onResolve={resolve}
            onFinish={() => {
              setFinished(true); setPanelOff(true);
              onArrive();
              later(() => onDone(misses.current), 2500);
            }}
          />
          <div className="hud l">
            <div className={`turbo${turbo === TURBO_MAX ? ' full' : ''}`}>
              TURBO{Array.from({ length: TURBO_MAX }, (_, k) => <i key={k} className={k < turbo ? 'on' : ''} />)}
            </div>
            <div className="combo">{combo > 0 ? `+${Math.round(TURBO_STEP * 100 * turbo)} % · COMBO ${combo}` : ' '}</div>
          </div>
          <div className="hud r">
            <div>NIV <span className="k">1</span> · Q <span className="k">{qNumber}/{run.questions.length}</span></div>
            <div><span className="k" ref={speedEl}>0</span> KM/H</div>
            <div>TEMPS <span className="k" ref={timeEl}>{fmtTime((resumed?.elapsedMs ?? 0) / 1000)}</span></div>
          </div>
          <div className={`toast ${toast ? `show ${toast.kind}` : ''}`}>
            <div className="big">{toast?.big}</div>
            {toast && <div className="small">{toast.small}</div>}
          </div>
          {count && <div className="count">{count}</div>}
          {finished && <div className="finish">ARRIVEE !</div>}
        </div>
        <div className={`qpanel${panelOff ? ' off' : ''}${locked !== null ? ' locked' : ''}`} aria-live="polite">
          <p className="scenario">{q?.situation ?? ' '}</p>
          <div className="chips">
            {(q?.lanes ?? ['—', '—', '—']).map((code, i) => {
              const cls = settled === null
                ? (i === (locked ?? lane) ? ' sel' : '')
                : (i === v?.correctLane ? ' ok' : i === locked && !settled ? ' ko' : '');
              return <div key={i} className={`chip${cls}`}><span className="arr">{ARROWS[i]}</span><span>{code}</span></div>;
            })}
          </div>
          <div className="lockline">{lockline}</div>
        </div>
        {menu && (
          <div className="pausemenu" role="dialog" aria-label="Pause">
            <div className="box">
              <h2>PAUSE</h2>
              <button onClick={keepPlaying} disabled={pause.isPending || resumeRun.isPending}>CONTINUER</button>
              <button className="alt" onClick={onPaused} disabled={!pause.isSuccess}>SAUVEGARDER ET QUITTER</button>
              <p>La sauvegarde est gardée 24 h.</p>
            </div>
          </div>
        )}
      </div>
      <ErrorBox error={failed && answer.error} onRetry={failed ? () => send(failed.index, failed.lane) : undefined} />
      <ErrorBox error={pause.error ?? resumeRun.error} />
      <div className="pad">
        <button aria-label="Couloir de gauche" onClick={() => race.current?.move(-1)}>◀</button>
        <button aria-label="Couloir de droite" onClick={() => race.current?.move(1)}>▶</button>
      </div>
    </main>
  );
}
