import compression from 'compression';
import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './env';
import { errorHandler } from './lib/http';
import { attachSession, sameOrigin } from './middleware/auth';
import { adminRouter, cronRouter } from './routes/admin';
import { authRouter } from './routes/auth';
import { apiNotFound, contentRouter } from './routes/content';
import { photosRouter } from './routes/photos';
import { pushRouter } from './routes/push';

export function createApp({ dev }: { dev: boolean }): Express {
  const app = express();
  const secure = !dev && env.appUrl.startsWith('https://');
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);

  app.use(
    helmet({
      // Em dev o Vite precisa de scripts inline e WebSocket (HMR): CSP só em produção.
      contentSecurityPolicy: dev
        ? false
        : {
            useDefaults: true,
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'"],
              imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
              connectSrc: ["'self'", 'https://api.cloudinary.com'],
              fontSrc: ["'self'", 'data:'],
              workerSrc: ["'self'", 'blob:'],
              manifestSrc: ["'self'"],
              objectSrc: ["'none'"],
              frameAncestors: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
              // Só força HTTPS quando o site realmente roda em HTTPS (permite testar via http://IP-da-rede).
              upgradeInsecureRequests: secure ? [] : null,
            },
          },
      crossOriginEmbedderPolicy: false, // imagens do Cloudinary
      strictTransportSecurity: secure ? { maxAge: 31_536_000, includeSubDomains: true } : false,
      xFrameOptions: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    next();
  });
  app.use(compression());
  app.use(cookieParser());

  /* ── API ──────────────────────────────────────────────────────────────── */
  const api = express.Router();
  api.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use('/admin/backup', express.json({ limit: '8mb' }));
  api.use(express.json({ limit: '200kb' }));
  api.use(sameOrigin);
  api.use(attachSession);

  api.get('/health', (_req, res) => void res.json({ ok: true }));
  api.use('/auth', authRouter);
  api.use('/photos', photosRouter);
  api.use('/push', pushRouter);
  api.use('/admin', adminRouter);
  api.use('/cron', cronRouter);
  api.use('/', contentRouter);
  api.use(apiNotFound);
  api.use(errorHandler);

  app.use('/api', api);
  return app;
}

/** Arquivos do build com cache agressivo para assets versionados (hash no nome). */
export function serveStatic(app: Express, dir: string) {
  app.use(
    express.static(dir, {
      extensions: ['html'], // /galeria → galeria.html
      index: 'index.html',
      setHeaders(res, path) {
        if (/[\\/]assets[\\/]/.test(path)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else if (/\.(html|webmanifest)$/.test(path) || /[\\/]sw\.js$/.test(path)) res.setHeader('Cache-Control', 'no-cache');
        else res.setHeader('Cache-Control', 'public, max-age=86400');
      },
    }),
  );
  app.use((_req, res) => res.status(404).sendFile('index.html', { root: dir }));
}
