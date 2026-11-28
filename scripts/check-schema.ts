/** Diagnóstico só de leitura: quais tabelas/colunas da v2 existem no Supabase. */
import { createClient } from '@supabase/supabase-js';
import { env } from '../server/env';

const s = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const checks: [string, string][] = [
  ['config', 'id'], ['recadinhos', 'id'], ['fotos', 'id'],
  ['fotos', 'public_id'], ['agenda', 'id'], ['push_subscriptions', 'id'], ['notificacoes_enviadas', 'chave'],
  ['surpresas', 'para'], ['surpresas', 'revelar_em'], ['surpresas', 'aberta_em'],
];
for (const [t, c] of checks) {
  const r = await s.from(t).select(c).limit(1);
  console.log(`${t}.${c}`.padEnd(32), r.error ? `FALTA — ${r.error.message}` : 'ok');
}
