import { createHash, timingSafeEqual } from 'node:crypto';
import type { UploadedAsset, UploadSignature } from '../../shared/types';

/**
 * Upload ASSINADO direto do navegador para o Cloudinary:
 *  - o arquivo não passa pelo nosso servidor (mais rápido, sem limite de banda/memória aqui);
 *  - o api_secret nunca sai do servidor;
 *  - sem "unsigned preset": ninguém consegue enviar arquivos sem uma assinatura válida e recente.
 */

export interface CloudinaryCreds {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

const ALLOWED_FORMATS = 'jpg,jpeg,png,webp,gif,avif,heic,heif';
/** O Cloudinary aceita assinaturas com até 1h; renovamos antes disso. */
const SIGNATURE_TTL_MS = 50 * 60 * 1000;

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

/** Assinatura no formato do Cloudinary: params ordenados, "k=v&k=v" + secret, SHA-1. */
export function signParams(params: Record<string, string | number>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== '' && params[k] !== undefined)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return sha1(toSign + apiSecret);
}

export function createUploadSignature(c: CloudinaryCreds, now = Date.now()): UploadSignature {
  const params = {
    allowed_formats: ALLOWED_FORMATS,
    folder: c.folder,
    timestamp: String(Math.floor(now / 1000)),
  };
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${c.cloudName}/image/upload`,
    params: { ...params, api_key: c.apiKey, signature: signParams(params, c.apiSecret) },
    expiresAt: now + SIGNATURE_TTL_MS,
  };
}

/**
 * Confere a assinatura que o Cloudinary devolve no upload
 * (sha1("public_id=..&version=.." + secret)). Garante que o asset existe
 * na NOSSA conta e não é uma URL arbitrária enviada por um cliente malicioso.
 */
export function verifyUploadedAsset(a: UploadedAsset, c: CloudinaryCreds): boolean {
  if (!a.public_id.startsWith(`${c.folder}/`)) return false;
  const expected = Buffer.from(signParams({ public_id: a.public_id, version: a.version }, c.apiSecret), 'hex');
  const given = Buffer.from(a.signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const assetUrl = (c: CloudinaryCreds, a: Pick<UploadedAsset, 'public_id' | 'version'>) =>
  `https://res.cloudinary.com/${c.cloudName}/image/upload/v${a.version}/${a.public_id}`;

const UPLOAD_SEGMENT = '/image/upload/';

/** Insere uma transformação numa URL do Cloudinary; outras URLs voltam intactas. */
export function variant(url: string, transform: string): string {
  if (!url.startsWith('https://res.cloudinary.com/')) return url;
  const i = url.indexOf(UPLOAD_SEGMENT);
  return i < 0 ? url : url.slice(0, i + UPLOAD_SEGMENT.length) + transform + '/' + url.slice(i + UPLOAD_SEGMENT.length);
}

export const photoVariants = (url: string) => ({
  thumb: variant(url, 'c_fill,g_auto,w_480,h_480,f_auto,q_auto'),
  medium: variant(url, 'c_limit,w_1280,f_auto,q_auto'),
  full: variant(url, 'c_limit,w_2560,f_auto,q_auto:good'),
});

/** Extrai o public_id de URLs antigas (fotos cadastradas antes da v2). */
export function publicIdFromUrl(url: string, cloudName: string): string | null {
  const prefix = `https://res.cloudinary.com/${cloudName}${UPLOAD_SEGMENT}`;
  if (!url.startsWith(prefix)) return null;
  const path = url.slice(prefix.length).split('/');
  const vIndex = path.findIndex((p) => /^v\d+$/.test(p));
  const rest = (vIndex >= 0 ? path.slice(vIndex + 1) : path).join('/');
  return rest ? decodeURIComponent(rest.replace(/\.[a-z0-9]+$/i, '')) : null;
}

/** Remove até 100 assets por chamada (Admin API). Falhas não bloqueiam a exclusão no banco. */
export async function destroyAssets(c: CloudinaryCreds, publicIds: string[]): Promise<void> {
  const auth = Buffer.from(`${c.apiKey}:${c.apiSecret}`).toString('base64');
  for (let i = 0; i < publicIds.length; i += 100) {
    const qs = new URLSearchParams({ invalidate: 'true' });
    for (const id of publicIds.slice(i, i + 100)) qs.append('public_ids[]', id);
    try {
      const res = await fetch(`https://api.cloudinary.com/v1_1/${c.cloudName}/resources/image/upload?${qs}`, {
        method: 'DELETE',
        headers: { Authorization: `Basic ${auth}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) console.warn('[cloudinary] falha ao excluir assets:', res.status, await res.text());
    } catch (err) {
      console.warn('[cloudinary] erro ao excluir assets:', err);
    }
  }
}
