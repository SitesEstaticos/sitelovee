import type { SessionInfo } from '../../../shared/types';
import { api, pushEndpointStore } from './api';

/**
 * Notificações push (Web Push + VAPID).
 * Observação: no iPhone/iPad o push só funciona com o site INSTALADO na tela de início (iOS 16.4+).
 */

export type PushState = 'unsupported' | 'disabled' | 'ios-install' | 'denied' | 'off' | 'on';

export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 8000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export async function getPushState(session: SessionInfo): Promise<PushState> {
  if (!session.push.enabled || !session.push.publicKey) return 'disabled';
  if (isIOS() && !isStandalone()) return 'ios-install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return (await currentSubscription()) && Notification.permission === 'granted' ? 'on' : 'off';
}

export async function enablePush(session: SessionInfo): Promise<void> {
  if (!session.push.publicKey) throw new Error('Notificações indisponíveis no momento');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Permissão de notificações não concedida');

  const reg = await registration();
  if (!reg) throw new Error('Service worker indisponível — recarregue a página');

  const key = urlBase64ToUint8Array(session.push.publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Se as chaves VAPID do servidor mudaram, a inscrição antiga não serve mais.
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });

  await api.post('/push/subscribe', sub.toJSON());
  pushEndpointStore.set(sub.endpoint);
  await api.post('/push/test', sub.toJSON()).catch(() => {});
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (sub) {
    await api.post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  }
  pushEndpointStore.set(null);
}

/** Atualiza o perfil associado à inscrição deste aparelho (após login/logout). */
export async function resyncPush(session: SessionInfo): Promise<void> {
  if (!supported() || !session.push.enabled) return;
  const sub = await currentSubscription();
  if (!sub) return;
  if (session.sitePrivate && session.role === 'guest') {
    await disablePush();
    return;
  }
  await api.post('/push/subscribe', sub.toJSON()).catch(() => {});
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}
