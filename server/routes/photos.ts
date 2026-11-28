import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Foto, Page } from '../../shared/types';
import { env } from '../env';
import { runInBackground } from '../lib/background';
import { badRequest, idParam, notFound, parse, pushOrigin } from '../lib/http';
import { requireRole, requireSiteAccess } from '../middleware/auth';
import {
  assetUrl,
  createUploadSignature,
  destroyAssets,
  photoVariants,
  publicIdFromUrl,
  verifyUploadedAsset,
  type CloudinaryCreds,
} from '../services/cloudinary';
import * as db from '../services/db';
import { notifyInBackground } from '../services/push';

export const photosRouter = Router();

const creds: CloudinaryCreds = {
  cloudName: env.CLOUDINARY_CLOUD_NAME,
  apiKey: env.CLOUDINARY_API_KEY,
  apiSecret: env.CLOUDINARY_API_SECRET,
  folder: env.CLOUDINARY_FOLDER,
};

const toFoto = (r: db.FotoRow): Foto => ({
  id: r.id,
  legenda: r.legenda,
  width: r.width,
  height: r.height,
  criado_em: r.criado_em,
  ...photoVariants(r.url),
});

const uploadLimiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Muitos envios em sequência. Aguarde um pouco.' },
});

/* ── Leitura (paginada) ─────────────────────────────────────────────────── */

const pageQuery = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(48),
});

photosRouter.get('/', requireSiteAccess, async (req, res) => {
  const { offset, limit } = parse(pageQuery, req.query);
  const { rows, total } = await db.listPhotos(offset, limit);
  const page: Page<Foto> = {
    items: rows.map(toFoto),
    total,
    nextOffset: offset + rows.length < total ? offset + rows.length : null,
  };
  res.json(page);
});

/* ── Upload: 1) assinatura  2) upload direto ao Cloudinary  3) registro ─── */

photosRouter.post('/signature', requireRole('partner'), uploadLimiter, (_req, res) => {
  res.set('Cache-Control', 'no-store').json(createUploadSignature(creds));
});

const assetSchema = z.object({
  public_id: z.string().min(1).max(255).regex(/^[\w\-/]+$/),
  version: z.number().int().positive(),
  signature: z.string().regex(/^[a-f0-9]{40}$/),
  width: z.number().int().positive().max(100_000),
  height: z.number().int().positive().max(100_000),
  bytes: z.number().int().positive(),
  format: z.string().max(10),
});

photosRouter.post('/', requireRole('partner'), uploadLimiter, async (req, res) => {
  const { items } = parse(z.object({ items: z.array(assetSchema).min(1).max(env.UPLOAD_MAX_FILES) }), req.body);

  const invalid = items.filter((a) => !verifyUploadedAsset(a, creds));
  if (invalid.length) throw badRequest('Assinatura de upload inválida', { public_ids: invalid.map((a) => a.public_id) });

  const rows = await db.insertPhotos(
    items.map((a) => ({
      url: assetUrl(creds, a), // URL construída aqui — nunca confiamos numa URL vinda do cliente
      public_id: a.public_id,
      width: a.width,
      height: a.height,
      bytes: a.bytes,
      format: a.format,
    })),
  );

  const n = rows.length;
  notifyInBackground(
    'all',
    {
      title: n === 1 ? 'Nova foto na galeria 📷' : `${n} novas fotos na galeria 📷`,
      body: 'Vem ver os nossos novos momentos!',
      url: '/galeria',
      tag: 'fotos',
      image: rows[0] ? photoVariants(rows[0].url).medium : undefined,
    },
    pushOrigin(req),
  );

  res.status(201).json(rows.map(toFoto));
});

/* ── Administração ──────────────────────────────────────────────────────── */

photosRouter.patch('/:id', requireRole('admin'), async (req, res) => {
  const id = parse(idParam, req.params.id);
  const { legenda } = parse(z.object({ legenda: z.string().trim().max(200).nullable() }), req.body);
  if (!(await db.updatePhotoCaption(id, legenda || null))) throw notFound('Foto não encontrada');
  res.status(204).end();
});

photosRouter.post('/delete', requireRole('admin'), async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(idParam).min(1).max(500) }), req.body);
  const rows = await db.getPhotosByIds(ids);
  const publicIds = rows.map((r) => r.public_id ?? publicIdFromUrl(r.url, creds.cloudName)).filter((x): x is string => !!x);

  const deleted = await db.deletePhotos(rows.map((r) => r.id));
  // Remove os arquivos do Cloudinary depois do banco (falha aqui não deixa foto "fantasma" no site).
  runInBackground(destroyAssets(creds, publicIds), 'cloudinary');
  res.json({ deleted });
});
