# ADR 0004 : pause et reprise d'une partie

Statut : proposée

## Contexte

Changement de spec du 7 décembre (fiche 2) : les joueurs abandonnent quand ils sont interrompus. Ils
doivent pouvoir mettre une partie en pause et la reprendre plus tard, sur le même appareil ou un
autre. Une sauvegarde expire au bout de 24 h. Le score ne part au hub qu'à la fin réelle de la
partie, sans changement du contrat d'intégration v1. Le front actuel ne doit pas casser pendant que
le back migre.

## Décision

- **Contrat v0.2, additif seulement** (PR #39) : trois opérations nouvelles (`pauseRun`, `listRuns`,
  `resumeRun`), un état de partie (`in_progress`, `paused`, `finished`) et quatre codes d'erreur.
  Aucune opération existante ne change de forme.
- **Une partie appartient au joueur**, plus au jeton : le back demande au hub qui joue
  (`GET /api/v1/me`, une fois par jeton) et range la partie sous ce `playerId`. C'est ce qui permet
  de la reprendre depuis un autre appareil, avec un autre jeton.
- **Le back sert l'ancien et le nouveau** : une partie créée avant la v0.2 (sans joueur) reste liée
  à son jeton et se termine normalement, sans pause. Le journal du back dit, partie par partie, quel
  comportement est utilisé (`[parties] r_… : ancienne partie (v0.1…)` ou `… (v0.2…)`).
- **Le back ne compte que le temps de jeu** : temps cumulé jusqu'à la pause, plus la tranche en cours.
  À la reprise, le chrono repart après le compte à rebours du front.
- **La sauvegarde vit 24 h** à partir de la pause ; ensuite `listRuns` ne la montre plus et
  `resumeRun` répond 410 `RUN_EXPIRED`.
- **Le front bascule derrière un flag** : `VITE_PAUSE=1` affiche le bouton Pause et les parties en
  pause. On l'allume d'abord contre les mocks, puis contre le vrai back une fois ses PR fusionnées.
  Sans le flag, le front est celui d'avant.

## Ce qu'on perd

- **Un appel au hub de plus** par jeton (`/api/v1/me` au démarrage) : un peu de latence au premier
  niveau, et une part de la limite de 60 requêtes par minute.
- **Les parties d'avant la v0.2 ne peuvent pas être mises en pause** : elles n'ont pas de joueur.
- **Une sauvegarde de plus de 24 h est perdue** : le joueur recommence le niveau.
- **Pas de pause entre le verrouillage du couloir et le verdict** : la réponse est déjà partie au
  back, la pause attend la barrière suivante.
- **Un flag à retirer** quand la pause sera validée en démo, sinon deux versions du front à tester.
