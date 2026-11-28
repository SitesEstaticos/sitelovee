/**
 * Contrato da API — compartilhado entre o servidor e o navegador.
 * Não coloque segredos nem lógica de servidor aqui: este arquivo vai para o bundle público.
 */

/**
 * Perfis de segurança.
 *  - guest:   visitante sem login. Lê o conteúdo público (se o site não for privado)
 *             e envia recadinhos que ficam pendentes de aprovação.
 *  - partner: o(a) amor. Recadinhos publicados direto, envia fotos, recebe notificações.
 *  - admin:   acesso total (configurações, moderação, exclusões, backup, notificações).
 */
export type Role = 'guest' | 'partner' | 'admin';

export const ROLE_RANK: Record<Role, number> = { guest: 0, partner: 1, admin: 2 };

export interface SessionInfo {
  role: Role;
  /** Quando true, nada é exibido sem login (partner/admin). */
  sitePrivate: boolean;
  push: { enabled: boolean; publicKey: string | null };
  upload: { maxFiles: number; maxFileBytes: number };
}

export interface SiteConfig {
  nome_casal: string;
  /** Datas sem horário no formato YYYY-MM-DD (fuso local do casal). */
  inicio_relacionamento: string;
  ultima_vez_vistos: string;
  proximo_encontro: string;
}

export type Autor = 'Amor' | 'Eu';

export interface Recadinho {
  id: number;
  autor: Autor;
  mensagem: string;
  aprovado: boolean;
  criado_em: string;
}

export interface Foto {
  id: number;
  legenda: string | null;
  width: number | null;
  height: number | null;
  criado_em: string;
  /** URLs otimizadas (f_auto, q_auto) geradas pelo servidor. */
  thumb: string;
  medium: string;
  full: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  nextOffset: number | null;
}

export interface EventoAgenda {
  id: number;
  titulo: string;
  data: string;
  mensagem: string | null;
}

/** Parâmetros assinados pelo servidor para upload direto ao Cloudinary. */
export interface UploadSignature {
  uploadUrl: string;
  /** Campos a enviar junto com o arquivo, exatamente como recebidos (inclui api_key e signature). */
  params: Record<string, string>;
  /** Momento (ms epoch) a partir do qual a assinatura deve ser renovada. */
  expiresAt: number;
}

/** Resposta do Cloudinary repassada ao servidor para verificação + registro. */
export interface UploadedAsset {
  public_id: string;
  version: number;
  signature: string;
  width: number;
  height: number;
  bytes: number;
  format: string;
}

/* ── Surpresas direcionadas ────────────────────────────────────────────── */

/** Perfis que têm identidade própria (podem enviar e receber surpresas). */
export type MemberRole = Exclude<Role, 'guest'>;

/** Surpresa que EU recebi (só aparece a partir da data de revelação). */
export interface SurpresaRecebida {
  id: number;
  titulo: string | null;
  mensagem: string;
  revelar_em: string;
  aberta_em: string | null;
  criado_em: string;
}

/** Surpresa que EU enviei: sem o conteúdo — quem envia não lê. */
export interface SurpresaEnviada {
  id: number;
  titulo: string | null;
  revelar_em: string;
  aberta_em: string | null;
  criado_em: string;
}

export interface SurpresasResponse {
  /** Data de hoje (AAAA-MM-DD) no fuso do casal, segundo o servidor. */
  hoje: string;
  recebidas: SurpresaRecebida[];
  enviadas: SurpresaEnviada[];
}

export type PushAudience = 'all' | 'members' | 'admins' | 'partners';

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  image?: string;
}

export interface BackupFile {
  version: 2;
  exportedAt: string;
  config: SiteConfig;
  recadinhos: Omit<Recadinho, 'id'>[];
  fotos: { public_id: string | null; url: string; legenda: string | null; criado_em: string }[];
  agenda: Omit<EventoAgenda, 'id'>[];
}

export interface ApiErrorBody {
  error: string;
  details?: unknown;
}
