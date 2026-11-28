import { waitUntil } from '@vercel/functions';

/**
 * Executa uma tarefa depois da resposta HTTP (envio de push, limpeza no Cloudinary).
 * Na Vercel, `waitUntil` mantém a função viva até a tarefa terminar — sem isso ela
 * seria congelada logo após responder. Em servidor Node comum, é um fire-and-forget.
 */
export function runInBackground(task: Promise<unknown>, label: string): void {
  const guarded = task.catch((err) => console.error(`[${label}] erro em segundo plano:`, err));
  waitUntil(guarded);
}
