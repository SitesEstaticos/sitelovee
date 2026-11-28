/**
 * Configuração inicial: cria/completa o .env local.
 *  - gera SESSION_SECRET, CRON_SECRET e o par de chaves VAPID (push);
 *  - pede as senhas de admin e do amor (entrada oculta) e grava só o HASH.
 * Nunca sobrescreve um valor já preenchido.
 */
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { generateVAPIDKeys } from 'web-push';
import { hashPassword } from '../server/lib/security';

const ENV = '.env';
if (!existsSync(ENV)) copyFileSync('.env.example', ENV);
let content = readFileSync(ENV, 'utf8');

const get = (k: string) => content.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1]?.trim() ?? '';
const set = (k: string, v: string) => {
  content = new RegExp(`^${k}=`, 'm').test(content) ? content.replace(new RegExp(`^${k}=.*$`, 'm'), () => `${k}=${v}`) : `${content.trimEnd()}\n${k}=${v}\n`;
};
const fillIfEmpty = (k: string, make: () => string) => {
  if (get(k)) return console.log(`  ✓ ${k} já definido`);
  set(k, make());
  console.log(`  + ${k} gerado`);
};

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) return resolve('');
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (ch: string) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.off('data', onData);
        process.stdout.write('\n');
        resolve(value);
      } else if (ch === '\u0003') {
        process.exit(130);
      } else if (ch === '\u007f' || ch === '\b') {
        if (value) {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
        }
      } else {
        value += ch;
        process.stdout.write('•'.repeat(ch.length));
      }
    };
    stdin.on('data', onData);
  });
}

async function askPassword(label: string, optional: boolean): Promise<string | null> {
  for (;;) {
    const p1 = await askHidden(`  Senha ${label}${optional ? ' (Enter para pular)' : ''}: `);
    if (!p1 && optional) return null;
    if (p1.length < 8) {
      console.log('    ✗ use pelo menos 8 caracteres');
      continue;
    }
    const p2 = await askHidden('  Confirme: ');
    if (p1 !== p2) {
      console.log('    ✗ as senhas não conferem');
      continue;
    }
    return hashPassword(p1);
  }
}

console.log('\n🔐 Segredos');
fillIfEmpty('SESSION_SECRET', () => randomBytes(48).toString('base64url'));
fillIfEmpty('CRON_SECRET', () => randomBytes(24).toString('base64url'));

console.log('\n🔔 Notificações push (VAPID)');
if (get('VAPID_PUBLIC_KEY') && get('VAPID_PRIVATE_KEY')) console.log('  ✓ chaves VAPID já definidas');
else {
  const keys = generateVAPIDKeys();
  set('VAPID_PUBLIC_KEY', keys.publicKey);
  set('VAPID_PRIVATE_KEY', keys.privateKey);
  console.log('  + par de chaves VAPID gerado');
}

console.log('\n👤 Perfis');
if (!process.stdin.isTTY) {
  console.log('  (terminal não interativo) gere os hashes com: npm run hash-password -- "senha"');
} else {
  if (get('ADMIN_PASSWORD_HASH')) console.log('  ✓ ADMIN_PASSWORD_HASH já definido');
  else set('ADMIN_PASSWORD_HASH', (await askPassword('do ADMIN', false))!);
  if (get('PARTNER_PASSWORD_HASH')) console.log('  ✓ PARTNER_PASSWORD_HASH já definido');
  else {
    const h = await askPassword('do AMOR (perfil partner)', true);
    if (h) set('PARTNER_PASSWORD_HASH', h);
  }
}

writeFileSync(ENV, content);
console.log(`\n✅ ${ENV} atualizado. Falta preencher Supabase e Cloudinary (veja o README).\n`);
