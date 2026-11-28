/**
 * Web Worker de compressão: decodifica, corrige orientação (EXIF), redimensiona e
 * re-codifica fora da thread principal — a interface continua fluida mesmo com 60 fotos.
 * Também gera a miniatura do painel a partir do mesmo bitmap (uma decodificação só).
 */

export interface CompressRequest {
  id: number;
  file: Blob;
  maxDim: number;
  quality: number;
  thumbDim: number;
}

export type CompressResponse =
  | { id: number; ok: true; blob: Blob; width: number; height: number; thumb: Blob }
  | { id: number; ok: false; error: string };

interface WorkerScope {
  onmessage: ((e: MessageEvent<CompressRequest>) => void) | null;
  postMessage(msg: CompressResponse): void;
}
const ctx = self as unknown as WorkerScope;

async function encode(canvas: OffscreenCanvas, quality: number): Promise<Blob> {
  const webp = await canvas.convertToBlob({ type: 'image/webp', quality });
  // Safari não codifica WebP (devolve PNG): usa JPEG nesse caso.
  return webp.type === 'image/webp' ? webp : canvas.convertToBlob({ type: 'image/jpeg', quality });
}

function draw(bmp: ImageBitmap, w: number, h: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d', { alpha: false })!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.fillStyle = '#ffffff'; // PNG com transparência → fundo branco
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  return canvas;
}

ctx.onmessage = async ({ data }) => {
  const { id, file, maxDim, quality, thumbDim } = data;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const width = Math.round(bmp.width * scale);
    const height = Math.round(bmp.height * scale);
    const blob = await encode(draw(bmp, width, height), quality);

    const ts = Math.min(1, thumbDim / Math.min(bmp.width, bmp.height));
    const thumb = await encode(draw(bmp, Math.max(1, Math.round(bmp.width * ts)), Math.max(1, Math.round(bmp.height * ts))), 0.7);
    bmp.close();

    ctx.postMessage({ id, ok: true, blob, width, height, thumb });
  } catch (err) {
    ctx.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
