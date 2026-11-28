/// <reference lib="webworker" />
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import type { PushPayload } from '../../../shared/types';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

/* ── App shell: HTML/CSS/JS/ícones versionados pelo build ──────────────── */

precacheAndRoute(self.__WB_MANIFEST, {
  cleanURLs: true, // /galeria → galeria.html
  ignoreURLParametersMatching: [/^utm_/, /^origem$/, /^fbclid$/],
});
cleanupOutdatedCaches();

// Navegação offline para rotas desconhecidas → página inicial do cache.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }));

/* ── Dados da API: rede primeiro, cache como reserva (funciona offline) ── */

const API_CACHE = 'api-v1';
registerRoute(
  ({ url, request }) => request.method === 'GET' && url.origin === self.location.origin && /^\/api\/(config|messages|agenda|photos)$/.test(url.pathname),
  new NetworkFirst({
    cacheName: API_CACHE,
    networkTimeoutSeconds: 5,
    plugins: [new ExpirationPlugin({ maxEntries: 40, maxAgeSeconds: 7 * 86400 })],
  }),
);

/* ── Fotos do Cloudinary: cache primeiro (URLs são imutáveis por versão) ── */

registerRoute(
  ({ url, request }) => request.destination === 'image' && url.hostname === 'res.cloudinary.com',
  new CacheFirst({
    cacheName: 'fotos-v1',
    plugins: [
      // <img> de outro domínio gera resposta "opaca" (status 0): precisa ser liberada explicitamente.
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 150, maxAgeSeconds: 30 * 86400, purgeOnQuotaError: true }),
    ],
  }),
);

/* ── Ciclo de vida ─────────────────────────────────────────────────────── */

// O service worker da v1 guardava o site antigo em cache para sempre ("site-romantico-v1").
// Se ele existir, este SW assume na hora (sem esperar o "Atualizar"), apaga o cache velho
// e recarrega as abas abertas — que passam a mostrar a v2.
const LEGACY_CACHE = /^site-romantico-v\d+$/;
const hasLegacyCache = async () => (await caches.keys()).some((k) => LEGACY_CACHE.test(k));

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (await hasLegacyCache()) await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const legacy = (await caches.keys()).filter((k) => LEGACY_CACHE.test(k));
      if (!legacy.length) return;
      await Promise.all(legacy.map((k) => caches.delete(k)));
      await self.clients.claim();
      const windows = await self.clients.matchAll({ type: 'window' });
      await Promise.all(windows.map((w) => w.navigate(w.url).catch(() => null)));
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
  if (event.data?.type === 'CLEAR_DATA_CACHE') event.waitUntil(caches.delete(API_CACHE));
});
clientsClaim();

/* ── Notificações push ─────────────────────────────────────────────────── */

self.addEventListener('push', (event) => {
  let data: PushPayload;
  try {
    data = event.data?.json() as PushPayload;
  } catch {
    data = { title: 'Nosso Amor', body: event.data?.text() ?? '' };
  }

  const options: NotificationOptions & { image?: string; vibrate?: number[]; renotify?: boolean } = {
    body: data.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    tag: data.tag,
    renotify: Boolean(data.tag),
    data: { url: data.url ?? '/' },
    vibrate: [80, 40, 80],
    lang: 'pt-BR',
  };
  if (data.image) options.image = data.image;

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(data.title || 'Nosso Amor', options);
      // Atualiza o cache de dados para o conteúdo novo já aparecer ao abrir.
      await caches.delete(API_CACHE);
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data as { url?: string })?.url ?? '/', self.location.origin);
  if (target.origin !== self.location.origin) return; // só links internos

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (existing) {
        await existing.focus();
        if (new URL(existing.url).href !== target.href) await existing.navigate(target.href).catch(() => null);
        return;
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});

// O navegador pode trocar a inscrição (expiração/rotação): reinscreve e avisa o servidor.
self.addEventListener('pushsubscriptionchange', (event) => {
  const e = event as Event & { oldSubscription?: PushSubscription | null; waitUntil(p: Promise<unknown>): void };
  e.waitUntil(
    (async () => {
      const key = e.oldSubscription?.options.applicationServerKey;
      if (!key) return;
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(sub.toJSON()),
      });
    })(),
  );
});
