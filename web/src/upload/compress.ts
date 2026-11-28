import type { CompressRequest, CompressResponse } from './compress.worker';

/**
 * Pool de Web Workers para compressão paralela.
 * Fotos de celular (4–12 MB) viram ~0,4–1,5 MB em 2560px — upload até 10× mais rápido,
 * sem perda visível (a entrega final ainda passa por f_auto/q_auto no Cloudinary).
 */

export interface Compressed {
  blob: Blob;
  thumbUrl: string | null;
  width: number | null;
  height: number | null;
  /** false quando mantivemos o arquivo original (GIF, já pequeno, formato não decodificável…) */
  optimized: boolean;
}

const MAX_DIM = 2560;
const QUALITY = 0.86;
const THUMB_DIM = 220;
const SKIP_BELOW_BYTES = 350 * 1024;

const canUseWorkers = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && 'convertToBlob' in OffscreenCanvas.prototype;

class WorkerPool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: { req: CompressRequest; resolve: (r: CompressResponse) => void }[] = [];
  /** Cada worker processa uma tarefa por vez: guardamos a tarefa ativa de cada um. */
  private active = new Map<Worker, { id: number; resolve: (r: CompressResponse) => void }>();
  private seq = 0;

  constructor(private size: number) {}

  private spawn(): Worker {
    const w = new Worker(new URL('./compress.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<CompressResponse>) => {
      this.active.get(w)?.resolve(e.data);
      this.active.delete(w);
      this.release(w);
    };
    w.onerror = (e) => {
      e.preventDefault();
      // Worker quebrou: falha só a tarefa dele, descarta-o e segue a fila com os demais.
      const job = this.active.get(w);
      this.active.delete(w);
      this.workers = this.workers.filter((x) => x !== w);
      w.terminate();
      job?.resolve({ id: job.id, ok: false, error: 'worker error' });
      const next = this.queue.shift();
      if (next) this.run(next.req.file).then(next.resolve);
    };
    this.workers.push(w);
    return w;
  }

  private release(w: Worker) {
    const next = this.queue.shift();
    if (next) this.dispatch(w, next.req, next.resolve);
    else this.idle.push(w);
  }

  private dispatch(w: Worker, req: CompressRequest, resolve: (r: CompressResponse) => void) {
    this.active.set(w, { id: req.id, resolve });
    w.postMessage(req);
  }

  run(file: Blob): Promise<CompressResponse> {
    return new Promise((resolve) => {
      const req: CompressRequest = { id: ++this.seq, file, maxDim: MAX_DIM, quality: QUALITY, thumbDim: THUMB_DIM };
      const w = this.idle.pop() ?? (this.workers.length < this.size ? this.spawn() : null);
      if (w) this.dispatch(w, req, resolve);
      else this.queue.push({ req, resolve });
    });
  }
}

let pool: WorkerPool | null = null;
const getPool = () => (pool ??= new WorkerPool(Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 2) / 2)))));

/** Fallback na thread principal (navegadores sem OffscreenCanvas em workers). */
async function compressMainThread(file: File): Promise<CompressResponse> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const toBlob = (w: number, h: number, q: number) =>
      new Promise<Blob>((resolve, reject) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d')!;
        g.fillStyle = '#fff';
        g.fillRect(0, 0, w, h);
        g.drawImage(bmp, 0, 0, w, h);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', q);
      });
    const s = Math.min(1, MAX_DIM / Math.max(bmp.width, bmp.height));
    const width = Math.round(bmp.width * s);
    const height = Math.round(bmp.height * s);
    const blob = await toBlob(width, height, QUALITY);
    const ts = Math.min(1, THUMB_DIM / Math.min(bmp.width, bmp.height));
    const thumb = await toBlob(Math.round(bmp.width * ts), Math.round(bmp.height * ts), 0.7);
    bmp.close();
    return { id: 0, ok: true, blob, width, height, thumb };
  } catch (err) {
    return { id: 0, ok: false, error: String(err) };
  }
}

export async function compressImage(file: File): Promise<Compressed> {
  const isGif = file.type === 'image/gif'; // preserva animação
  const r = isGif ? null : canUseWorkers ? await getPool().run(file) : await compressMainThread(file);

  if (!r || !r.ok) {
    // Não decodificável aqui (ex.: HEIC no Chrome): envia o original, o Cloudinary converte.
    return { blob: file, thumbUrl: isGif ? URL.createObjectURL(file) : null, width: null, height: null, optimized: false };
  }
  const thumbUrl = URL.createObjectURL(r.thumb);
  // Se a "compressão" não ajudou (arquivo já pequeno e otimizado), mantém o original.
  if (file.size <= SKIP_BELOW_BYTES && r.blob.size >= file.size) {
    return { blob: file, thumbUrl, width: r.width, height: r.height, optimized: false };
  }
  return r.blob.size < file.size
    ? { blob: r.blob, thumbUrl, width: r.width, height: r.height, optimized: true }
    : { blob: file, thumbUrl, width: r.width, height: r.height, optimized: false };
}
