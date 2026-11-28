import type { CookieOptions, NextFunction, Request, RequestHandler, Response } from 'express';
import { ROLE_RANK, type Role } from '../../shared/types';
import { env } from '../env';
import { HttpError } from '../lib/http';
import { fingerprint, signSession, verifySession, type SessionClaims } from '../lib/security';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      role: Role;
    }
  }
}

export const SESSION_COOKIE = 'sr_session';

const passwordHashFor = (role: SessionClaims['r']) =>
  role === 'admin' ? env.ADMIN_PASSWORD_HASH : env.PARTNER_PASSWORD_HASH;

const cookieOptions = (): CookieOptions => ({
  httpOnly: true, // inacessível a JavaScript → imune a roubo via XSS
  secure: env.httpsOnly, // cookie só trafega por HTTPS quando o site é HTTPS
  sameSite: 'strict', // não é enviado em requisições de outros sites (CSRF)
  path: '/',
  maxAge: env.SESSION_TTL_DAYS * 86_400_000,
});

export function issueSession(res: Response, role: SessionClaims['r']) {
  const hash = passwordHashFor(role);
  if (!hash) throw new HttpError(500, 'Perfil não configurado');
  const now = Math.floor(Date.now() / 1000);
  const token = signSession({ r: role, k: fingerprint(hash), iat: now, exp: now + env.SESSION_TTL_DAYS * 86_400 }, env.SESSION_SECRET);
  res.cookie(SESSION_COOKIE, token, cookieOptions());
}

export function clearSession(res: Response) {
  const { maxAge: _ignored, ...opts } = cookieOptions();
  res.clearCookie(SESSION_COOKIE, opts);
}

/** Lê o cookie e define req.role (guest por padrão). Nunca lança erro. */
export const attachSession: RequestHandler = (req, _res, next) => {
  req.role = 'guest';
  const claims = verifySession(req.cookies?.[SESSION_COOKIE], env.SESSION_SECRET);
  if (claims) {
    const hash = passwordHashFor(claims.r);
    // Senha trocada (ou perfil removido) → sessão antiga deixa de valer.
    if (hash && fingerprint(hash) === claims.k) req.role = claims.r;
  }
  next();
};

/** Exige um perfil mínimo (hierárquico: admin ⊃ partner ⊃ guest). */
export const requireRole =
  (min: Role): RequestHandler =>
  (req, _res, next) => {
    if (ROLE_RANK[req.role] >= ROLE_RANK[min]) return next();
    next(req.role === 'guest' ? new HttpError(401, 'Faça login para continuar') : new HttpError(403, 'Sem permissão'));
  };

/** Conteúdo do site: público, ou restrito a membros quando SITE_PRIVATE=true. */
export const requireSiteAccess: RequestHandler = (req, res, next) =>
  env.SITE_PRIVATE ? requireRole('partner')(req, res, next) : next();

/**
 * Defesa CSRF em profundidade (além do SameSite=Strict):
 * requisições que alteram estado precisam vir da mesma origem.
 */
export function sameOrigin(req: Request, _res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();

  const site = req.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return next(new HttpError(403, 'Origem não permitida'));

  // Compara só o domínio (host): atrás de proxies (Vercel, Render…) o protocolo visto
  // pelo servidor pode ser http mesmo com o site em https.
  const origin = req.get('origin');
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return next(new HttpError(403, 'Origem não permitida'));
    }
    const allowed = new Set([new URL(env.appUrl).host, req.get('host')]);
    if (!allowed.has(originHost)) return next(new HttpError(403, 'Origem não permitida'));
  }
  next();
}
