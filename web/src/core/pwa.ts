import { registerSW } from 'virtual:pwa-register';
import { openDialog } from './dialog';
import { h, icon } from './dom';
import { isIOS, isStandalone } from './push';
import { notify } from './toast';

/* ── Service worker: cache offline + aviso de nova versão ──────────────── */

export function initServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const updateSW = registerSW({
    onNeedRefresh() {
      notify.info('Uma nova versão do site está disponível.', {
        title: 'Atualização',
        duration: 0,
        action: { label: 'Atualizar agora', onClick: () => void updateSW(true) },
      });
    },
    onOfflineReady() {
      notify.success('Pronto! O site agora também funciona sem internet.');
    },
    onRegisteredSW(_url, reg) {
      // Procura atualizações a cada hora enquanto o app fica aberto.
      if (reg) setInterval(() => void reg.update(), 60 * 60_000);
    },
  });
}

/* ── Instalação (Android/desktop: prompt nativo · iOS: instruções) ─────── */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;

export function initInstall(button: HTMLButtonElement) {
  if (isStandalone()) return;

  if (isIOS()) button.hidden = false;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    button.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    deferred = null;
    button.hidden = true;
    notify.success('App instalado! Procure o ícone do coração na sua tela inicial 💖');
  });

  button.addEventListener('click', () => void promptInstall());
}

export async function promptInstall(reason?: string) {
  if (deferred) {
    await deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    return;
  }
  showIosInstructions(reason);
}

function showIosInstructions(reason?: string) {
  const step = (n: number, ...content: (Node | string)[]) =>
    h('li', { class: 'install-step' }, h('span', { class: 'install-step__n' }, String(n)), h('span', null, ...content));

  const dialog = h(
    'dialog',
    { class: 'dialog', 'aria-labelledby': 'install-title' },
    h(
      'div',
      { class: 'dialog__body' },
      h(
        'div',
        { class: 'dialog__head' },
        h('h2', { id: 'install-title' }, 'Instalar no celular'),
        h('button', { class: 'btn btn--ghost btn--icon', type: 'button', 'data-close': true, 'aria-label': 'Fechar' }, icon('x')),
      ),
      h('p', { class: 'dialog__text' }, reason ?? 'Tenha o nosso cantinho na tela inicial, abrindo em tela cheia como um app.'),
      h(
        'ol',
        { class: 'install-steps' },
        ...(isIOS()
          ? [
              step(1, 'Abra este site no ', h('strong', null, 'Safari'), '.'),
              step(2, 'Toque em ', h('strong', null, 'Compartilhar '), icon('share'), '.'),
              step(3, 'Escolha ', h('strong', null, '“Adicionar à Tela de Início”'), '.'),
              step(4, 'Abra o app pelo ícone do coração ❤️'),
            ]
          : [
              step(1, 'Abra o menu do navegador (⋮).'),
              step(2, 'Toque em ', h('strong', null, '“Instalar app”'), ' ou ', h('strong', null, '“Adicionar à tela inicial”'), '.'),
            ]),
      ),
      h('div', { class: 'dialog__actions mt-4' }, h('button', { class: 'btn btn--primary', type: 'button', 'data-close': true }, 'Entendi')),
    ),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  openDialog(dialog);
}
