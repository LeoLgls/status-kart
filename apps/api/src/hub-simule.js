// Hub Full-Stack Quest simulé, conforme à contracts/integration-v1.yaml (utilisé pour les tests de contrat).
import express from 'express';
import { pathToFileURL } from 'node:url';

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });

export function createHubApp({
  validToken = process.env.HUB_VALID_TOKEN ?? 'jeton-de-test',
  validGameKey = process.env.FSQ_GAME_KEY ?? 'cle-de-test',
} = {}) {
  const app = express();
  app.use(express.json());
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      return fail(res, 422, 'VALIDATION_ERROR', 'Corps JSON invalide');
    }
    next(err);
  });

  const requireToken = (req, res, next) => {
    const match = /^Bearer\s+(\S+)$/i.exec((req.get('Authorization') ?? '').trim());
    if (!match || match[1] !== validToken) {
      return fail(res, 401, 'INVALID_TOKEN', 'Le jeton est invalide ou a expiré');
    }
    next();
  };

  const requireGameKey = (req, res, next) => {
    if ((req.get('X-Game-Key') ?? '') !== validGameKey) {
      return fail(res, 403, 'INVALID_GAME_KEY', 'Clé de jeu absente ou invalide pour ce jeu');
    }
    next();
  };

  // GET /api/v1/me (getMe)
  app.get('/api/v1/me', requireToken, (req, res) => {
    res.json({ playerId: 'p_42', pseudo: 'Neo', level: 7 });
  });

  // POST /api/v1/scores (postScore)
  app.post('/api/v1/scores', requireToken, requireGameKey, (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return fail(res, 422, 'VALIDATION_ERROR', 'Corps JSON objet attendu');
    }
    const { gameId, level, score, durationMs, ...rest } = req.body;
    const okDuration = durationMs === undefined || (Number.isInteger(durationMs) && durationMs >= 0);
    if (
      Object.keys(rest).length
      || typeof gameId !== 'string'
      || !Number.isInteger(level) || level < 1
      || !Number.isInteger(score) || score < 0
      || !okDuration
    ) {
      return fail(res, 422, 'VALIDATION_ERROR', 'gameId, level (>= 1) et score (>= 0) attendus');
    }
    res.status(201).json({ accepted: true, xpGained: 120 });
  });

  const methodNotAllowed = (methods) => (req, res) =>
    res.set('Allow', methods).status(405).json({ error: { code: 'METHOD_NOT_ALLOWED', message: `Méthode autorisée : ${methods}` } });
  app.all('/api/v1/me', methodNotAllowed('GET'));
  app.all('/api/v1/scores', methodNotAllowed('POST'));

  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.HUB_PORT ?? 4010);
  createHubApp().listen(port, () => console.log(`Hub simulé sur http://localhost:${port}`));
}
