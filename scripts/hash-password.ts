/**
 * Gera o hash scrypt de uma senha para ADMIN_PASSWORD_HASH / PARTNER_PASSWORD_HASH.
 * Uso: npm run hash-password -- "minha senha forte"
 */
import { hashPassword } from '../server/lib/security';

const password = process.argv[2];
if (!password) {
  console.error('Uso: npm run hash-password -- "sua senha"');
  process.exit(1);
}
console.log(await hashPassword(password));
