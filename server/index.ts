import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, serveStatic } from './app';
import { env } from './env';
import { startScheduler } from './services/scheduler';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function startServer({ dev }: { dev: boolean }) {
  const app = createApp({ dev });

  if (dev) {
    // Vite como middleware: front-end com HMR e API no MESMO servidor/porta.
    const { createServer: createVite } = await import('vite');
    const vite = await createVite({ configFile: path.join(root, 'vite.config.ts'), server: { middlewareMode: true }, appType: 'mpa' });
    // URLs limpas também em dev: /galeria → /galeria.html
    app.use((req, _res, next) => {
      if (req.method === 'GET' && /^\/[a-z-]+$/.test(req.path) && existsSync(path.join(root, 'web', `${req.path}.html`))) {
        req.url = req.url.replace(req.path, `${req.path}.html`);
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const publicDir = path.join(root, 'dist', 'public');
    if (!existsSync(publicDir)) throw new Error('Build não encontrado. Rode `npm run build` antes de `npm start`.');
    serveStatic(app, publicDir);
  }

  const server = createServer(app);
  server.listen(env.PORT, () => {
    console.log(`\n💖 Site romântico ${dev ? '(dev)' : ''} em ${env.appUrl}`);
    console.log(`   perfil privado: ${env.SITE_PRIVATE ? 'sim' : 'não'} · push: ${env.pushEnabled ? 'ativo' : 'desativado'}\n`);
  });
  startScheduler();

  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
