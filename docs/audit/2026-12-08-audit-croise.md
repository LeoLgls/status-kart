# Audit croisé — Status Kart, 8 décembre 2026

**Équipe auditrice :** Pan ! Mauvaise réponse. **Révision :** [`2bf64ac`][revision], branche `main`.

**Périmètre :** front de production servi par Express, API, stockage SQLite, échanges avec Full-Stack Quest et CI. La [fiche surface](../securite.md) a servi de grille de départ. Le manifeste ne déclare qu'une URL locale et aucun staging n'a été identifié : vérifications sur le dépôt et sur `127.0.0.1`, avec les doubles de test du projet. TLS, configuration du proxy et comportement du vrai hub non vérifiés.

## Cartographie

- **Public :** document et fichiers statiques du jeu, lancement depuis le hub, `GET /fsq-manifest.json`.
- **API privée :** session et parties. L'authentification arrive par cookie `fsq_token` ou Bearer ; l'autorisation sur une partie repose sur l'identité du joueur du hub.
- **Sortant :** seul Express appelle le hub (`GET /api/v1/me`, `POST /api/v1/scores`). La clé de jeu reste côté serveur. Les parties et réponses sont stockées dans SQLite. Pas de WebSocket.

## Grille

| Contrôle | Verdict | Éléments vérifiés |
|---|---|---|
| Manifeste public conforme au contrat v1 | Conforme | `npm --prefix apps/api run check:manifest` et lecture HTTP locale. |
| Clé du jeu absente du front livré | Conforme sur le build audité | Aucun motif de clé de jeu ni `X-Game-Key` dans les 4 fichiers texte du build inspectés ; envoi de l'en-tête uniquement dans le client du hub côté serveur. Ce contrôle ne couvre pas l'historique Git. |
| Jeton retiré de l'URL et absent du stockage JS | Conforme | Test de redirection et de cookie `HttpOnly; SameSite=Lax` côté API ; tests front sur `replaceState`, mémoire et absence de stockage persistant. |
| Cookie de session établi après vérification de l'identité | Non conforme | Le lancement web écrit le cookie avant vérification. Voir A-03. |
| Authentification obligatoire, y compris à l'expiration | Non conforme | L'absence de jeton donne bien `401`. Le cache ne borne pas la réutilisation d'une identité à l'expiration du jeton. Voir A-02. |
| Autorisation par propriétaire | Conforme | Tests avec deux joueurs : réponse, pause, reprise et finalisation d'une autre partie donnent `404`. |
| Validation stricte des entrées | Non conforme | Les schémas présents sont stricts, mais certaines entrées non déclarées ne sont pas contrôlées. Voir A-04. |
| Erreurs applicatives contrôlées, sans pile | Conforme sur les cas vérifiés | JSON invalide, volume maximal, méthodes non prévues sur les routes API testées. |
| En-têtes et CSP sur le document de production | Conforme sur les contrôles vérifiés | HTML local : `script-src 'self'`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`. Le test Helmet couvre aussi l'interdiction des frames et des objets ; la politique autorise les styles en ligne. |
| CORS et credentials | Conforme sur la configuration testée | Liste explicite, prévol autorisé pour une origine configurée, aucun `Access-Control-Allow-Origin` pour une origine non listée. |
| Limites de débit et de taille de réponse | Conforme sur une instance | Tests `429`, limite JSON de 16 Ko, retour plafonné à 50 parties. Cela ne borne pas le stockage. |
| Rétention et volume de données persistantes | Non conforme | L'expiration d'une sauvegarde ne purge pas ses données ; pas de plafond de parties par joueur. Voir A-05. |
| Score arbitré par une progression de course côté serveur | Non conforme | Le score est calculé dans le back, mais la progression de la course ne conditionne pas la finalisation. Voir A-01. |
| Sécurité WebSocket | Non applicable | Aucun serveur WebSocket dans le périmètre. |

## Constats et corrections proposées

### A-01 — Intégrité du score : progression de course non vérifiée · Élevée

**Preuve statique.** Dans [`answerQuestion`][answer], les contrôles portent sur l'identifiant, la validité du couloir et l'absence de réponse en double, sans progression de course côté serveur. Dans [`finishRun`][finish], le nombre de bonnes réponses est calculé pour le bilan, mais le score envoyé au hub ne dépend que du temps écoulé ([`scoreFor`][score]). Or la [règle du jeu](../score-et-xp.md) prévoit que les réponses modifient la vitesse et donc le temps de course.

**Impact.** L'API n'établit pas qu'une durée mesurée correspond à une course que les réponses enregistrées permettent de réaliser. L'intégrité du classement et de l'XP est donc en jeu ; aucun résultat n'a été envoyé au vrai hub pendant l'audit.

**Correction.** Contrôler côté serveur les transitions de progression et refuser une finalisation incohérente. Faire dépendre le temps homologué, ou le score, des réponses validées par le serveur. Ajouter des tests métier qui couvrent l'ordre des questions et la cohérence du résultat.

### A-02 — Cache joueur non borné par l'expiration du jeton · Moyenne

**Preuve statique.** [`getCachedPlayer` / `setCachedPlayer` / `requirePlayer`][player-cache] bornent le cache à cinq minutes après la dernière validation, sans tenir compte de l'expiration du jeton. Une entrée présente permet de réutiliser l'identité sans refaire l'appel au hub. Le [contrat v1][hub-expiration] fixe une durée de vie de deux heures et [le contrat de jeu][invalid-token] documente `401` pour un jeton expiré.

**Impact.** Une identité peut continuer d'être utilisée sur les routes de parties jusqu'à l'expiration du cache. Cela ne démontre ni accès à la partie d'un autre joueur ni acceptation d'un score expiré par le hub.

**Correction.** Ne conserver une identité qu'au plus jusqu'à l'expiration du jeton, établie à partir d'une source de confiance ; à défaut, valider auprès du hub. Couvrir le passage de la frontière d'expiration avec une horloge contrôlée et un hub simulé.

### A-03 — Le lancement écrit un cookie avant de valider le jeton · Moyenne

**Preuve statique.** Le [gestionnaire de lancement web][launch] pose `fsq_token` après un contrôle de forme, tandis que [`GET /api/session`][session] consulte le hub avant d'écrire le cookie. Le lancement ne préserve donc pas la session existante quand le nouveau jeton n'est pas valide.

**Impact.** Une navigation de lancement avec un jeton invalide peut remplacer le cookie de session, même si les appels ultérieurs refusent ce jeton. Le navigateur conserve alors une session inutilisable.

**Correction.** Vérifier le jeton auprès du hub avant toute écriture ; nettoyer l'URL dans tous les cas et préserver le cookie existant si la vérification échoue. Marquer les réponses de lancement et de session `Cache-Control: no-store`.

### A-04 — La liste blanche ne couvre pas toutes les entrées · Faible

**Preuve statique.** Les [schémas Zod][schemas] sont stricts pour les deux corps déclarés et la query de `listRuns`. Les routes [`pauseRun`][pause] et [`resumeRun`][resume], par exemple, ne valident ni query ni corps. Le [test de liste blanche][validation-tests] ne couvre que les trois schémas existants, alors que la [fiche surface](../securite.md) annonce une validation des corps et paramètres.

**Impact.** Le back peut ignorer en silence une entrée inattendue : l'appelant croit à tort qu'elle est prise en compte et les écarts avec le contrat passent inaperçus.

**Correction.** Déclarer explicitement la politique des routes sans query ou sans corps, puis poser une validation commune cohérente avec cette politique et la couvrir dans les tests de contrat.

### A-05 — L'expiration masque les sauvegardes sans borner le stockage · Faible

**Preuve statique.** [`saveRun`][save] persiste chaque partie avec ses questions. [`isExpired` et `listRuns`][retention] testent l'âge et limitent la lecture ; [la liste][list] filtre les expirées, mais ces contrôles ne suppriment aucune ligne. La création de parties n'a pas de quota par joueur.

**Impact.** La base peut croître avec le temps, même lorsque les listes restent courtes. L'impact sur un déploiement n'a pas été mesuré.

**Correction.** Fixer une rétention pour les parties terminées et abandonnées, purger les sauvegardes expirées et leurs lignes dépendantes dans une transaction, et limiter les parties ouvertes par joueur.

## Vérifications rejouables

Sur la [révision auditée][revision], avec Node 24, sans jeton ni clé de production :

```bash
npm --prefix apps/api ci
npm --prefix apps/api run typecheck
npm --prefix apps/api test
npm --prefix apps/api run check:manifest
npm --prefix apps/web ci
npm --prefix apps/web run typecheck
npm --prefix apps/web test
npm --prefix apps/web run build
rg --no-ignore -li 'fsq_[A-Za-z0-9_-]{20,}|X-Game-Key' apps/web/dist
```

Résultat local : **49 tests API et 30 tests front réussis**, typage/syntaxe et manifeste valides, build réussi. Le contrôle du bundle n'a retourné aucun fichier correspondant (code de sortie `1` pour `rg` si aucun résultat). La [CI du commit audité][ci] est également verte (`contrat`, `web`, `api`, `contract-tests`). Les preuves des constats pointent vers les lignes de code de la révision auditée.

[revision]: https://github.com/LeoLgls/status-kart/tree/2bf64ac6f28d6532824d8141849403cfbae67071
[ci]: https://github.com/LeoLgls/status-kart/actions/runs/48077137981
[answer]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/app.js#L160-L178
[finish]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/app.js#L180-L205
[score]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/questions.js#L25-L36
[player-cache]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/app.js#L60-L88
[hub-expiration]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/contracts/integration-v1.yaml#L16-L20
[invalid-token]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/contracts/openapi.yaml#L410-L415
[launch]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/app.js#L273-L288
[session]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/app.js#L91-L101
[schemas]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/validation.js#L4-L17
[pause]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/app.js#L213-L223
[resume]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/app.js#L237-L247
[validation-tests]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/test/validation.test.js#L48-L59
[save]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/database.js#L64-L84
[retention]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/database.js#L120-L142
[list]: https://github.com/LeoLgls/status-kart/blob/2bf64ac6f28d6532824d8141849403cfbae67071/apps/api/src/app.js#L225-L234
