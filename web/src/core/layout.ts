import type { Role, SessionInfo } from '../../../shared/types';
import { errorMessage } from './api';
import { confirmDialog, openDialog } from './dialog';
import { $, $$, h, icon, setIcon, withLoading } from './dom';
import { disablePush, enablePush, getPushState, resyncPush, type PushState } from './push';
import { initInstall, initServiceWorker, promptInstall } from './pwa';
import { getSession, hasRole, login, logout, roleLabel } from './session';
import { initTheme, toggleTheme } from './theme';
import { notify, type ToastKind } from './toast';

/* ── Mensagens que sobrevivem a um reload (ex.: "Bem-vindo") ───────────── */

const FLASH_KEY = 'flash';
export function flash(kind: ToastKind, message: string) {
  sessionStorage.setItem(FLASH_KEY, JSON.stringify({ kind, message }));
}
function showFlash() {
  const raw = sessionStorage.getItem(FLASH_KEY);
  if (!raw) return;
  sessionStorage.removeItem(FLASH_KEY);
  try {
    const { kind, message } = JSON.parse(raw) as { kind: ToastKind; message: string };
    notify[kind](message);
  } catch {
    /* ignora */
  }
}

/* ── Nome do casal no cabeçalho ────────────────────────────────────────── */

export function setCoupleName(name: string) {
  for (const el of $$('[data-couple-name]')) el.textContent = name;
}

/* ── Login / logout ────────────────────────────────────────────────────── */

async function doLogin(form: HTMLFormElement) {
  const input = form.elements.namedItem('password') as HTMLInputElement;
  if (!input.value) return input.focus();
  await withLoading(form.querySelector('button[type="submit"]'), async () => {
    try {
      const s = await login(input.value);
      await Promise.all([resyncPush(s), clearDataCache()]);
      flash('success', s.role === 'admin' ? 'Bem-vindo(a) de volta ✨' : 'Que bom te ver por aqui, meu amor 💖');
      location.reload();
    } catch (err) {
      input.value = '';
      input.focus();
      notify.error(errorMessage(err));
    }
  });
}

export function openLogin() {
  const dialog = $<HTMLDialogElement>('#login-dialog');
  openDialog(dialog);
  setTimeout(() => (dialog.querySelector('input[type="password"]') as HTMLInputElement | null)?.focus(), 50);
}

/** Dados da API em cache são do perfil anterior: descarta ao trocar de sessão. */
const clearDataCache = () => ('caches' in window ? caches.delete('api-v1').catch(() => false) : Promise.resolve(false));

async function doLogout() {
  const s = await logout();
  await clearDataCache();
  await resyncPush(s);
  flash('info', 'Você saiu da sua conta.');
  if (location.pathname.startsWith('/admin')) location.href = '/';
  else location.reload();
}

/* ── Sino de notificações ──────────────────────────────────────────────── */

async function updatePushButton(btn: HTMLButtonElement, session: SessionInfo): Promise<PushState> {
  const state = await getPushState(session);
  btn.hidden = state === 'disabled' || state === 'unsupported';
  btn.dataset.state = state;
  setIcon(btn, state === 'on' ? 'bell' : state === 'denied' ? 'bell-off' : 'bell');
  const label =
    state === 'on' ? 'Notificações ativadas' : state === 'denied' ? 'Notificações bloqueadas' : 'Ativar notificações';
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.setAttribute('aria-pressed', String(state === 'on'));
  return state;
}

export async function turnOnPush(session: SessionInfo, btn?: HTMLButtonElement) {
  try {
    await enablePush(session);
    notify.success('Notificações ativadas! Você vai receber um teste agora 🔔');
  } catch (err) {
    notify.error(errorMessage(err));
  }
  if (btn) await updatePushButton(btn, session);
}

async function onPushClick(btn: HTMLButtonElement, session: SessionInfo) {
  const state = btn.dataset.state as PushState;
  if (state === 'ios-install') return promptInstall('No iPhone, as notificações só funcionam com o app instalado na tela de início.');
  if (state === 'denied')
    return notify.warning('As notificações estão bloqueadas. Libere nas configurações do navegador (ícone de cadeado na barra de endereço).', {
      duration: 8000,
    });
  if (state === 'on') {
    const ok = await confirmDialog({ title: 'Desativar notificações?', message: 'Este aparelho deixará de receber avisos de recadinhos, fotos e datas especiais.', confirmText: 'Desativar' });
    if (!ok) return;
    await disablePush();
    notify.info('Notificações desativadas neste aparelho.');
    return void updatePushButton(btn, session);
  }
  await withLoading(btn, () => turnOnPush(session, btn));
}

