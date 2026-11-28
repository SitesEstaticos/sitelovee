/**
 * Confere o .env SEM imprimir segredos: formato das chaves, tipo da chave do Supabase,
 * e se as credenciais do Cloudinary são aceitas. Uso: npm run check:env
 */
import { env } from '../server/env';

const ok = (label: string, cond: boolean, okMsg = 'ok', badMsg = 'verifique') =>
  console.log(`  ${cond ? '✓' : '✗'} ${label.padEnd(30)} ${cond ? okMsg : badMsg}`);

function supabaseKeyKind(k: string): { kind: string; ref: string | null } {
  if (k.startsWith('sb_secret_')) return { kind: 'service_role', ref: null };
  if (k.startsWith('sb_publishable_')) return { kind: 'anon', ref: null };
  try {
    const p = JSON.parse(Buffer.from(k.split('.')[1] ?? '', 'base64url').toString()) as { role?: string; ref?: string };
    return { kind: p.role ?? 'desconhecido', ref: p.ref ?? null };
  } catch {
    return { kind: 'desconhecido', ref: null };
  }
}

console.log('\nSupabase');
const projectRef = new URL(env.SUPABASE_URL).hostname.split('.')[0] ?? '';
ok('SUPABASE_URL', /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(env.SUPABASE_URL));
const key = supabaseKeyKind(env.SUPABASE_SERVICE_ROLE_KEY);
ok('SUPABASE_SERVICE_ROLE_KEY', key.kind === 'service_role', 'é a service_role', `é a chave "${key.kind}" — use a service_role`);
if (key.ref) ok('chave e URL do mesmo projeto', key.ref === projectRef);

console.log('\nPerfis e sessão');
ok('SESSION_SECRET', env.SESSION_SECRET.length >= 32, `${env.SESSION_SECRET.length} caracteres`);
ok('ADMIN_PASSWORD_HASH', Boolean(env.ADMIN_PASSWORD_HASH), 'hash scrypt');
ok('PARTNER_PASSWORD_HASH', Boolean(env.PARTNER_PASSWORD_HASH), 'hash scrypt', 'vazio (perfil do amor desativado)');
ok('senhas admin ≠ amor', env.ADMIN_PASSWORD_HASH !== env.PARTNER_PASSWORD_HASH);

console.log('\nCloudinary');
ok('CLOUDINARY_FOLDER', true, env.CLOUDINARY_FOLDER);
try {
  const auth = Buffer.from(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`).toString('base64');
  const r = await fetch(`https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/usage`, { headers: { Authorization: `Basic ${auth}` } });
  ok('cloud name + api key + secret', r.ok, 'aceitos pelo Cloudinary', `recusados (HTTP ${r.status})`);
} catch (e) {
  ok('cloud name + api key + secret', false, '', `sem conexão: ${String(e)}`);
}

console.log('\nNotificações');
ok('VAPID_PUBLIC/PRIVATE_KEY', env.pushEnabled && /^[A-Za-z0-9_-]{80,90}$/.test(env.VAPID_PUBLIC_KEY ?? ''));
ok('VAPID_SUBJECT', !env.VAPID_SUBJECT.includes('exemplo.com'), env.VAPID_SUBJECT, `ainda é o exemplo (${env.VAPID_SUBJECT}) — coloque seu e-mail`);
ok('CRON_SECRET', Boolean(env.CRON_SECRET));

console.log('\nServidor');
ok('APP_URL', env.appUrl.startsWith('https://'), env.appUrl, `${env.appUrl} (ok para dev; em produção use a URL https do site)`);
ok('TRUST_PROXY', env.TRUST_PROXY >= 1, String(env.TRUST_PROXY), '0 (ok para dev; na Vercel use 1)');
console.log(`    SITE_PRIVATE=${env.SITE_PRIVATE} · TIMEZONE=${env.TIMEZONE} · NOTIFY_HOUR=${env.NOTIFY_HOUR}\n`);
