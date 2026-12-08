# Architecture

![Schéma front / back / hub](architecture.png)

Le front parle uniquement au back, et seul le back appelle le hub. Le back sert aussi les fichiers
du front, donc tout est sur la même origine.

## Trajet du fsq_token

1. Le hub lance le jeu avec `?fsq_token=<JWT>` dans l'URL.
2. En production, le back pose un cookie `HttpOnly` et redirige vers l'URL sans jeton.
3. En développement Vite, le front retire le jeton de l'URL et l'envoie en `Authorization: Bearer` ;
   le back pose le cookie lors de `GET /api/session`.
4. Les requêtes front utilisent le cookie de même origine ; le jeton n'est pas écrit dans
   `sessionStorage` ni `localStorage`. La politique `no-referrer` empêche son envoi comme référent.
5. Le back appelle `GET /api/v1/me` pour savoir qui joue et transmet le jeton au hub avec le score.

Le jeton expire au bout de 2 h. Si le hub répond 401, le joueur doit relancer le jeu depuis le hub.

## X-Game-Key

La clé reste sur le serveur, dans la variable d'environnement `FSQ_GAME_KEY`. Elle sert seulement
pour `POST /api/v1/scores`. Le fichier `.env` n'est pas commité.

## Calcul du score

Le back corrige les réponses et calcule le score lui-même. Le front reçoit les questions sans les
réponses, ce qui empêche d'envoyer un faux score depuis la console du navigateur.

## Routes du back

| Route | Rôle |
|---|---|
| `GET /fsq-manifest.json` | manifeste lu par le hub |
| `GET /api/session` | vérifie le jeton et renvoie le pseudo |
| `POST /api/runs` | démarre un niveau |
| `POST /api/runs/:id/answers` | corrige un couloir |
| `POST /api/runs/:id/finish` | calcule le score et l'envoie au hub |
