// Schémas de validation en liste blanche (zod) et lecture/écriture du cookie HttpOnly fsq_token.
import { z } from 'zod';

export const startRunBody = z.object({
  level: z.number().int().min(1).max(1),
}).strict();

export const answerBody = z.object({
  questionId: z.string().regex(/^q_[1-6]$/),
  lane: z.number().int().min(0).max(2),
}).strict();

export const listRunsQuery = z.object({
  status: z.enum(['in_progress', 'paused', 'finished']).optional(),
}).strict();

export const runIdSchema = z.string().regex(/^r_[0-9a-f]{6}$/);

export const TOKEN_COOKIE_NAME = 'fsq_token';
const TOKEN_MAX_AGE_SECONDS = 2 * 60 * 60; // 2 h, durée d'un jeton du hub

export function parseCookieToken(cookieHeader) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name !== TOKEN_COOKIE_NAME) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      const value = decodeURIComponent(raw);
      return /^\S+$/.test(value) ? value : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function formatTokenCookie(token, secure = false) {
  const parts = [
    `${TOKEN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/api',
    `Max-Age=${TOKEN_MAX_AGE_SECONDS}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
