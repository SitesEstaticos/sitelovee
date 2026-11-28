import { h, icon } from './dom';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

interface ToastOptions {
  title?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
}

const ICONS: Record<ToastKind, string> = { success: 'check', error: 'x', warning: 'alert', info: 'heart' };
const MAX_VISIBLE = 4;

function container(): HTMLElement {
  let el = document.querySelector<HTMLElement>('.toasts');
  if (!el) {
    el = h('div', { class: 'toasts', role: 'region', 'aria-label': 'Notificações', 'aria-live': 'polite' });
    document.body.append(el);
  }
  return el;
}

/** Notificação dentro do app (complementa as notificações push do sistema). */
export function toast(kind: ToastKind, message: string, opts: ToastOptions = {}): () => void {
  const root = container();
  const duration = opts.duration ?? (kind === 'error' ? 6000 : opts.action ? 10000 : 3800);

  let timer: number | undefined;
  const dismiss = () => {
    window.clearTimeout(timer);
    el.dataset.leaving = 'true';
    el.addEventListener('animationend', () => el.remove(), { once: true });
  };

  const el = h(
    'div',
    { class: `toast toast--${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    h('span', { class: 'toast__icon' }, icon(ICONS[kind])),
    h(
      'div',
      { class: 'toast__body' },
      opts.title ? h('div', { class: 'toast__title' }, opts.title) : null,
      h('div', { class: opts.title ? 'toast__msg' : '' }, message),
      opts.action
        ? h(
            'div',
            { class: 'toast__action' },
            h(
              'button',
              {
                class: 'btn btn--soft btn--sm',
                type: 'button',
                onclick: () => {
                  opts.action!.onClick();
                  dismiss();
                },
              },
              opts.action.label,
            ),
          )
        : null,
    ),
    h('button', { class: 'toast__close', type: 'button', 'aria-label': 'Fechar', onclick: dismiss }, icon('x')),
  );

  // pausa enquanto o usuário interage
  el.addEventListener('pointerenter', () => window.clearTimeout(timer));
  el.addEventListener('pointerleave', () => (timer = window.setTimeout(dismiss, 2000)));

  root.append(el);
  while (root.children.length > MAX_VISIBLE) root.firstElementChild?.remove();
  if (duration > 0) timer = window.setTimeout(dismiss, duration);
  return dismiss;
}

export const notify = {
  success: (m: string, o?: ToastOptions) => toast('success', m, o),
  error: (m: string, o?: ToastOptions) => toast('error', m, o),
  warning: (m: string, o?: ToastOptions) => toast('warning', m, o),
  info: (m: string, o?: ToastOptions) => toast('info', m, o),
};