/** Convite gentil (uma vez) para ativar notificações — precisa de um clique do usuário. */
function invitePush(session: SessionInfo, btn: HTMLButtonElement) {
  if (localStorage.getItem('push_invited') || session.role === 'guest') return;
  setTimeout(async () => {
    if ((await getPushState(session)) !== 'off') return;
    localStorage.setItem('push_invited', '1');
    notify.info('Quer ser avisado(a) quando chegar recadinho, foto nova ou uma data especial?', {
      title: 'Notificações',
      action: { label: 'Ativar notificações', onClick: () => void turnOnPush(session, btn) },
    });
  }, 12_000);
}

/* ── Portão: site privado ou área restrita ─────────────────────────────── */

function renderGate(session: SessionInfo, minRole: Role) {
  const main = $('#main');
  const loggedButLow = session.role !== 'guest';
  const form = h(
    'form',
    { class: 'stack', novalidate: true },
    h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'nosso-amor', hidden: true }),
    h(
      'label',
      { class: 'field' },
      h('span', { class: 'sr-only' }, 'Senha'),
      h('input', { class: 'input', type: 'password', name: 'password', placeholder: 'Senha', autocomplete: 'current-password', required: true }),
    ),
    h('button', { class: 'btn btn--primary btn--lg btn--block', type: 'submit' }, icon('log-in'), 'Entrar'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void doLogin(form);
  });

  main.replaceChildren(
    h(
      'section',
      { class: 'gate' },
      h(
        'div',
        { class: 'card card--elevated gate__card' },
        h('div', { class: 'gate__icon' }, icon('lock')),
        h('h1', null, minRole === 'admin' ? 'Área restrita' : 'Só para nós dois'),
        h(
          'p',
          null,
          loggedButLow
            ? `Você entrou como ${roleLabel[session.role]}. Esta área é exclusiva do administrador.`
            : minRole === 'admin'
              ? 'Entre com a senha de administrador para continuar.'
              : 'Este cantinho é privado. Digite a senha para entrar.',
        ),
        loggedButLow
          ? h('button', { class: 'btn btn--soft btn--block', type: 'button', onclick: () => void doLogout() }, icon('log-out'), 'Sair e trocar de perfil')
          : form,
      ),
    ),
  );
  if (!loggedButLow) (form.querySelector('input[type="password"]') as HTMLInputElement).focus();
}

/* ── Boot de cada página ───────────────────────────────────────────────── */

export interface BootOptions {
  /** Perfil mínimo para ver a página (padrão: guest, respeitando SITE_PRIVATE). */
  minRole?: Role;
}

/**
 * Inicializa o layout comum. Retorna a sessão, ou null quando a página
 * está bloqueada para o perfil atual (o portão de login já foi exibido).
 */
export async function boot(opts: BootOptions = {}): Promise<SessionInfo | null> {
  const page = document.body.dataset.page;
  for (const a of $$('[data-nav]')) if (a.dataset.nav === page) a.setAttribute('aria-current', 'page');
  for (const el of $$('[data-year]')) el.textContent = String(new Date().getFullYear());

  const themeBtn = document.querySelector<HTMLButtonElement>('[data-action="theme"]');
  if (themeBtn) {
    initTheme((t) => setIcon(themeBtn, t === 'dark' ? 'sun' : 'moon'));
    themeBtn.addEventListener('click', () => setIcon(themeBtn, toggleTheme() === 'dark' ? 'sun' : 'moon'));
  }

  const loginForm = document.querySelector<HTMLFormElement>('#login-form');
  loginForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    void doLogin(loginForm);
  });
  document.querySelector('[data-action="login"]')?.addEventListener('click', openLogin);
  document.querySelector('[data-action="logout"]')?.addEventListener('click', () => void doLogout());

  initServiceWorker();
  const installBtn = document.querySelector<HTMLButtonElement>('[data-action="install"]');
  if (installBtn) initInstall(installBtn);
  showFlash();

  const session = await getSession();
  document.documentElement.dataset.role = session.role;

  const isMember = session.role !== 'guest';
  for (const el of $$('[data-action="login"]')) el.hidden = isMember;
  for (const el of $$('[data-action="logout"]')) {
    el.hidden = !isMember;
    el.title = `Sair (${roleLabel[session.role]})`;
  }
  for (const el of $$<HTMLElement>('[data-min-role]')) el.hidden = !hasRole(session, el.dataset.minRole as Role);

  const minRole: Role = opts.minRole ?? (session.sitePrivate ? 'partner' : 'guest');
  if (!hasRole(session, minRole)) {
    renderGate(session, minRole);
    return null;
  }

  // Sino só aparece para quem pode receber (no site privado, visitantes não).
  const pushBtn = document.querySelector<HTMLButtonElement>('[data-action="push"]');
  if (pushBtn && !(session.sitePrivate && session.role === 'guest')) {
    pushBtn.addEventListener('click', () => void onPushClick(pushBtn, session));
    void updatePushButton(pushBtn, session).then(() => invitePush(session, pushBtn));
  }
  return session;
}
