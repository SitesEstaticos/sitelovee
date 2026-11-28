import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const root = path.resolve(import.meta.dirname, 'web');
const partialsDir = path.join(root, 'partials');

/**
 * Includes de HTML em build-time: <!-- @include header --> → web/partials/header.html.
 * Header/rodapé compartilhados sem JavaScript e sem "piscar" o layout.
 */
function htmlPartials(): Plugin {
  const INCLUDE = /<!--\s*@include\s+([\w-]+)\s*-->/g;
  const expand = (html: string, depth = 0): string => {
    if (depth > 5) throw new Error('html-partials: includes aninhados demais');
    return html.replace(INCLUDE, (_m, name: string) =>
      expand(readFileSync(path.join(partialsDir, `${name}.html`), 'utf8'), depth + 1),
    );
  };
  return {
    name: 'html-partials',
    transformIndexHtml: { order: 'pre', handler: (html) => expand(html) },
    configureServer(server) {
      server.watcher.add(partialsDir);
      server.watcher.on('change', (file) => {
        if (file.startsWith(partialsDir)) server.ws.send({ type: 'full-reload' });
      });
    },
  };
}

export default defineConfig({
  root,
  publicDir: path.join(root, 'public'),
  // Nenhuma variável de ambiente é exposta ao navegador por acidente:
  // só as com prefixo PUBLIC_ (e não usamos nenhuma).
  envPrefix: 'PUBLIC_',
  envDir: path.join(root, 'env-publico-inexistente'),
  plugins: [
    htmlPartials(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      injectRegister: false,
      registerType: 'prompt',
      manifestFilename: 'manifest.webmanifest',
      manifest: {
        id: '/',
        name: 'Nosso Amor',
        short_name: 'Nosso Amor',
        description: 'Nossa história, nossas fotos e recadinhos — sempre no seu bolso.',
        lang: 'pt-BR',
        dir: 'ltr',
        start_url: '/?origem=app',
        scope: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'portrait',
        background_color: '#fbf7f4',
        theme_color: '#5c122d',
        categories: ['lifestyle', 'social'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Galeria', url: '/galeria', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Deixar um recadinho', short_name: 'Recadinho', url: '/#recadinhos', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Surpresa', url: '/surpresa', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
        ],
      },
      injectManifest: {
        // Só as fontes latinas entram no precache (as demais faixas unicode nunca são usadas).
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}', 'assets/*-latin-*.woff2'],
        globIgnores: ['**/node_modules/**'],
      },
      devOptions: { enabled: true, type: 'module' },
    }),
  ],
  server: {
    fs: { allow: [root, path.resolve(import.meta.dirname, 'shared'), path.resolve(import.meta.dirname, 'node_modules')] },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      input: {
        index: path.join(root, 'index.html'),
        galeria: path.join(root, 'galeria.html'),
        admin: path.join(root, 'admin.html'),
        surpresa: path.join(root, 'surpresa.html'),
      },
    },
  },
});
