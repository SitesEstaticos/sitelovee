import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Autor } from '../../shared/types';
import { HttpError, idParam, notFound, parse, pushOrigin } from '../lib/http';
import { requireRole, requireSiteAccess } from '../middleware/auth';
import * as db from '../services/db';
import { notifyInBackground } from '../services/push';

export const contentRouter = Router();

const isoDate = z.iso.date({ message: 'Data inválida (use AAAA-MM-DD)' });
const text = (max: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} é obrigatório`)
    .max(max, `${label}: máximo de ${max} caracteres`)
    // remove caracteres de controle (mantém quebras de linha)
    .transform((s) => s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ''));

/* ── Configurações ──────────────────────────────────────────────────────── */

contentRouter.get('/config', requireSiteAccess, async (_req, res) => {
  res.set('Cache-Control', 'private, max-age=0, must-revalidate').json(await db.getConfig());
});

const configSchema = z.object({
  nome_casal: text(120, 'Nome do casal'),
  inicio_relacionamento: isoDate,
  ultima_vez_vistos: isoDate,
  proximo_encontro: isoDate,
  mensagem_surpresa: z
    .string()
    .trim()
    .max(1000)
    .nullish()
    .transform((s) => s || null),
});

contentRouter.put('/config', requireRole('admin'), async (req, res) => {
  res.json(await db.updateConfig(parse(configSchema, req.body)));
});

/* ── Recadinhos ─────────────────────────────────────────────────────────── */

contentRouter.get('/messages', requireSiteAccess, async (_req, res) => {
  res.json(await db.listMessages({ onlyApproved: true, limit: 100 }));
});

contentRouter.get('/messages/all', requireRole('admin'), async (_req, res) => {
  res.json(await db.listMessages({ onlyApproved: false, limit: 500 }));
});

// Visitantes: 5 recadinhos por hora por IP. Membros logados não são limitados.
const guestMessageLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 5,
  skip: (req) => req.role !== 'guest',
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Você já enviou vários recadinhos. Tente de novo mais tarde 💌' },
});

contentRouter.post('/messages', requireSiteAccess, guestMessageLimiter, async (req, res) => {
  const { mensagem } = parse(z.object({ mensagem: text(200, 'A mensagem') }), req.body);

  // Perfil define autoria e moderação: admin = "Eu"; amor e visitantes = "Amor".
  const autor: Autor = req.role === 'admin' ? 'Eu' : 'Amor';
  const aprovado = req.role !== 'guest';
  const msg = await db.insertMessage(autor, mensagem, aprovado);
  const from = pushOrigin(req);

  if (aprovado) {
    notifyInBackground('members', { title: `Novo recadinho de ${autor === 'Eu' ? 'quem te ama' : 'Amor'} 💌`, body: mensagem, url: '/#recadinhos', tag: 'recadinho' }, from);
  } else {
    notifyInBackground('admins', { title: 'Recadinho aguardando aprovação', body: mensagem, url: '/admin#recadinhos', tag: 'moderacao' }, from);
  }
  res.status(201).json(msg);
});

contentRouter.patch('/messages/:id', requireRole('admin'), async (req, res) => {
  const id = parse(idParam, req.params.id);
  const { aprovado } = parse(z.object({ aprovado: z.boolean() }), req.body);
  const msg = await db.setMessageApproved(id, aprovado);
  if (!msg) throw notFound('Recadinho não encontrado');
  if (aprovado) notifyInBackground('members', { title: 'Novo recadinho no mural 💌', body: msg.mensagem, url: '/#recadinhos', tag: 'recadinho' });
  res.json(msg);
});

contentRouter.delete('/messages/:id', requireRole('admin'), async (req, res) => {
  if (!(await db.deleteMessage(parse(idParam, req.params.id)))) throw notFound('Recadinho não encontrado');
  res.status(204).end();
});

/* ── Agenda ─────────────────────────────────────────────────────────────── */

contentRouter.get('/agenda', requireSiteAccess, async (_req, res) => {
  res.json(await db.listAgenda());
});

const agendaSchema = z.object({
  titulo: text(120, 'O título'),
  data: isoDate,
  mensagem: z
    .string()
    .trim()
    .max(1000)
    .nullish()
    .transform((s) => s || null),
});

contentRouter.post('/agenda', requireRole('admin'), async (req, res) => {
  res.status(201).json(await db.insertAgenda(parse(agendaSchema, req.body)));
});

contentRouter.delete('/agenda/:id', requireRole('admin'), async (req, res) => {
  if (!(await db.deleteAgenda(parse(idParam, req.params.id)))) throw notFound('Evento não encontrado');
  res.status(204).end();
});

/* Qualquer outra rota /api desconhecida */
export const apiNotFound = Router().use((_req, _res, next) => next(new HttpError(404, 'Rota da API não encontrada')));
