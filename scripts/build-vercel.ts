/**
 * Gera o deploy da Vercel no formato Build Output API v3 (.vercel/output):
 *   static/                 → site (dist/public) servido pela CDN
 *   functions/api.func/     → API Express empacotada num único arquivo
 *   config.json             → rotas, headers de segurança, cache e cron
 * Uso: npm run build:vercel (a Vercel roda isso sozinha no deploy).
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { cspHeader, SECURITY_HEADERS } from '../server/lib/csp';

const OUT = '.vercel/output';
const FN = `${OUT}/functions/api.func`;

if (!existsSync('dist/public/index.html')) throw new Error('Rode "npm run build:web" antes (dist/public não existe).');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(FN, { recursive: true });

// 1) Site estático
cpSync('dist/public', `${OUT}/static`, { recursive: true });

// 2) Função da API (todas as dependências embutidas → sem node_modules no runtime)
await build({
  entryPoints: ['server/vercel.ts'],
  outfile: `${FN}/index.cjs`,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: true,
  sourcemap: true,
  legalComments: 'none',
  // opcionais nativos do pacote "ws" (realtime do Supabase, não usado aqui)
  external: ['bufferutil', 'utf-8-validate'],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});
writeFileSync(
  `${FN}/.vc-config.json`,
  JSON.stringify(
    {
      runtime: 'nodejs22.x',
      handler: 'index.cjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      shouldAddSourcemapSupport: true,
      maxDuration: 30,
    },
    null,
    2,
  ),
);

// 3) Rotas, headers e cron
const pageHeaders = { 'Content-Security-Policy': cspHeader({ upgradeInsecure: true }), ...SECURITY_HEADERS };

const config = {
  version: 3,
  routes: [
    // Segurança em todas as páginas/arquivos estáticos (a API recebe os mesmos headers do helmet)
    { src: '^/(?!api/).*$', headers: pageHeaders, continue: true },
    // Cache: arquivos com hash são imutáveis; SW/manifest/HTML sempre revalidam
    { src: '^/assets/(.*)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^/(sw\\.js|manifest\\.webmanifest|theme-init\\.js|.*\\.html)$', headers: { 'Cache-Control': 'no-cache' }, continue: true },
    { src: '^/icons/(.*)$', headers: { 'Cache-Control': 'public, max-age=86400' }, continue: true },
    // API → função
    { src: '^/api/(.*)$', dest: '/api?__path=$1' },
    { handle: 'filesystem' },
    // URLs limpas: /galeria → galeria.html
    { src: '^/(galeria|admin|surpresa)/?$', dest: '/$1.html' },
    { src: '^/(.*)$', dest: '/index.html', status: 404 },
  ],
  // Lembretes diários: 12:00 UTC = 9:00 em Brasília (no plano Hobby a Vercel executa dentro dessa hora).
  crons: [{ path: '/api/cron/daily', schedule: '0 12 * * *' }],
};
writeFileSync(`${OUT}/config.json`, JSON.stringify(config, null, 2));

console.log(`✓ ${OUT} gerado (site estático + função da API + cron diário)`);
