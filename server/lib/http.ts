import type { ErrorRequestHandler, Request } from 'express';
import { z } from 'zod';

// Mensagens de validação padrão em português do Brasil.
z.config(z.locales.ptBR());

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const notFound = (msg = 'Não encontrado') => new HttpError(404, msg);

/** Valida a entrada com zod e lança 400 com mensagens legíveis. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw badRequest(
      r.error.issues[0]?.message ?? 'Dados inválidos',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return r.data;
}

export const idParam = z.coerce.number().int().positive();

/** Endpoint push do aparelho que fez a ação (header X-Push-Endpoint) — para não notificar ele mesmo. */
export function pushOrigin(req: Request): string | undefined {
  const h = req.get('x-push-endpoint');
  return h && h.length < 1024 && h.startsWith('https://') ? h : undefined;
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, details: err.details });
    return;
  }
  // body-parser: JSON inválido ou payload grande demais
  const status = typeof err?.status === 'number' ? err.status : 500;
  if (status === 413) return void res.status(413).json({ error: 'Conteúdo grande demais' });
  if (status === 400) return void res.status(400).json({ error: 'Requisição inválida' });

  console.error('[erro]', err);
  // Nunca vazar detalhes internos (stack, mensagens do banco) para o cliente.
  res.status(500).json({ error: 'Erro interno. Tente novamente em instantes.' });
};
