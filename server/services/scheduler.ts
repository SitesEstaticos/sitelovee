import { env } from '../env';
import { addDays, localNow, monthsBetween } from '../lib/dates';
import * as db from './db';
import type { PushAudience } from '../../shared/types';
import { audienceOf, notify } from './push';

/**
 * Lembretes automáticos. Cada notificação tem uma chave única registrada no banco
 * (tabela notificacoes_enviadas), então reinícios, múltiplas instâncias ou um cron
 * externo chamando /api/cron/tick nunca geram envios duplicados.
 */

interface Reminder {
  key: string;
  title: string;
  body: string;
  url: string;
  /** Padrão: todos os aparelhos inscritos. */
  audience?: PushAudience;
}

export async function buildReminders(today: string): Promise<Reminder[]> {
  const [config, events, surprises] = await Promise.all([db.getConfig(), db.listAgendaOn(today), db.listSurprisesRevealedOn(today)]);
  const out: Reminder[] = [];

  for (const e of events) {
    out.push({
      key: `agenda:${e.id}:${today}`,
      title: `Hoje é dia especial: ${e.titulo} 💝`,
      body: e.mensagem ?? 'Hoje é um dia especial para nós dois.',
      url: '/#datas',
    });
  }

  // Surpresas agendadas: avisa SÓ o destinatário, sem revelar o conteúdo na tela de bloqueio.
  // Mesma chave usada na criação → nunca notifica duas vezes a mesma surpresa.
  for (const s of surprises) {
    out.push({
      key: `surpresa:${s.id}`,
      title: 'Chegou uma surpresa para você 🎁',
      body: 'Alguém especial preparou algo só para você. Toque para abrir.',
      url: '/surpresa',
      audience: audienceOf(s.para),
    });
  }

  const start = config.inicio_relacionamento;
  if (start && start < today && start.slice(8) === today.slice(8)) {
    const months = monthsBetween(start, today);
    if (months > 0 && months % 12 === 0) {
      const years = months / 12;
      out.push({
        key: `aniversario:${today}`,
        title: `Feliz ${years} ${years === 1 ? 'ano' : 'anos'} de namoro! 🥂`,
        body: `${config.nome_casal} — hoje celebramos mais um ano da nossa história.`,
        url: '/',
      });
    } else if (months > 0) {
      out.push({
        key: `mesversario:${today}`,
        title: `Feliz mêsversário! ${months} ${months === 1 ? 'mês' : 'meses'} 💕`,
        body: 'Cada mês ao seu lado é um presente.',
        url: '/',
      });
    }
  }

  const meet = config.proximo_encontro;
  if (meet === addDays(today, 1)) {
    out.push({ key: `encontro-1:${meet}`, title: 'Falta só 1 dia! 🥰', body: 'Amanhã a gente se vê. A contagem regressiva está acabando…', url: '/' });
  } else if (meet === today) {
    out.push({ key: `encontro-0:${meet}`, title: 'Hoje é o dia! ❤️', body: 'Finalmente vamos nos ver. Te amo!', url: '/' });
  }

  return out;
}

/**
 * @param ignoreHour true quando o próprio agendamento já define o horário
 *                   (ex.: Vercel Cron diário); false para verificações frequentes.
 */
export async function runScheduledChecks(now = new Date(), { ignoreHour = false } = {}): Promise<{ sent: string[] }> {
  const { date, hour } = localNow(env.TIMEZONE, now);
  const sent: string[] = [];
  if ((!ignoreHour && hour < env.NOTIFY_HOUR) || !env.pushEnabled) return { sent };

  for (const r of await buildReminders(date)) {
    if (await db.claimNotificationKey(r.key)) {
      await notify(r.audience ?? 'all', { title: r.title, body: r.body, url: r.url, tag: r.key.split(':')[0] });
      sent.push(r.key);
    }
  }
  if (sent.length) console.log('[scheduler] lembretes enviados:', sent.join(', '));
  return { sent };
}

export function startScheduler() {
  if (!env.pushEnabled) {
    console.log('[scheduler] push desativado (VAPID ausente) — lembretes automáticos desligados');
    return;
  }
  const run = () => runScheduledChecks().catch((err) => console.error('[scheduler] erro:', err));
  setTimeout(run, 15_000).unref();
  setInterval(run, 10 * 60_000).unref();
}
