import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../env';
import { HttpError, parse } from '../lib/http';
import { requireRole, requireSiteAccess } from '../middleware/auth';
import * as db from '../services/db';
import { notify } from '../services/push';

export const pushRouter = Router();

const ensureEnabled = () => {
  if (!env.pushEnabled) throw new HttpError(503, 'Notificações não configuradas no servidor (VAPID)');
};

const limiter = rateLimit({ windowMs: 10 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });

const subscriptionSchema = z.object({
  endpoint: z.url().startsWith('https://').max(1024),
  keys: z.object({ p256dh: z.string().min(16).max(256), auth: z.string().min(8).max(64) }),
});

/**
 * Inscreve o aparelho. O perfil gravado é o da sessão ATUAL — por isso o
 * cliente se reinscreve após login/logout (ex.: admin passa a receber moderação).
 */
pushRouter.post('/subscribe', requireSiteAccess, limiter, async (req, res) => {
  ensureEnabled();
  const s = parse(subscriptionSchema, req.body);
  await db.upsertSubscription({
    endpoint: s.endpoint,
    p256dh: s.keys.p256dh,
    auth: s.keys.auth,
    role: req.role,
    user_agent: req.get('user-agent')?.slice(0, 255) ?? null,
  });
  res.status(204).end();
});

pushRouter.post('/unsubscribe', limiter, async (req, res) => {
  const { endpoint } = parse(z.object({ endpoint: z.url().max(1024) }), req.body);
  await db.deleteSubscription(endpoint);
  res.status(204).end();
});

/** Notificação de teste só para o próprio aparelho. */
pushRouter.post('/test', requireSiteAccess, limiter, async (req, res) => {
  ensureEnabled();
  const s = parse(subscriptionSchema, req.body);
  const { sendNotification } = await import('web-push');
  await sendNotification(
    s,
    JSON.stringify({ title: 'Notificações ativadas 💖', body: 'Você vai saber sempre que algo especial acontecer por aqui.', url: '/', tag: 'teste' }),
    { vapidDetails: { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY!, privateKey: env.VAPID_PRIVATE_KEY! }, TTL: 600 },
  ).catch((err: unknown) => {
    console.warn('[push] teste falhou:', err);
    throw new HttpError(502, 'Não foi possível entregar a notificação de teste');
  });
  res.status(204).end();
});

/** Admin envia um recado como notificação (ex.: "Bom dia, meu amor ☀️"). */
pushRouter.post('/send', requireRole('admin'), limiter, async (req, res) => {
  ensureEnabled();
  const body = parse(
    z.object({
      title: z.string().trim().min(1, 'Título obrigatório').max(80),
      body: z.string().trim().min(1, 'Mensagem obrigatória').max(240),
      audience: z.enum(['all', 'members', 'admins']).default('members'),
      url: z
        .string()
        .regex(/^\/[\w\-/#?=&]*$/, 'Link interno inválido')
        .default('/'),
    }),
    req.body,
  );
  res.json(await notify(body.audience, { title: body.title, body: body.body, url: body.url, tag: 'recado' }));
});
