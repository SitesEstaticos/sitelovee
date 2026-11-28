import type { Foto, UploadedAsset, UploadSignature } from '../../../shared/types';
import { api, ApiError } from '../core/api';
import { compressImage } from './compress';

/**
 * Fila de upload múltiplo:
 *  1. compressão em Web Workers (paralela, fora da UI);
 *  2. upload DIRETO ao Cloudinary com assinatura do servidor — 4 envios simultâneos,
 *     progresso real por arquivo, retentativas com backoff e renovação da assinatura;
 *  3. registro no servidor em micro-lotes (as fotos aparecem enquanto o resto sobe,
 *     e uma queda no meio não perde o que já foi enviado).
 */

export type ItemStatus = 'queued' | 'processing' | 'uploading' | 'saving' | 'done' | 'error' | 'canceled';

export interface UploadItem {
  id: number;
  file: File;
  status: ItemStatus;
  /** 0..1 do envio */
  progress: number;
  thumbUrl: string | null;
  originalBytes: number;
  finalBytes: number | null;
  error?: string;
  foto?: Foto;
}

interface Options {
  maxFiles: number;
  maxFileBytes: number;
  concurrency?: number;
  onChange: (item: UploadItem) => void;
  onSaved: (fotos: Foto[]) => void;
  onIdle: () => void;
}

const ACCEPTED = /^image\/(jpeg|png|webp|gif|avif|heic|heif)$/i;
const ACCEPTED_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i;
const MAX_RETRIES = 3;
const SAVE_BATCH = 8;
const SAVE_DEBOUNCE_MS = 700;

class RetryableError extends Error {}
class StaleSignatureError extends RetryableError {}

export class UploadQueue {
  readonly items = new Map<number, UploadItem>();
  private seq = 0;
  private active = 0;
  private xhrs = new Map<number, XMLHttpRequest>();
  private signature: Promise<UploadSignature> | null = null;
  private signatureExpiresAt = 0;
  private toSave: { item: UploadItem; asset: UploadedAsset }[] = [];
  private saveTimer: number | undefined;
  private saving: Promise<void> = Promise.resolve();
  private wakeLock: { release(): Promise<void> } | null = null;
  private readonly concurrency: number;

  constructor(private opts: Options) {
    this.concurrency = opts.concurrency ?? 4;
  }

  get busy(): boolean {
    return [...this.items.values()].some((i) => i.status === 'queued' || i.status === 'processing' || i.status === 'uploading' || i.status === 'saving');
  }

  stats() {
    const all = [...this.items.values()].filter((i) => i.status !== 'canceled');
    const done = all.filter((i) => i.status === 'done').length;
    const failed = all.filter((i) => i.status === 'error').length;
    const progress = all.length ? all.reduce((s, i) => s + (i.status === 'done' ? 1 : i.status === 'saving' ? 0.98 : i.progress * 0.95), 0) / all.length : 0;
    const original = all.reduce((s, i) => s + i.originalBytes, 0);
    const final = all.reduce((s, i) => s + (i.finalBytes ?? i.originalBytes), 0);
    return { total: all.length, done, failed, progress, original, final };
  }

  /** Adiciona arquivos (valida tipo/tamanho/quantidade) e já começa a enviar. */
  add(files: File[]): { added: UploadItem[]; rejected: { name: string; reason: string }[] } {
    const rejected: { name: string; reason: string }[] = [];
    const added: UploadItem[] = [];
    const current = [...this.items.values()].filter((i) => i.status !== 'canceled' && i.status !== 'done').length;

    for (const file of files) {
      if (!ACCEPTED.test(file.type) && !ACCEPTED_EXT.test(file.name)) {
        rejected.push({ name: file.name, reason: 'formato não suportado' });
        continue;
      }
      // O limite vale para o arquivo ORIGINAL só quando não dá para comprimir (ex.: GIF);
      // fotos grandes são reduzidas antes de subir.
      if (file.type === 'image/gif' && file.size > this.opts.maxFileBytes) {
        rejected.push({ name: file.name, reason: 'GIF grande demais' });
        continue;
      }
      if (current + added.length >= this.opts.maxFiles) {
        rejected.push({ name: file.name, reason: `limite de ${this.opts.maxFiles} fotos por vez` });
        continue;
      }
      const item: UploadItem = { id: ++this.seq, file, status: 'queued', progress: 0, thumbUrl: null, originalBytes: file.size, finalBytes: null };
      this.items.set(item.id, item);
      added.push(item);
    }
    if (added.length) {
      void this.acquireWakeLock();
      this.pump();
    }
    return { added, rejected };
  }

