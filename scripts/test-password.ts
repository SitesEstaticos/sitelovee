/**
 * Confere uma senha contra os hashes do .env (sem mostrar nada).
 * Uso: npm run test-password   → digite a senha (fica oculta)
 */
import { env } from '../server/env';
import { verifyPassword } from '../server/lib/security';
import { askHidden } from './prompt';

const password = await askHidden('Senha para testar: ');
if (!password) {
  console.log('Nenhuma senha digitada (o terminal precisa ser interativo).');
  process.exit(1);
}
const [admin, partner] = await Promise.all([
  verifyPassword(password, env.ADMIN_PASSWORD_HASH),
  env.PARTNER_PASSWORD_HASH ? verifyPassword(password, env.PARTNER_PASSWORD_HASH) : Promise.resolve(false),
]);
console.log(
  admin
    ? '✓ Esta é a senha do ADMIN.'
    : partner
      ? '✓ Esta é a senha do AMOR (perfil partner).'
      : '✗ Não confere com nenhum perfil. Para definir de novo: apague a linha do hash no .env e rode npm run setup.',
);
console.log('Lembre: o .env da Vercel precisa ter os MESMOS hashes deste arquivo.');
