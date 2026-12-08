// Les trois écrans du niveau 1. Seul l'écran affiché est local ; les réponses de l'API restent dans le
// cache de requêtes (src/api/queries.ts).
import { useState } from 'react';
import type { Run } from './api/client';
import { useFinish } from './api/queries';
import { Course } from './screens/Course';
import { Resultats, type Miss } from './screens/Resultats';
import { Titre } from './screens/Titre';

type Screen = { name: 'titre' } | { name: 'course'; run: Run } | { name: 'fin'; run: Run; misses: Miss[] };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'titre' });
  const finish = useFinish();

  if (screen.name === 'course') {
    const { run } = screen;
    return (
      <Course
        key={run.runId}
        run={run}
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
  return <Titre onStart={(run) => setScreen({ name: 'course', run })} />;
}
