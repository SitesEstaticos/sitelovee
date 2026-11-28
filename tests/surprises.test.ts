/**
 * Regras de privacidade das surpresas, testadas pela API real (Express) com o banco
 * substituído por uma versão em memória que imita os filtros do Supabase.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SurpresaEnviada, SurpresasResponse } from '../shared/types';

// Ambiente isolado: nada do .env real (banco, push) participa do teste.
Object.assign(process.env, {
  SESSION_SECRET: 's'.repeat(48),
  ADMIN_PASSWORD_HASH: 'scrypt:12:8:1:YWRtaW4:YWRtaW4',
  PARTNER_PASSWORD_HASH: 'scrypt:12:8:1:YW1vcg:YW1vcg',
  SUPABASE_URL: 'https://exemplo.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40),
  CLOUDINARY_CLOUD_NAME: 'teste',
  CLOUDINARY_API_KEY: '123',
  CLOUDINARY_API_SECRET: 'segredo-teste',
  VAPID_PUBLIC_KEY: '',
  VAPID_PRIVATE_KEY: '',
  SITE_PRIVATE: 'false',
  APP_URL: 'http://localhost',
  TIMEZONE: 'America/Sao_Paulo',
});

interface Row {
  id: number;
  de: 'admin' | 'partner';
  para: 'admin' | 'partner';
  titulo: string | null;
  mensagem: string;
  revelar_em: string;
  aberta_em: string | null;
  criado_em: string;
}
const mem = vi.hoisted(() => ({ rows: [] as Row[], seq: 0 }));

vi.mock('../server/services/db', () => {
  const sent = ({ id, titulo, revelar_em, aberta_em, criado_em }: Row) => ({ id, titulo, revelar_em, aberta_em, criado_em });
  return {
    claimNotificationKey: async () => true,
    listSurprisesFor: async (para: string, today: string) =>
      mem.rows.filter((r) => r.para === para && r.revelar_em <= today).map(({ de: _d, para: _p, ...r }) => r),
    listSurprisesFrom: async (de: string) => mem.rows.filter((r) => r.de === de).map(sent),
    insertSurprise: async (s: Omit<Row, 'id' | 'aberta_em' | 'criado_em'>) => {
      const row: Row = { ...s, id: ++mem.seq, aberta_em: null, criado_em: new Date().toISOString() };
      mem.rows.push(row);
      return sent(row);
    },
    markSurpriseOpened: async (id: number, para: string, today: string) => {
      const r = mem.rows.find((x) => x.id === id && x.para === para && x.revelar_em <= today && !x.aberta_em);
      if (!r) return null;
      r.aberta_em = new Date().toISOString();
      return { de: r.de, titulo: r.titulo };
    },
    deleteSurprise: async (id: number, de: string) => {
      const i = mem.rows.findIndex((x) => x.id === id && x.de === de && !x.aberta_em);
      if (i < 0) return false;
      mem.rows.splice(i, 1);
      return true;
    },
  };
});

const { createApp } = await import('../server/app');
const { signSession, fingerprint } = await import('../server/lib/security');
const { localNow } = await import('../server/lib/dates');
const { addDays } = await import('../server/lib/dates');

let server: Server;
let base = '';

const cookieFor = (role: 'admin' | 'partner') => {
  const hash = role === 'admin' ? process.env.ADMIN_PASSWORD_HASH! : process.env.PARTNER_PASSWORD_HASH!;
  const now = Math.floor(Date.now() / 1000);
  return `sr_session=${signSession({ r: role, k: fingerprint(hash), iat: now, exp: now + 3600 }, process.env.SESSION_SECRET!)}`;
};

async function call<T = unknown>(as: 'admin' | 'partner' | 'guest', method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { Origin: base };
  if (as !== 'guest') headers.Cookie = cookieFor(as);
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = res.status === 204 ? null : ((await res.json()) as T);
  return { status: res.status, data: data as T };
}

const today = () => localNow('America/Sao_Paulo').date;

beforeAll(async () => {
  server = createApp({ dev: false }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  mem.rows.length = 0;
});

describe('surpresas direcionadas', () => {
  it('visitante sem login não acessa', async () => {
    expect((await call('guest', 'GET', '/surprises')).status).toBe(401);
    expect((await call('guest', 'POST', '/surprises', { mensagem: 'oi' })).status).toBe(401);
  });

  it('o destinatário é sempre o OUTRO perfil, definido pela sessão', async () => {
    // Mesmo tentando forjar "para"/"de" no corpo, o servidor ignora.
    await call('partner', 'POST', '/surprises', { mensagem: 'para o admin', de: 'admin', para: 'partner' });
    expect(mem.rows[0]).toMatchObject({ de: 'partner', para: 'admin' });
  });

  it('quem envia NÃO vê o conteúdo; só o destinatário lê', async () => {
    const created = await call<SurpresaEnviada>('admin', 'POST', '/surprises', { titulo: 'Oi', mensagem: 'segredo do admin' });
    expect(created.status).toBe(201);
    expect(created.data).not.toHaveProperty('mensagem');

    const sender = await call<SurpresasResponse>('admin', 'GET', '/surprises');
    expect(sender.data.recebidas).toHaveLength(0);
    expect(sender.data.enviadas).toHaveLength(1);
    expect(JSON.stringify(sender.data)).not.toContain('segredo do admin');

    const receiver = await call<SurpresasResponse>('partner', 'GET', '/surprises');
    expect(receiver.data.recebidas.map((s) => s.mensagem)).toEqual(['segredo do admin']);
    expect(receiver.data.enviadas).toHaveLength(0);
  });

  it('ser admin não dá acesso às surpresas feitas para o amor', async () => {
    await call('admin', 'POST', '/surprises', { mensagem: 'para o amor' });
    await call('partner', 'POST', '/surprises', { mensagem: 'para o admin' });
    const admin = await call<SurpresasResponse>('admin', 'GET', '/surprises');
    expect(admin.data.recebidas.map((s) => s.mensagem)).toEqual(['para o admin']);
  });

  it('surpresa agendada só aparece para o destinatário na data de revelação', async () => {
    const amanha = addDays(today(), 1);
    await call('admin', 'POST', '/surprises', { mensagem: 'amanhã', revelar_em: amanha });
    expect((await call<SurpresasResponse>('partner', 'GET', '/surprises')).data.recebidas).toHaveLength(0);
    // e não pode ser aberta antes da hora
    expect((await call('partner', 'POST', `/surprises/${mem.rows[0]!.id}/open`)).status).toBe(204);
    expect(mem.rows[0]!.aberta_em).toBeNull();
  });

  it('rejeita data de revelação no passado', async () => {
    const r = await call('admin', 'POST', '/surprises', { mensagem: 'x', revelar_em: addDays(today(), -1) });
    expect(r.status).toBe(400);
  });

  it('só o destinatário abre; o remetente vê o status "aberta"', async () => {
    await call('admin', 'POST', '/surprises', { mensagem: 'abre aí' });
    const id = mem.rows[0]!.id;
    await call('admin', 'POST', `/surprises/${id}/open`); // remetente tentando abrir
    expect(mem.rows[0]!.aberta_em).toBeNull();
    await call('partner', 'POST', `/surprises/${id}/open`);
    const sender = await call<SurpresasResponse>('admin', 'GET', '/surprises');
    expect(sender.data.enviadas[0]!.aberta_em).not.toBeNull();
  });

  it('só quem enviou cancela, e só antes de ser aberta', async () => {
    await call('admin', 'POST', '/surprises', { mensagem: 'a' });
    const id = mem.rows[0]!.id;
    expect((await call('partner', 'DELETE', `/surprises/${id}`)).status).toBe(404);
    await call('partner', 'POST', `/surprises/${id}/open`);
    expect((await call('admin', 'DELETE', `/surprises/${id}`)).status).toBe(404);
    expect(mem.rows).toHaveLength(1);

    await call('admin', 'POST', '/surprises', { mensagem: 'b' });
    expect((await call('admin', 'DELETE', `/surprises/${mem.rows[1]!.id}`)).status).toBe(204);
  });
});
