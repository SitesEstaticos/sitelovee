import type { ApiErrorBody } from '../../../shared/types';

/**
 * Cliente HTTP da nossa API (/api). O navegador não conhece nenhuma chave:
 * a autenticação é um cookie HttpOnly que o JavaScript nem consegue ler.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const PUSH_ENDPOINT_KEY = 'push_endpoint';

export const pushEndpointStore = {
  get: () => localStorage.getItem(PUSH_ENDPOINT_KEY),
  set: (v: string | null) => (v ? localStorage.setItem(PUSH_ENDPOINT_KEY, v) : localStorage.removeItem(PUSH_ENDPOINT_KEY)),
};

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function request<T>(method: Method, path: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // Identifica este aparelho para o servidor não notificar quem originou a ação.
  const endpoint = pushEndpointStore.get();
  if (endpoint && method !== 'GET') headers['X-Push-Endpoint'] = endpoint;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const offline = !navigator.onLine;
    throw new ApiError(0, offline ? 'Sem conexão com a internet' : (err as Error).name === 'TimeoutError' ? 'O servidor demorou para responder' : 'Falha de conexão');
  }

  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as T | ApiErrorBody | null;
  if (!res.ok) {
    const e = data as ApiErrorBody | null;
    throw new ApiError(res.status, e?.error ?? `Erro ${res.status}`, e?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown, timeoutMs?: number) => request<T>('POST', path, body ?? {}, timeoutMs),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T = void>(path: string) => request<T>('DELETE', path),
};

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Algo deu errado');
