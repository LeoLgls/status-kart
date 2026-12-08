// Les trois écrans du niveau 1. Seul l'écran affiché est local ; les réponses de l'API restent dans le
// cache de requêtes (src/api/queries.ts).
import { useState } from 'react';
import type { AnsweredQuestion, Run } from './api/client';
import { useFinish, useResumeRun } from './api/queries';
import { Course } from './screens/Course';
import { Resultats, type Miss } from './screens/Resultats';
import { Titre } from './screens/Titre';

type Resumed = { answers: AnsweredQuestion[]; elapsedMs: number };
type Screen = { name: 'titre' } | { name: 'course'; run: Run; resumed?: Resumed } | { name: 'fin'; run: Run; misses: Miss[] };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'titre' });
  const finish = useFinish();
  const resume = useResumeRun();

  if (screen.name === 'course') {
    const { run, resumed } = screen;
    return (
      <Course
        key={run.runId}
        run={run}
        resumed={resumed}
        onArrive={() => finish.mutate(run.runId)}
        onDone={(misses) => setScreen({ name: 'fin', run, misses })}
        onPaused={() => setScreen({ name: 'titre' })}
      />
    );
  }
  if (screen.name === 'fin') {
    return (
      <Resultats finish={finish} runId={screen.run.runId} circuit={screen.run.circuit} misses={screen.misses}
        onReplay={() => { finish.reset(); setScreen({ name: 'titre' }); }} />
    );
  }
  return (
    <Titre
      onStart={(run) => setScreen({ name: 'course', run })}
      onResume={(runId) => resume.mutate(runId, {
        onSuccess: (r) => setScreen({ name: 'course', run: r, resumed: { answers: r.answers, elapsedMs: r.elapsedMs } }),
      })}
      resuming={resume.isPending}
      resumeError={resume.error}
    />
  );
}
