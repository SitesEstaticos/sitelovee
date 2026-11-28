import { h, icon } from './dom';

/** Abre um <dialog> com fechamento por ESC, clique fora e botões [data-close]. */
export function wireDialog(dialog: HTMLDialogElement) {
  if (dialog.dataset.wired) return;
  dialog.dataset.wired = 'true';
  dialog.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target === dialog || target.closest('[data-close]')) dialog.close();
  });
}

export function openDialog(dialog: HTMLDialogElement) {
  wireDialog(dialog);
  if (!dialog.open) dialog.showModal();
}

interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

/** Substitui window.confirm por um diálogo acessível e no visual do site. */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    let result = false;
    const ok = h(
      'button',
      { class: `btn ${opts.danger ? 'btn--danger-solid' : 'btn--primary'}`, type: 'button', onclick: () => ((result = true), dialog.close()) },
      opts.danger ? icon('trash') : null,
      opts.confirmText ?? 'Confirmar',
    );
    const dialog = h(
      'dialog',
      { class: 'dialog dialog--center', 'aria-labelledby': 'confirm-title' },
      h(
        'div',
        { class: 'dialog__body' },
        h('div', { class: 'dialog__head' }, h('h2', { id: 'confirm-title' }, opts.title)),
        opts.message ? h('p', { class: 'dialog__text' }, opts.message) : null,
        h(
          'div',
          { class: 'dialog__actions' },
          h('button', { class: 'btn btn--ghost', type: 'button', 'data-close': true }, opts.cancelText ?? 'Cancelar'),
          ok,
        ),
      ),
    );
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    openDialog(dialog);
    ok.focus();
  });
}

/** Substitui window.prompt. Resolve com o texto digitado ou null se cancelar. */
export function promptDialog(opts: { title: string; label: string; value?: string; maxLength?: number; confirmText?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null;
    const input = h('input', { class: 'input', value: opts.value ?? '', maxlength: opts.maxLength ?? 200 });
    const form = h(
      'form',
      { class: 'dialog__body' },
      h('div', { class: 'dialog__head' }, h('h2', { id: 'prompt-title' }, opts.title)),
      h('label', { class: 'field' }, h('span', { class: 'field__label' }, opts.label), input),
      h(
        'div',
        { class: 'dialog__actions' },
        h('button', { class: 'btn btn--ghost', type: 'button', 'data-close': true }, 'Cancelar'),
        h('button', { class: 'btn btn--primary', type: 'submit' }, opts.confirmText ?? 'Salvar'),
      ),
    );
    const dialog = h('dialog', { class: 'dialog dialog--center', 'aria-labelledby': 'prompt-title' }, form);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      result = input.value.trim();
      dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    openDialog(dialog);
    input.select();
  });
}