  cancel(id: number) {
    const item = this.items.get(id);
    if (!item || item.status === 'done' || item.status === 'saving') return;
    this.xhrs.get(id)?.abort();
    this.set(item, { status: 'canceled' });
  }

  cancelAll() {
    for (const id of this.items.keys()) this.cancel(id);
  }

  retry(id: number) {
    const item = this.items.get(id);
    if (!item || item.status !== 'error') return;
    this.set(item, { status: 'queued', progress: 0, error: undefined });
    this.pump();
  }

  retryFailed() {
    for (const i of this.items.values()) if (i.status === 'error') this.retry(i.id);
  }

  dispose() {
    this.cancelAll();
    for (const i of this.items.values()) if (i.thumbUrl) URL.revokeObjectURL(i.thumbUrl);
    void this.releaseWakeLock();
  }

  /* ── internos ─────────────────────────────────────────────────────────── */

  private set(item: UploadItem, patch: Partial<UploadItem>) {
    Object.assign(item, patch);
    this.opts.onChange(item);
  }

  private pump() {
    while (this.active < this.concurrency) {
      const next = [...this.items.values()].find((i) => i.status === 'queued');
      if (!next) break;
      this.active++;
      void this.process(next).finally(() => {
        this.active--;
        this.pump();
        this.checkIdle();
      });
    }
  }

  private checkIdle() {
    if (this.active === 0 && !this.toSave.length && !this.busy) {
      void this.releaseWakeLock();
      this.opts.onIdle();
    }
  }

  private async process(item: UploadItem) {
    this.set(item, { status: 'processing' });
    const c = await compressImage(item.file);
    if (isCanceled(item)) return;
    this.set(item, { thumbUrl: c.thumbUrl, finalBytes: c.blob.size });

    if (c.blob.size > this.opts.maxFileBytes) {
      return this.set(item, { status: 'error', error: 'Arquivo grande demais mesmo após otimizar' });
    }

    for (let attempt = 0; ; attempt++) {
      try {
        this.set(item, { status: 'uploading', progress: 0 });
        const asset = await this.uploadOnce(item, c.blob);
        this.set(item, { status: 'saving', progress: 1 });
        this.enqueueSave(item, asset);
        return;
      } catch (err) {
        if (isCanceled(item)) return;
        if (err instanceof StaleSignatureError) this.signature = null;
        if (err instanceof RetryableError && attempt < MAX_RETRIES) {
          await sleep(800 * 2 ** attempt + Math.random() * 400);
          if (isCanceled(item)) return;
          continue;
        }
        return this.set(item, { status: 'error', error: err instanceof Error ? err.message : 'Falha no envio' });
      }
    }
  }

  private getSignature(): Promise<UploadSignature> {
    if (!this.signature || Date.now() > this.signatureExpiresAt - 60_000) {
      this.signature = api.post<UploadSignature>('/photos/signature').then((s) => {
        this.signatureExpiresAt = s.expiresAt;
        return s;
      });
      this.signature.catch(() => (this.signature = null));
    }
    return this.signature;
  }

  private async uploadOnce(item: UploadItem, blob: Blob): Promise<UploadedAsset> {
    let sig: UploadSignature;
    try {
      sig = await this.getSignature();
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) throw new Error('Sua sessão expirou. Entre novamente.');
      throw new RetryableError('Não foi possível autorizar o envio');
    }

    const form = new FormData();
    for (const [k, v] of Object.entries(sig.params)) form.append(k, v);
    const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : item.file.name.split('.').pop() || 'jpg';
    form.append('file', blob, `${item.file.name.replace(/\.[^.]+$/, '')}.${ext}`);

