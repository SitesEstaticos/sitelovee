import { Router } from 'express';
import { z } from 'zod';
import type { BackupFile } from '../../shared/types';
import { env } from '../env';
import { HttpError, parse } from '../lib/http';
import { safeEqual } from '../lib/security';
import { requireRole } from '../middleware/auth';
import * as db from '../services/db';
import { runScheduledChecks } from '../services/scheduler';

export const adminRouter = Router();

/* ── Backup ─────────────────────────────────────────────────────────────── */

adminRouter.get('/backup', requireRole('admin'), async (_req, res) => {
  const dump = await db.dumpAll();
  const file: BackupFile = { version: 2, exportedAt: new Date().toISOString(), ...dump };
  res
    .set('Cache-Control', 'no-store')
    .attachment(`site-romantico-backup-${file.exportedAt.slice(0, 10)}.json`)
    .json(file);
});

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}/).transform((s) => s.slice(0, 10));
const ts = z.string().max(40).optional();

/** Aceita backups da v2 e também os arquivos exportados pela versão antiga do site. */
const backupSchema = z.object({
  config: z
    .object({
      nome_casal: z.string().max(120),
      inicio_relacionamento: date,
      ultima_vez_vistos: date,
      proximo_encontro: date,
      mensagem_surpresa: z.string().max(1000).nullish(),
    })
    .nullish(),
  recadinhos: z
    .array(
      z.object({
        autor: z.enum(['Amor', 'Eu']),
        mensagem: z.string().min(1).max(200),
        aprovado: z.boolean().optional(),
        criado_em: ts,
      }),
    )
    .max(10_000)
    .default([]),
  fotos: z
    .array(
      z.object({
        url: z.url().startsWith('https://res.cloudinary.com/', 'Somente fotos do Cloudinary podem ser importadas'),
        public_id: z.string().max(255).nullish(),
        legenda: z.string().max(200).nullish(),
        criado_em: ts,
      }),
    )
    .max(10_000)
    .default([]),
  agenda: z
    .array(z.object({ titulo: z.string().min(1).max(120), data: date, mensagem: z.string().max(1000).nullish() }))
    .max(10_000)
    .default([]),
});

adminRouter.post('/backup', requireRole('admin'), async (req, res) => {
  const data = parse(backupSchema, req.body);

  if (data.config) await db.updateConfig({ ...data.config, mensagem_surpresa: data.config.mensagem_surpresa ?? null });

  // Evita duplicar fotos já cadastradas.
  const existing = new Set((await db.dumpAll()).fotos.map((f) => f.url));
  const fotos = data.fotos.filter((f) => !existing.has(f.url));

  await db.bulkInsert(
    'recadinhos',
    data.recadinhos.map((r) => ({ autor: r.autor, mensagem: r.mensagem, aprovado: r.aprovado ?? true, ...(r.criado_em && { criado_em: r.criado_em }) })),
  );
  await db.bulkInsert(
    'fotos',
    fotos.map((f) => ({ url: f.url, public_id: f.public_id ?? null, legenda: f.legenda ?? null, ...(f.criado_em && { criado_em: f.criado_em }) })),
  );
  await db.bulkInsert(
    'agenda',
    data.agenda.map((e) => ({ titulo: e.titulo, data: e.data, mensagem: e.mensagem ?? null })),
  );

  res.json({ recadinhos: data.recadinhos.length, fotos: fotos.length, agenda: data.agenda.length });
});

/* ── Cron externo (para hospedagens que "dormem", ex.: planos gratuitos) ── */

export const cronRouter = Router();

const requireCronSecret = (authorization: string | undefined) => {
  const token = authorization?.replace(/^Bearer\s+/i, '') ?? '';
  if (!env.CRON_SECRET || !safeEqual(token, env.CRON_SECRET)) throw new HttpError(401, 'Não autorizado');
};

/** Para crons frequentes (ex.: a cada 30 min): só envia a partir de NOTIFY_HOUR. */
cronRouter.all('/tick', async (req, res) => {
  requireCronSecret(req.get('authorization'));
  res.json(await runScheduledChecks());
});

/**
 * Para crons diários (Vercel Cron no plano Hobby chama via GET com
 * "Authorization: Bearer $CRON_SECRET"): o horário é definido pelo agendamento.
 */
cronRouter.all('/daily', async (req, res) => {
  requireCronSecret(req.get('authorization'));
  res.json(await runScheduledChecks(new Date(), { ignoreHour: true }));
});
