import { describe, expect, it } from 'vitest';
import { fingerprint, hashPassword, safeEqual, signSession, verifyPassword, verifySession, type SessionClaims } from '../server/lib/security';

const SECRET = 'x'.repeat(48);
const now = () => Math.floor(Date.now() / 1000);
const claims = (over: Partial<SessionClaims> = {}): SessionClaims => ({ r: 'admin', k: 'abc', iat: now(), exp: now() + 3600, ...over });

describe('senhas (scrypt)', () => {
  it('gera hash no formato esperado e verifica a senha correta', async () => {
    const hash = await hashPassword('minha senha forte', 12);
    expect(hash).toMatch(/^scrypt:12:8:1:[\w-]+:[\w-]+$/);
    expect(await verifyPassword('minha senha forte', hash)).toBe(true);
  });

  it('rejeita senha errada', async () => {
    const hash = await hashPassword('minha senha forte', 12);
    expect(await verifyPassword('minha senha fraca', hash)).toBe(false);
  });

  it('usa sal aleatório (hashes diferentes para a mesma senha)', async () => {
    expect(await hashPassword('mesma-senha-123', 12)).not.toBe(await hashPassword('mesma-senha-123', 12));
  });

  it('recusa senhas curtas e hashes malformados', async () => {
    await expect(hashPassword('curta')).rejects.toThrow();
    expect(await verifyPassword('qualquer', 'md5:abc')).toBe(false);
    expect(await verifyPassword('qualquer', '')).toBe(false);
  });
});

describe('sessões (HMAC)', () => {
  it('assina e verifica um token válido', () => {
    const c = claims();
    expect(verifySession(signSession(c, SECRET), SECRET)).toEqual(c);
  });

  it('rejeita token adulterado (troca de perfil)', () => {
    const token = signSession(claims({ r: 'partner' }), SECRET);
    const [, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify(claims({ r: 'admin' }))).toString('base64url');
    expect(verifySession(`${forged}.${sig}`, SECRET)).toBeNull();
  });

  it('rejeita token assinado com outro segredo', () => {
    expect(verifySession(signSession(claims(), SECRET), 'y'.repeat(48))).toBeNull();
  });

  it('rejeita token expirado', () => {
    expect(verifySession(signSession(claims({ exp: now() - 1 }), SECRET), SECRET)).toBeNull();
  });

  it('rejeita lixo e perfis inválidos', () => {
    expect(verifySession(undefined, SECRET)).toBeNull();
    expect(verifySession('abc', SECRET)).toBeNull();
    expect(verifySession('a.b.c', SECRET)).toBeNull();
    expect(verifySession('x'.repeat(5000), SECRET)).toBeNull();
    const guest = signSession({ ...claims(), r: 'guest' as never }, SECRET);
    expect(verifySession(guest, SECRET)).toBeNull();
  });

  it('fingerprint muda quando o hash da senha muda (invalida sessões antigas)', () => {
    expect(fingerprint('scrypt:15:8:1:a:b')).not.toBe(fingerprint('scrypt:15:8:1:a:c'));
  });

  it('safeEqual compara corretamente', () => {
    expect(safeEqual('segredo', 'segredo')).toBe(true);
    expect(safeEqual('segredo', 'segredO')).toBe(false);
    expect(safeEqual('a', 'aa')).toBe(false);
  });
});
