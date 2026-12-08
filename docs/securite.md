# Sécurité et surface d'attaque — Status Kart

Fiche de surface destinée à l'audit du 8 décembre 2026.

## 1. Routes HTTP exposées

Le serveur Express (`apps/api`) sert le front compilé (`apps/web/dist`) et l'API sur la même origine.

| Méthode | Chemin | Authentification | Validation | Autorisation |
|---|---|---|---|---|
| `GET` | `/fsq-manifest.json` | Publique (lu par le hub) | Manifeste validé contre `contracts/integration-v1.yaml` | — |
| `GET` | `/*` hors `/api/*` | Publique ; `?fsq_token=...` est déplacé dans un cookie `HttpOnly`, puis l'URL est nettoyée par redirection | Jeton sans espace | — |
| `GET` | `/api/session` | `Authorization: Bearer` ou cookie `fsq_token` | Aucune donnée fournie par le client | Jeton vérifié par le hub |
| `GET` | `/api/runs` | Bearer ou cookie `fsq_token` | `status` optionnel : `in_progress`, `paused` ou `finished` ; liste plafonnée à 50 parties | Filtrée sur le joueur authentifié |
| `POST` | `/api/runs` | Bearer ou cookie `fsq_token` | `{ "level": 1 }`, schéma Zod strict | Partie associée au joueur authentifié |
| `POST` | `/api/runs/:runId/answers` | Bearer ou cookie `fsq_token` | `runId` et corps stricts (`questionId`, `lane`) | Le propriétaire de la partie est vérifié |
| `POST` | `/api/runs/:runId/pause` | Bearer ou cookie `fsq_token` | `runId` validé | Le propriétaire de la partie est vérifié |
| `POST` | `/api/runs/:runId/resume` | Bearer ou cookie `fsq_token` | `runId` validé | Le propriétaire de la partie est vérifié |
| `POST` | `/api/runs/:runId/finish` | Bearer ou cookie `fsq_token` | `runId` validé ; score calculé par le serveur | Le propriétaire de la partie est vérifié |

Les corps et paramètres acceptés par l'API sont validés en liste blanche avec Zod. Une méthode non prévue sur une route API reconnue renvoie `405` avec `Allow`. Les corps JSON invalides ou supérieurs à 16 ko renvoient une erreur JSON sans pile.

## 2. Réseau et sockets

Les échanges applicatifs utilisent HTTP/JSON. Aucun WebSocket n'est exposé. CORS est configuré pour les méthodes `GET` et `POST`, les en-têtes `Authorization` et `Content-Type`, et les requêtes avec credentials.

## 3. Variables d'environnement

Les variables sont lues côté serveur. Les fichiers `.env` locaux ne doivent pas être commités.

| Variable | Rôle | Défaut |
|---|---|---|
| `FSQ_GAME_KEY` | Clé secrète transmise au hub dans `X-Game-Key` pour un score | Vide ; configurer côté serveur |
| `HUB_URL` | Adresse du hub | `http://localhost:4010` |
| `HUB_TIMEOUT_MS` | Délai maximal d'appel au hub, en ms | `10000` |
| `PORT` | Port HTTP de l'API | `4000` |
| `PUBLIC_URL` | URL publique du jeu et origine ajoutée aux origines CORS par défaut | URL de `apps/api/fsq-manifest.json` |
| `ALLOWED_ORIGINS` | Liste CORS d'origines séparées par des virgules ; si renseignée, remplace la liste par défaut | `http://localhost:4000,http://localhost:5173` (+ origine de `PUBLIC_URL`) |
| `RATE_LIMIT_MAX` | Requêtes par minute et par adresse IP sur `/api/*` | `120` |
| `DATABASE_PATH` | Fichier de la base SQLite | `apps/api/data/status-kart.sqlite` |
| `WEB_DIST` | Dossier des fichiers statiques du front | `apps/web/dist` |

Seules des origines HTTP(S) sans chemin, identifiants, paramètres ou fragment sont acceptées dans `ALLOWED_ORIGINS`. Une configuration invalide fait échouer le démarrage. N'utilisez jamais `*` comme origine autorisée.

Côté front, `VITE_PAUSE` est une option de build (`1` active le menu pause). Aucun secret ne doit être placé dans une variable `VITE_*`, car ces variables sont intégrées au bundle navigateur.

## 4. Protections en place et limites

- **Secrets** : `FSQ_GAME_KEY` reste côté serveur et n'est pas injectée dans le front. La CI vérifie son absence dans le bundle produit.
- **Jeton joueur (`fsq_token`)** : retiré de l'URL à l'arrivée, puis transmis dans un cookie `HttpOnly; SameSite=Lax; Path=/api; Max-Age=7200` (avec `Secure` en HTTPS). Le front ne le conserve pas dans `localStorage` ou `sessionStorage`. Le cache joueur est borné et indexé par le hash SHA-256 du jeton.
- **Helmet** : `Content-Security-Policy` limite les ressources aux origines nécessaires (`'self'`, Google Fonts pour styles/polices), bloque les objets et l'intégration en frame ; `Referrer-Policy: no-referrer` et `X-Content-Type-Options: nosniff` sont activés. `X-Powered-By` est désactivé.
- **CORS** : origines autorisées explicitement configurées ; les autres réponses ne reçoivent pas `Access-Control-Allow-Origin`. CORS est une politique appliquée par les navigateurs, pas un mécanisme d'authentification ou de contrôle d'accès au serveur.
- **Limite de débit** : `120` requêtes par minute et par IP sous `/api/*`, réponse `429 RATE_LIMITED`. Le stockage par défaut est en mémoire et par processus ; un déploiement multi-instance doit configurer un store partagé. Derrière un proxy, ne configurez `trust proxy` qu'avec les adresses de proxy réellement fiables afin que l'adresse IP utilisée par la limite soit correcte.
- **Limites de requêtes** : JSON limité à 16 ko et liste de parties plafonnée à 50.
- **Erreurs et logique de jeu** : les réponses d'erreur ne contiennent pas de pile ; les réponses correctes et le calcul du score restent côté serveur.

## 5. Vérifications rapides pour l'audit

```bash
# Aucun motif de clé de jeu dans l'historique Git
git log --all -G "fsq_[A-Za-z0-9_-]{20,}" --oneline

# Aucun motif de clé de jeu dans le bundle web
cd apps/web && npm run build && ! grep -rE "fsq_[A-Za-z0-9_-]{30,}" dist

# Tests et vérification syntaxique du back
cd apps/api && npm run typecheck && npm test
```
