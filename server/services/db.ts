import { createClient, type PostgrestError } from '@supabase/supabase-js';
import type { Autor, EventoAgenda, Recadinho, Role, SiteConfig } from '../../shared/types';
import { env } from '../env';
import { HttpError } from '../lib/http';

/**
 * Acesso ao banco SOMENTE pelo servidor, com a service_role key.
 * O navegador não recebe nenhuma chave do Supabase; o RLS fica fechado para anon.
 */
const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { headers: { 'x-application-name': 'site-romantico-server' } },
});

type Result<T> = { data: T | null; error: PostgrestError | null };

/** Resultado obrigatório (listas, insert/update com .single()). */
function check<T>(r: Result<T>, what: string): T {
  const data = checkMaybe(r, what);
  if (data === null) throw new HttpError(502, `Resposta vazia do banco (${what})`);
  return data;
}

/** Resultado que pode legitimamente não existir (.maybeSingle()). */
function checkMaybe<T>(r: Result<T>, what: string): T | null {
  if (r.error) {
    console.error(`[db] ${what}:`, r.error.message);
    throw new HttpError(502, `Falha ao acessar o banco (${what})`);
  }
  return r.data;
}

/* ── Config ─────────────────────────────────────────────────────────────── */

const CONFIG_COLS = 'nome_casal, inicio_relacionamento, ultima_vez_vistos, proximo_encontro, mensagem_surpresa';

export async function getConfig(): Promise<SiteConfig> {
  const data = checkMaybe(await supabase.from('config').select(CONFIG_COLS).eq('id', 1).maybeSingle(), 'config');
  return (
    data ?? {
      nome_casal: 'Nosso Amor',
      inicio_relacionamento: new Date().toISOString().slice(0, 10),
      ultima_vez_vistos: new Date().toISOString().slice(0, 10),
      proximo_encontro: new Date().toISOString().slice(0, 10),
      mensagem_surpresa: null,
    }
  );
}

export async function updateConfig(patch: Partial<SiteConfig>): Promise<SiteConfig> {
  return check(
    await supabase
      .from('config')
      .upsert({ id: 1, ...patch, updated_at: new Date().toISOString() })
      .select(CONFIG_COLS)
      .single(),
    'salvar config',
  );
}

/* ── Recadinhos ─────────────────────────────────────────────────────────── */

const MSG_COLS = 'id, autor, mensagem, aprovado, criado_em';

export async function listMessages(opts: { onlyApproved: boolean; limit?: number }): Promise<Recadinho[]> {
  let q = supabase.from('recadinhos').select(MSG_COLS).order('criado_em', { ascending: false }).limit(opts.limit ?? 200);
  if (opts.onlyApproved) q = q.eq('aprovado', true);
  return check(await q, 'recadinhos');
}

export async function insertMessage(autor: Autor, mensagem: string, aprovado: boolean): Promise<Recadinho> {
  return check(await supabase.from('recadinhos').insert({ autor, mensagem, aprovado }).select(MSG_COLS).single(), 'inserir recadinho');
}

export async function setMessageApproved(id: number, aprovado: boolean): Promise<Recadinho | null> {
  return checkMaybe(await supabase.from('recadinhos').update({ aprovado }).eq('id', id).select(MSG_COLS).maybeSingle(), 'aprovar recadinho');
}

export async function deleteMessage(id: number): Promise<boolean> {
  const data = check(await supabase.from('recadinhos').delete().eq('id', id).select('id'), 'excluir recadinho');
  return data.length > 0;
}

/* ── Fotos ──────────────────────────────────────────────────────────────── */

export interface FotoRow {
  id: number;
  url: string;
  public_id: string | null;
  legenda: string | null;
  width: number | null;
  height: number | null;
  criado_em: string;
}
const FOTO_COLS = 'id, url, public_id, legenda, width, height, criado_em';

export async function listPhotos(offset: number, limit: number): Promise<{ rows: FotoRow[]; total: number }> {
  const r = await supabase
    .from('fotos')
    .select(FOTO_COLS, { count: 'exact' })
    .order('criado_em', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + limit - 1);
  const rows = check(r, 'fotos');
  return { rows, total: r.count ?? rows.length };
}

