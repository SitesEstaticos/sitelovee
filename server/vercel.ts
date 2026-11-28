import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app';

/**
 * Entrada da função serverless na Vercel (empacotada por scripts/build-vercel.ts).
 * As páginas estáticas são servidas pela CDN; esta função atende só /api/*.
 * O agendador em memória não roda aqui: os lembretes vêm do Vercel Cron (/api/cron/daily).
 */
const app = createApp({ dev: false });

export default function handler(req: IncomingMessage, res: ServerResponse) {
  // A rota da Vercel reescreve /api/<caminho> → /api?__path=<caminho>.
  // Restaura a URL original para o roteador do Express (se já vier original, nada muda).
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.searchParams.get('__path');
  if (path !== null) {
    url.searchParams.delete('__path');
    req.url = `/api/${path}${url.search}`;
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
