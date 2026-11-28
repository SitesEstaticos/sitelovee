import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { SessionInfo } from '../../shared/types';
import { env } from '../env';
import { HttpError, parse } from '../lib/http';
import { verifyPassword } from '../lib/security';
import { clearSession, issueSession } from '../middleware/auth';

export const authRouter = Router();

// Força bruta: 10 tentativas a cada 15 minutos por IP (só conta as que falham).
const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' },
});

authRouter.get('/session', (req, res) => {
  const info: SessionInfo = {
    role: req.role,
    sitePrivate: env.SITE_PRIVATE,
    push: { enabled: env.pushEnabled, publicKey: env.pushEnabled ? env.VAPID_PUBLIC_KEY! : null },
    upload: { maxFiles: env.UPLOAD_MAX_FILES, maxFileBytes: env.UPLOAD_MAX_FILE_MB * 1024 * 1024 },
  };
  res.set('Cache-Control', 'no-store').json(info);
});

const loginSchema = z.object({ password: z.string().min(1, 'Digite a senha').max(256) });

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { password } = parse(loginSchema, req.body);

  // As duas verificações sempre rodam: o tempo de resposta não revela qual perfil existe.
  const [isAdmin, isPartner] = await Promise.all([
    verifyPassword(password, env.ADMIN_PASSWORD_HASH),
    env.PARTNER_PASSWORD_HASH ? verifyPassword(password, env.PARTNER_PASSWORD_HASH) : Promise.resolve(false),
  ]);

  const role = isAdmin ? 'admin' : isPartner ? 'partner' : null;
  if (!role) throw new HttpError(401, 'Senha incorreta');

  issueSession(res, role);
  res.json({ role });
});

authRouter.post('/logout', (_req, res) => {
  clearSession(res);
  res.status(204).end();
});
