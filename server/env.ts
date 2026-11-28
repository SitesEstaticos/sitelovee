import { existsSync } from 'node:fs';
import { z } from 'zod';

/**
 * Configuração do servidor — a ÚNICA fonte de segredos do sistema.
 * Nada daqui é enviado ao navegador, exceto valores explicitamente públicos
 * (chave pública VAPID, api_key do Cloudinary, nome do cloud).
 */

if (existsSync('.env')) process.loadEnvFile('.env');

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? def : v === 'true' || v === '1'));

const PASSWORD_HASH = /^scrypt:\d{1,2}:\d{1,2}:\d{1,2}:[\w-]+:[\w-]+$/;

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  APP_URL: z.url().optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  TIMEZONE: z.string().default('America/Sao_Paulo'),
  SITE_PRIVATE: bool(false),

  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET precisa de pelo menos 32 caracteres (use npm run setup)'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  ADMIN_PASSWORD_HASH: z.string().regex(PASSWORD_HASH, 'gere com: npm run hash-password -- "sua senha"'),
  PARTNER_PASSWORD_HASH: z
    .string()
    .regex(PASSWORD_HASH, 'gere com: npm run hash-password -- "senha do amor"')
    .optional()
    .or(z.literal('').transform(() => undefined)),

  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),

  CLOUDINARY_CLOUD_NAME: z.string().regex(/^[\w-]+$/),
  CLOUDINARY_API_KEY: z.string().regex(/^\d+$/),
  CLOUDINARY_API_SECRET: z.string().min(10),
  CLOUDINARY_FOLDER: z.string().regex(/^[\w-]+(\/[\w-]+)*$/).default('site-romantico/fotos'),

  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:admin@example.com'),

  CRON_SECRET: z.string().min(16).optional().or(z.literal('').transform(() => undefined)),
  NOTIFY_HOUR: z.coerce.number().int().min(0).max(23).default(9),

  UPLOAD_MAX_FILES: z.coerce.number().int().min(1).max(200).default(60),
  UPLOAD_MAX_FILE_MB: z.coerce.number().min(1).max(100).default(10),
});

export type Env = z.infer<typeof schema> & {
  appUrl: string;
  pushEnabled: boolean;
  /** Rodando na Vercel (variável VERCEL=1 definida pela própria plataforma). */
  onVercel: boolean;
  /** Site servido só por HTTPS (cookies Secure, HSTS). */
  httpsOnly: boolean;
};

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  • ${i.path.join('.')}: ${i.message}`);
    console.error(
      ['\n❌ Variáveis de ambiente inválidas ou ausentes:', ...lines, '', 'Copie .env.example para .env e rode `npm run setup`.\n'].join(
        '\n',
      ),
    );
    process.exit(1);
  }
  const e = parsed.data;
  const onVercel = Boolean(process.env.VERCEL);
  const appUrl = (e.APP_URL ?? `http://localhost:${e.PORT}`).replace(/\/$/, '');
  return {
    ...e,
    // Na Vercel sempre há um proxy na frente (necessário para IP real e protocolo https).
    TRUST_PROXY: e.TRUST_PROXY || (onVercel ? 1 : 0),
    appUrl,
    pushEnabled: Boolean(e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY),
    onVercel,
    httpsOnly: onVercel || appUrl.startsWith('https://'),
  };
}

export const env = load();
