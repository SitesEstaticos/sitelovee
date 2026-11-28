import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { Role } from '../../shared/types';

/* ────────────────────────────────────────────────────────────────────────────
 * Senhas — scrypt (memory-hard) com sal aleatório.
 * Formato: scrypt:<log2N>:<r>:<p>:<salt base64url>:<hash base64url>
 * (sem "$" para não sofrer expansão em arquivos .env)
 * ──────────────────────────────────────────────────────────────────────────── */

const KEY_LEN = 32;

function scrypt(password: string, salt: Buffer, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, KEY_LEN, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

const scryptOpts = (log2N: number, r: number, p: number): ScryptOptions => ({
  N: 2 ** log2N,
  r,
  p,
  maxmem: 128 * r * 2 ** log2N * 2,
});

export async function hashPassword(password: string, log2N = 15, r = 8, p = 1): Promise<string> {
  if (password.length < 8) throw new Error('A senha deve ter pelo menos 8 caracteres.');
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, scryptOpts(log2N, r, p));
  return ['scrypt', log2N, r, p, salt.toString('base64url'), key.toString('base64url')].join(':');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(hashB64, 'base64url');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64url'), scryptOpts(+n, +r, +p));
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Sessões — token sem estado assinado com HMAC-SHA256, entregue em cookie
 * HttpOnly + SameSite=Strict. Inclui uma "impressão" do hash da senha do perfil:
 * trocar a senha invalida imediatamente todas as sessões daquele perfil.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface SessionClaims {
  r: Exclude<Role, 'guest'>;
  /** fingerprint do hash de senha vigente */
  k: string;
  iat: number;
  exp: number;
}

export const fingerprint = (passwordHash: string) =>
  createHash('sha256').update(passwordHash).digest('base64url').slice(0, 16);

const hmac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest();

export function signSession(claims: SessionClaims, secret: string): string {
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${hmac(secret, body).toString('base64url')}`;
}

export function verifySession(token: string | undefined, secret: string, now = Date.now()): SessionClaims | null {
  if (!token || token.length > 1024) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = hmac(secret, body);
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionClaims;
    if ((claims.r !== 'admin' && claims.r !== 'partner') || typeof claims.exp !== 'number') return null;
    if (claims.exp * 1000 <= now) return null;
    return claims;
  } catch {
    return null;
  }
}

/** Comparação de strings em tempo constante (para tokens/segredos). */
export function safeEqual(a: string, b: string): boolean {
  const ba = createHash('sha256').update(a).digest();
  const bb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ba, bb);
}
