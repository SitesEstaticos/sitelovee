import { sendNotification, WebPushError, type PushSubscription } from 'web-push';
import type { PushAudience, PushPayload, Role } from '../../shared/types';
import { env } from '../env';
import { runInBackground } from '../lib/background';
import * as db from './db';

const AUDIENCE: Record<PushAudience, Role[]> = {
  all: ['guest', 'partner', 'admin'],
  members: ['partner', 'admin'],
  admins: ['admin'],
  partners: ['partner'],
};

/** Público que corresponde a exatamente um perfil (ex.: destinatário de uma surpresa). */
export const audienceOf = (role: 'admin' | 'partner'): PushAudience => (role === 'admin' ? 'admins' : 'partners');

const vapidDetails = () => ({
  subject: env.VAPID_SUBJECT,
  publicKey: env.VAPID_PUBLIC_KEY!,
  privateKey: env.VAPID_PRIVATE_KEY!,
});

export interface SendResult {
  sent: number;
  failed: number;
  removed: number;
}

/**
 * Envia uma notificação para um público. Inscrições expiradas (404/410) são removidas.
 * `excludeEndpoint` evita notificar o próprio aparelho que originou a ação.
 */
export async function notify(audience: PushAudience, payload: PushPayload, excludeEndpoint?: string): Promise<SendResult> {
  const result: SendResult = { sent: 0, failed: 0, removed: 0 };
  if (!env.pushEnabled) return result;

  const subs = (await db.listSubscriptions(AUDIENCE[audience])).filter((s) => s.endpoint !== excludeEndpoint);
  const body = JSON.stringify({ url: '/', ...payload });

  // Lotes de 25 envios simultâneos: rápido sem estourar sockets.
  for (let i = 0; i < subs.length; i += 25) {
    await Promise.all(
      subs.slice(i, i + 25).map(async (s) => {
        const sub: PushSubscription = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
        try {
          await sendNotification(sub, body, { vapidDetails: vapidDetails(), TTL: 60 * 60 * 24, urgency: 'normal', timeout: 10_000 });
          result.sent++;
        } catch (err) {
          if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) {
            await db.deleteSubscription(s.endpoint).catch(() => {});
            result.removed++;
          } else {
            result.failed++;
            console.warn('[push] falha no envio:', err instanceof WebPushError ? err.statusCode : err);
          }
        }
      }),
    );
  }
  return result;
}

/** Dispara sem bloquear a resposta HTTP; erros só vão para o log. */
export function notifyInBackground(audience: PushAudience, payload: PushPayload, excludeEndpoint?: string) {
  if (!env.pushEnabled) return;
  runInBackground(notify(audience, payload, excludeEndpoint), 'push');
}
