import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

const parseOrigin = (value, setting, allowUrlPath = false) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${setting} contient une URL invalide`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || (!allowUrlPath && (url.pathname !== '/' || url.search || url.hash))) {
    throw new Error(`${setting} doit contenir uniquement des origines HTTP(S)`);
  }
  return url.origin;
};

export function allowedOrigins() {
  const configured = process.env.ALLOWED_ORIGINS?.trim();
  const values = configured
    ? configured.split(',').map((origin) => origin.trim())
    : ['http://localhost:4000', 'http://localhost:5173'];
  const origins = new Set();

  for (const value of values) {
    if (!value) throw new Error('ALLOWED_ORIGINS contient une origine vide');
    origins.add(parseOrigin(value, 'ALLOWED_ORIGINS'));
  }

  if (!configured && process.env.PUBLIC_URL) {
    origins.add(parseOrigin(process.env.PUBLIC_URL, 'PUBLIC_URL', true));
  }

  return [...origins];
}

export function applySecurity(app) {
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
  }));

  const whitelist = new Set(allowedOrigins());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || whitelist.has(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  }));

  const rawLimit = process.env.RATE_LIMIT_MAX;
  const limit = rawLimit === undefined ? 120 : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw new Error('RATE_LIMIT_MAX doit être un entier positif');
  }

  app.use('/api', rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Trop de requêtes : réessaie dans une minute' } },
  }));
}
