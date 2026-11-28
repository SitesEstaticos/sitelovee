import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { MemberRole, SurpresasResponse } from '../../shared/types';
import { env } from '../env';
import { localNow } from '../lib/dates';
import { HttpError, idParam, notFound, parse } from '../lib/http';
import { requireRole } from '../middleware/auth';
import * as db from '../services/db';
import { audienceOf, notifyInBackground } from '../services/push';

/**
 * Surpresas direcionadas: cada uma tem um remetente (de) e um destinatário (para).
 *  - só o destinatário lê a mensagem, e só a partir da data de revelação;
 *  - o remetente vê apenas título, data e se já foi aberta — nunca o conteúdo;
 *  - a identidade vem do perfil da SESSÃO (cookie assinado), nunca do corpo da requisição.
 * O perfil é comparado por igualdade exata: ser admin NÃO dá acesso às surpresas do amor.
 */
export const surprisesRouter = Router();
surprisesRouter.use(requireRole('partner'));

const me = (req: Request): MemberRole => {
  if (req.role !== 'admin' && req.role !== 'partner') throw new HttpError(401, 'Faça login para continuar');
  return req.role;
};
const otherOf = (r: MemberRole): MemberRole => (r === 'admin' ? 'partner' : 'admin');
const today = () => localNow(env.TIMEZONE).date;

surprisesRouter.get('/', async (req, res) => {
  const role = me(req);
  const hoje = today();
  const [recebidas, enviadas] = await Promise.all([db.listSurprisesFor(role, hoje), db.listSurprisesFrom(role)]);
  const body: SurpresasResponse = { hoje, recebidas, enviadas };
  res.json(body);
});

const createLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });

const clean = (s: string) => s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '');
const createSchema = z.object({
  titulo: z
    .string()
    .trim()
    .max(120, 'Título: máximo de 120 caracteres')
    .nullish()
    .transform((s) => (s ? clean(s) : null)),
  mensagem: z.string().trim().min(1, 'Escreva a mensagem da surpresa').max(2000, 'Mensagem: máximo de 2000 caracteres').transform(clean),
  revelar_em: z.iso.date({ message: 'Data inválida (use AAAA-MM-DD)' }).nullish(),
});

surprisesRouter.post('/', createLimiter, async (req, res) => {
  const de = me(req);
  const para = otherOf(de);
  const data = parse(createSchema, req.body);
  const hoje = today();
  const revelar_em = data.revelar_em ?? hoje;
  if (revelar_em < hoje) throw new HttpError(400, 'A data de revelação não pode estar no passado');

  const created = await db.insertSurprise({ de, para, titulo: data.titulo, mensagem: data.mensagem, revelar_em });

  // Liberada hoje → avisa já. Agendada → o lembrete diário avisa no dia (mesma chave: sem duplicar).
  if (revelar_em === hoje && (await db.claimNotificationKey(`surpresa:${created.id}`))) {
    notifyInBackground(audienceOf(para), {
      title: 'Chegou uma surpresa para você 🎁',
      body: 'Alguém especial preparou algo só para você. Toque para abrir.',
      url: '/surpresa',
      tag: 'surpresa',
    });
  }
  res.status(201).json(created);
});

surprisesRouter.post('/:id/open', async (req, res) => {
  const para = me(req);
  const opened = await db.markSurpriseOpened(parse(idParam, req.params.id), para, today());
  // Primeira abertura: conta para quem enviou (sem repetir o conteúdo).
  if (opened) {
    notifyInBackground(audienceOf(opened.de), {
      title: 'Sua surpresa foi aberta 💖',
      body: opened.titulo ? `“${opened.titulo}” acabou de ser aberta.` : 'Seu amor acabou de abrir a surpresa que você preparou.',
      url: '/surpresa#enviadas',
      tag: 'surpresa-aberta',
    });
  }
  res.status(204).end();
});

surprisesRouter.delete('/:id', async (req, res) => {
  if (!(await db.deleteSurprise(parse(idParam, req.params.id), me(req)))) throw notFound('Surpresa não encontrada (ou já foi aberta)');
  res.status(204).end();
});
