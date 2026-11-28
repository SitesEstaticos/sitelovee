import type { Foto, SessionInfo } from '../../../shared/types';
import { confirmDialog, openDialog } from '../core/dialog';
import { append, formatBytes, h, icon } from '../core/dom';
import { notify } from '../core/toast';
import { UploadQueue, type UploadItem } from './uploader';
import '../styles/upload.css';

interface PanelOptions {
  onSaved: (fotos: Foto[]) => void;
}

const STATUS_LABEL: Record<UploadItem['status'], string> = {
  queued: 'Na fila',
  processing: 'Otimizando…',
  uploading: 'Enviando',
  saving: 'Salvando…',
  done: 'Enviada',
  error: 'Falhou',
  canceled: 'Cancelada',
};

/** Painel de upload múltiplo (arrastar e soltar, seleção múltipla, progresso por foto). */
export function openUploadPanel(session: SessionInfo, opts: PanelOptions) {
  const { maxFiles, maxFileBytes } = session.upload;
  const tiles = new Map<number, HTMLElement>();
  let savedCount = 0;

  const input = h('input', { type: 'file', accept: 'image/*,.heic,.heif', multiple: true, class: 'sr-only', id: 'upload-input' });
  const dropzone = h(
    'label',
    { class: 'dropzone', for: 'upload-input' },
    h('span', { class: 'dropzone__icon' }, icon('upload')),
    h('strong', null, 'Arraste as fotos aqui'),
    h('span', null, 'ou toque para escolher da galeria'),
    h('small', null, `Até ${maxFiles} fotos por vez · otimizadas automaticamente antes do envio`),
    input,
  );
  const summaryText = h('span', { class: 'upload-summary__text' });
  const savings = h('span', { class: 'upload-summary__savings' });
  const bar = h('div', { class: 'progress__bar' });
  const summary = h(
    'div',
    { class: 'upload-summary', hidden: true },
    h('div', { class: 'row upload-summary__row' }, summaryText, savings),
    h('div', { class: 'progress' }, bar),
  );
  const grid = h('ul', { class: 'upload-grid', 'aria-live': 'polite' });
  const retryBtn = h('button', { class: 'btn btn--soft', type: 'button', hidden: true }, icon('refresh'), 'Tentar de novo');
  const doneBtn = h('button', { class: 'btn btn--primary', type: 'button' }, 'Concluir');
  const addMoreBtn = h('button', { class: 'btn btn--ghost', type: 'button', hidden: true }, icon('plus'), 'Adicionar mais');

  const dialog = h(
    'dialog',
    { class: 'dialog dialog--wide', 'aria-labelledby': 'upload-title' },
    h(
      'div',
      { class: 'dialog__body' },
      h(
        'div',
        { class: 'dialog__head' },
        h('div', null, h('h2', { id: 'upload-title' }, 'Enviar fotos'), h('p', { class: 'muted' }, 'Elas aparecem na galeria assim que terminam de subir.')),
        h('button', { class: 'btn btn--ghost btn--icon', type: 'button', 'data-dismiss': true, 'aria-label': 'Fechar' }, icon('x')),
      ),
      dropzone,
      summary,
      grid,
      h('div', { class: 'dialog__actions mt-4' }, addMoreBtn, retryBtn, doneBtn),
    ),
  );

  const queue = new UploadQueue({
    maxFiles,
    maxFileBytes,
    onChange: (item) => {
      renderTile(item);
      renderSummary();
    },
    onSaved: (fotos) => {
      savedCount += fotos.length;
      opts.onSaved(fotos);
    },
    onIdle: () => {
      renderSummary();
      const { failed } = queue.stats();
      if (failed) notify.warning(`${failed} foto(s) não foram enviadas. Toque em “Tentar de novo”.`);
      else if (savedCount) notify.success(savedCount === 1 ? 'Foto enviada! 📷' : `${savedCount} fotos enviadas! 📷`);
      savedCount = 0;
    },
  });

  function renderSummary() {
    const s = queue.stats();
    summary.hidden = s.total === 0;
    dropzone.classList.toggle('dropzone--compact', s.total > 0);
    addMoreBtn.hidden = s.total === 0;
    summaryText.textContent = queue.busy ? `Enviando ${s.done} de ${s.total}…` : `${s.done} de ${s.total} enviadas${s.failed ? ` · ${s.failed} com erro` : ''}`;
    savings.textContent = s.final < s.original * 0.95 ? `${formatBytes(s.original)} → ${formatBytes(s.final)}` : '';
    bar.style.setProperty('--value', `${Math.round(s.progress * 100)}%`);
    retryBtn.hidden = !s.failed || queue.busy;
    doneBtn.textContent = queue.busy ? 'Continuar em segundo plano' : 'Concluir';
  }

  function renderTile(item: UploadItem) {
    let tile = tiles.get(item.id);
    if (item.status === 'canceled') {
      tile?.remove();
      tiles.delete(item.id);
      return;
    }
    if (!tile) {
      tile = h('li', { class: 'upload-tile' });
      tiles.set(item.id, tile);
      grid.append(tile);
    }
    // Só o progresso mudou: atualiza a barra sem recriar o tile (evita piscar a miniatura).
    if (tile.dataset.status === item.status && tile.dataset.thumb === String(item.thumbUrl) && tile.dataset.error === String(item.error)) {
      tile.querySelector<HTMLElement>('.progress__bar')?.style.setProperty('--value', `${Math.round(item.progress * 100)}%`);
      return;
    }
    tile.dataset.status = item.status;
    tile.dataset.thumb = String(item.thumbUrl);
    tile.dataset.error = String(item.error);
    const thumb = item.thumbUrl ? h('img', { src: item.thumbUrl, alt: '', decoding: 'async' }) : h('div', { class: 'upload-tile__placeholder skeleton' });
    const ring = h('div', { class: 'upload-tile__progress' }, h('div', { class: 'progress' }, h('div', { class: 'progress__bar' })));
    (ring.querySelector('.progress__bar') as HTMLElement).style.setProperty('--value', `${Math.round(item.progress * 100)}%`);

    const actions =
      item.status === 'error'
        ? h('button', { class: 'upload-tile__btn', type: 'button', title: 'Tentar de novo', 'aria-label': 'Tentar de novo', onclick: () => queue.retry(item.id) }, icon('refresh'))
        : item.status === 'queued' || item.status === 'processing' || item.status === 'uploading'
          ? h('button', { class: 'upload-tile__btn', type: 'button', title: 'Remover', 'aria-label': 'Remover', onclick: () => queue.cancel(item.id) }, icon('x'))
          : null;

    tile.replaceChildren();
    append(tile, [
      thumb,
      item.status === 'done' ? h('span', { class: 'upload-tile__done' }, icon('check')) : null,
      item.status === 'uploading' || item.status === 'processing' || item.status === 'saving' ? ring : null,
      actions,
      h('span', { class: 'upload-tile__label', title: item.error ?? item.file.name }, item.error ?? STATUS_LABEL[item.status]),
    ]);
  }

  function addFiles(files: FileList | File[]) {
    const list = [...files];
    if (!list.length) return;
    const { rejected } = queue.add(list);
    if (rejected.length) {
      const reasons = [...new Set(rejected.map((r) => r.reason))].join(', ');
      notify.warning(`${rejected.length} arquivo(s) ignorado(s): ${reasons}.`);
    }
  }

  input.addEventListener('change', () => {
    if (input.files) addFiles(input.files);
    input.value = '';
  });
  addMoreBtn.addEventListener('click', () => input.click());
  retryBtn.addEventListener('click', () => queue.retryFailed());

  // Arrastar e soltar (desktop)
  for (const ev of ['dragenter', 'dragover'] as const)
    dialog.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.add('dropzone--over');
    });
  for (const ev of ['dragleave', 'drop'] as const)
    dialog.addEventListener(ev, (e) => {
      e.preventDefault();
      if (ev === 'dragleave' && dialog.contains((e as DragEvent).relatedTarget as Node)) return;
      dropzone.classList.remove('dropzone--over');
    });
  dialog.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files) addFiles(e.dataTransfer.files);
  });

  // Colar imagens (Ctrl+V)
  const onPaste = (e: ClipboardEvent) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) addFiles(files);
  };
  document.addEventListener('paste', onPaste);

  // Aviso ao fechar a aba no meio do envio
  const beforeUnload = (e: BeforeUnloadEvent) => {
    if (queue.busy) e.preventDefault();
  };
  window.addEventListener('beforeunload', beforeUnload);

  const close = () => {
    dialog.close();
  };
  doneBtn.addEventListener('click', close);
  dialog.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    if (!t.closest('[data-dismiss]')) return;
    if (queue.busy && !(await confirmDialog({ title: 'Cancelar o envio?', message: 'As fotos que ainda não subiram serão descartadas.', confirmText: 'Cancelar envio', cancelText: 'Continuar enviando', danger: true }))) return;
    queue.cancelAll();
    close();
  });
  dialog.addEventListener('cancel', (e) => {
    if (queue.busy) e.preventDefault(); // ESC não interrompe um envio em andamento
  });
  dialog.addEventListener('close', () => {
    // Fechar com envio em andamento = continua em segundo plano; limpa ao terminar.
    const cleanup = () => {
      document.removeEventListener('paste', onPaste);
      window.removeEventListener('beforeunload', beforeUnload);
      queue.dispose();
      dialog.remove();
    };
    if (!queue.busy) return cleanup();
    notify.info('O envio continua em segundo plano. Não feche esta página até terminar.');
    const wait = window.setInterval(() => {
      if (!queue.busy) {
        window.clearInterval(wait);
        cleanup();
      }
    }, 1000);
  });

  document.body.append(dialog);
  openDialog(dialog);
  renderSummary();
}