export async function insertPhotos(
  rows: { url: string; public_id: string; width: number; height: number; bytes: number; format: string }[],
): Promise<FotoRow[]> {
  return check(await supabase.from('fotos').insert(rows).select(FOTO_COLS), 'registrar fotos');
}

export async function getPhotosByIds(ids: number[]): Promise<FotoRow[]> {
  return check(await supabase.from('fotos').select(FOTO_COLS).in('id', ids), 'buscar fotos');
}

export async function deletePhotos(ids: number[]): Promise<number> {
  return check(await supabase.from('fotos').delete().in('id', ids).select('id'), 'excluir fotos').length;
}

export async function updatePhotoCaption(id: number, legenda: string | null): Promise<boolean> {
  return check(await supabase.from('fotos').update({ legenda }).eq('id', id).select('id'), 'legenda').length > 0;
}

/* ── Agenda ─────────────────────────────────────────────────────────────── */

const AGENDA_COLS = 'id, titulo, data, mensagem';

export async function listAgenda(): Promise<EventoAgenda[]> {
  return check(await supabase.from('agenda').select(AGENDA_COLS).order('data', { ascending: true }), 'agenda');
}

export async function listAgendaOn(date: string): Promise<EventoAgenda[]> {
  return check(await supabase.from('agenda').select(AGENDA_COLS).eq('data', date), 'agenda do dia');
}

export async function insertAgenda(e: Omit<EventoAgenda, 'id'>): Promise<EventoAgenda> {
  return check(await supabase.from('agenda').insert(e).select(AGENDA_COLS).single(), 'inserir evento');
}

export async function deleteAgenda(id: number): Promise<boolean> {
  return check(await supabase.from('agenda').delete().eq('id', id).select('id'), 'excluir evento').length > 0;
}

/* ── Push subscriptions ─────────────────────────────────────────────────── */

export interface PushRow {
  endpoint: string;
  p256dh: string;
  auth: string;
  role: Role;
}

export async function upsertSubscription(s: PushRow & { user_agent: string | null }) {
  check(
    await supabase.from('push_subscriptions').upsert({ ...s, last_seen_at: new Date().toISOString() }, { onConflict: 'endpoint' }),
    'salvar inscrição push',
  );
}

export async function deleteSubscription(endpoint: string) {
  check(await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint), 'remover inscrição push');
}

export async function listSubscriptions(roles: Role[]): Promise<PushRow[]> {
  return check(await supabase.from('push_subscriptions').select('endpoint, p256dh, auth, role').in('role', roles), 'inscrições push');
}

/* ── Idempotência de notificações agendadas ─────────────────────────────── */

/** Retorna true se esta chave ainda não tinha sido usada (e a reserva). */
export async function claimNotificationKey(chave: string): Promise<boolean> {
  const data = check(
    await supabase.from('notificacoes_enviadas').upsert({ chave }, { onConflict: 'chave', ignoreDuplicates: true }).select('chave'),
    'reservar notificação',
  );
  return data.length > 0;
}

/* ── Backup ─────────────────────────────────────────────────────────────── */

export async function dumpAll() {
  const [config, recadinhos, fotos, agenda] = await Promise.all([
    getConfig(),
    supabase.from('recadinhos').select('autor, mensagem, aprovado, criado_em').order('criado_em'),
    supabase.from('fotos').select('url, public_id, legenda, criado_em').order('criado_em'),
    supabase.from('agenda').select('titulo, data, mensagem').order('data'),
  ]);
  return {
    config,
    recadinhos: check(recadinhos, 'backup recadinhos'),
    fotos: check(fotos, 'backup fotos'),
    agenda: check(agenda, 'backup agenda'),
  };
}

export async function bulkInsert(table: 'recadinhos' | 'fotos' | 'agenda', rows: object[]) {
  for (let i = 0; i < rows.length; i += 500) {
    check(await supabase.from(table).insert(rows.slice(i, i + 500)), `importar ${table}`);
  }
}