    return new Promise<UploadedAsset>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      this.xhrs.set(item.id, xhr);
      xhr.open('POST', sig.uploadUrl);
      xhr.responseType = 'json';
      xhr.timeout = 120_000;
      let last = 0;
      xhr.upload.onprogress = (e) => {
        const now = performance.now();
        if (e.lengthComputable && (now - last > 100 || e.loaded === e.total)) {
          last = now;
          this.set(item, { progress: e.loaded / e.total });
        }
      };
      xhr.onload = () => {
        this.xhrs.delete(item.id);
        const body = xhr.response as (UploadedAsset & { error?: { message: string } }) | null;
        if (xhr.status >= 200 && xhr.status < 300 && body?.public_id) {
          return resolve({
            public_id: body.public_id,
            version: body.version,
            signature: body.signature,
            width: body.width,
            height: body.height,
            bytes: body.bytes,
            format: body.format,
          });
        }
        const msg = body?.error?.message ?? `Erro ${xhr.status}`;
        if (xhr.status === 401 && /stale|expired/i.test(msg)) reject(new StaleSignatureError(msg));
        else if (xhr.status >= 500 || xhr.status === 408 || xhr.status === 429) reject(new RetryableError(msg));
        else reject(new Error(/format/i.test(msg) ? 'Formato de imagem não aceito' : msg));
      };
      xhr.onerror = () => {
        this.xhrs.delete(item.id);
        reject(new RetryableError('Falha de conexão'));
      };
      xhr.ontimeout = () => {
        this.xhrs.delete(item.id);
        reject(new RetryableError('Tempo esgotado'));
      };
      xhr.onabort = () => {
        this.xhrs.delete(item.id);
        reject(new Error('Cancelado'));
      };
      xhr.send(form);
    });
  }

  private enqueueSave(item: UploadItem, asset: UploadedAsset) {
    this.toSave.push({ item, asset });
    window.clearTimeout(this.saveTimer);
    if (this.toSave.length >= SAVE_BATCH || (this.active <= 1 && ![...this.items.values()].some((i) => i.status === 'queued'))) {
      this.flushSaves();
    } else {
      this.saveTimer = window.setTimeout(() => this.flushSaves(), SAVE_DEBOUNCE_MS);
    }
  }

  private flushSaves() {
    window.clearTimeout(this.saveTimer);
    const batch = this.toSave.splice(0);
    if (!batch.length) return;
    // Serializa os lotes (ordem estável e sem corrida).
    this.saving = this.saving.then(() => this.saveBatch(batch)).finally(() => this.checkIdle());
  }

  private async saveBatch(batch: { item: UploadItem; asset: UploadedAsset }[]) {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        const fotos = await api.post<Foto[]>('/photos', { items: batch.map((b) => b.asset) }, 30_000);
        batch.forEach((b, i) => this.set(b.item, { status: 'done', foto: fotos[i] }));
        this.opts.onSaved(fotos);
        return;
      } catch (err) {
        const retryable = !(err instanceof ApiError) || err.status === 0 || err.status >= 500 || err.status === 429;
        if (!retryable || attempt === MAX_RETRIES) {
          for (const b of batch) this.set(b.item, { status: 'error', error: err instanceof Error ? err.message : 'Falha ao salvar' });
          return;
        }
        await sleep(1000 * 2 ** attempt);
      }
    }
  }

  private async acquireWakeLock() {
    // Mantém a tela acesa durante envios longos no celular.
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
      if (!this.wakeLock && nav.wakeLock && document.visibilityState === 'visible') this.wakeLock = await nav.wakeLock.request('screen');
    } catch {
      /* opcional */
    }
  }

  private async releaseWakeLock() {
    const wl = this.wakeLock;
    this.wakeLock = null;
    await wl?.release().catch(() => {});
  }
}

/** Função (e não comparação direta) para o TS não estreitar o tipo entre awaits. */
const isCanceled = (item: UploadItem) => item.status === 'canceled';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
