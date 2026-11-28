import { ROLE_RANK, type Role, type SessionInfo } from '../../../shared/types';
import { api } from './api';

let current: Promise<SessionInfo> | null = null;
const listeners = new Set<(s: SessionInfo) => void>();

export function getSession(): Promise<SessionInfo> {
  current ??= api.get<SessionInfo>('/auth/session').catch(
    // Offline: funciona como visitante (conteúdo em cache continua visível)
    (): SessionInfo => ({ role: 'guest', sitePrivate: false, push: { enabled: false, publicKey: null }, upload: { maxFiles: 0, maxFileBytes: 0 } }),
  );
  return current;
}

async function refresh() {
  current = null;
  const s = await getSession();
  for (const fn of listeners) fn(s);
  return s;
}

export const onSessionChange = (fn: (s: SessionInfo) => void) => void listeners.add(fn);

export async function login(password: string): Promise<SessionInfo> {
  await api.post<{ role: Role }>('/auth/login', { password });
  return refresh();
}

export async function logout(): Promise<SessionInfo> {
  await api.post('/auth/logout');
  return refresh();
}

export const hasRole = (s: SessionInfo, min: Role) => ROLE_RANK[s.role] >= ROLE_RANK[min];

export const roleLabel: Record<Role, string> = { guest: 'Visitante', partner: 'Amor', admin: 'Administrador' };
