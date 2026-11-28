import type { Foto, Page, SessionInfo } from '../../../shared/types';
import { api, errorMessage } from '../core/api';
import { $, emptyState, h } from '../core/dom';
import { boot } from '../core/layout';
import { hasRole } from '../core/session';
import { notify } from '../core/toast';

const PAGE_SIZE = 48;

const state = {
  fotos: [] as Foto[],
  total: 0,
  nextOffset: 0 as number | null,
  loading: false,
};

async function init(session: SessionInfo) {
  const grid = $('[data-gallery]');
  const lightbox = new Lightbox($<HTMLDialogElement>('[data-lightbox]'), () => loadMore(grid));

  grid.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (btn) lightbox.open(Number(btn.dataset.index));
  });

  if (hasRole(session, 'partner')) {
    const uploadBtn = $<HTMLButtonElement>('[data-upload]');
    uploadBtn.hidden = false;
    const open = async () => {
      const { openUploadPanel } = await import('../upload/upload-panel'); // carregado sob demanda
      openUploadPanel(session, { onSaved: (fotos) => prepend(grid, fotos) });
    };
    uploadBtn.addEventListener('click', () => void open());
    if (location.hash === '#enviar') void open();
  }

  await loadMore(grid);

  // Rolagem infinita
  const sentinel = $('[data-sentinel]');
  new IntersectionObserver((entries) => entries[0]?.isIntersecting && void loadMore(grid), { rootMargin: '800px' }).observe(sentinel);
}

function updateTotal() {
  $('[data-total]').textContent = state.total === 1 ? '1 foto' : `${state.total.toLocaleString('pt-BR')} fotos`;
}

function tile(f: Foto, index: number, isNew = false): HTMLElement {
  const img = h('img', {
    src: f.thumb,
    alt: f.legenda ?? 'Foto do casal',
    loading: 'lazy',
    decoding: 'async',
    width: 480,
    height: 480,
  });
  img.addEventListener('load', () => (img.dataset.loaded = 'true'), { once: true });
  return h(
    'li',
    { class: `gallery__item${isNew ? ' gallery__item--new' : ''}` },
    h('button', { type: 'button', 'data-index': index, 'aria-label': `Abrir ${f.legenda ?? `foto ${index + 1}`}` }, img),
  );
}

async function loadMore(grid: HTMLElement): Promise<void> {
  if (state.loading || state.nextOffset === null) return;
  state.loading = true;
  const spinner = h('li', { class: 'gallery-loading', 'aria-label': 'Carregando' }, h('span', { class: 'spinner' }));
  if (state.fotos.length) grid.append(spinner);
  try {
    const page = await api.get<Page<Foto>>(`/photos?offset=${state.nextOffset}&limit=${PAGE_SIZE}`);
    const start = state.fotos.length;
    state.fotos.push(...page.items);
    state.total = page.total;
    state.nextOffset = page.nextOffset;
    grid.append(...page.items.map((f, i) => tile(f, start + i)));
    updateTotal();
    if (!state.fotos.length) {
      grid.replaceChildren(
        emptyState(
          'image',
          'A galeria ainda está vazia',
          session && hasRole(session, 'partner')
            ?'Toque em “Enviar fotos” para adicionar várias de uma vez.'
            : 'Em breve teremos muitas memórias por aqui.',
        ),
      );
    }
  } catch (err) {
    notify.error(errorMessage(err));
  } finally {
    spinner.remove();
    state.loading = false;
  }
}

/** Fotos recém-enviadas entram no topo sem recarregar a página. */
function prepend(grid: HTMLElement, fotos: Foto[]) {
  if (!fotos.length) return;
  grid.querySelector('.empty')?.remove();
  state.fotos.unshift(...fotos);
  state.total += fotos.length;
  if (state.nextOffset !== null) state.nextOffset += fotos.length;
  // reindexa (os índices mudaram)
  grid.replaceChildren(...state.fotos.map((f, i) => tile(f, i, i < fotos.length)));
  updateTotal();
}

/* ── Lightbox ──────────────────────────────────────────────────────────── */

class Lightbox {
  private index = 0;
  private img: HTMLImageElement;

  constructor(
    private dialog: HTMLDialogElement,
    private needMore: () => Promise<void>,
  ) {
    this.img = $<HTMLImageElement>('[data-lb-img]', dialog);
    $('[data-lb-close]', dialog).addEventListener('click', () => dialog.close());
    $('[data-lb-prev]', dialog).addEventListener('click', () => this.step(-1));
    $('[data-lb-next]', dialog).addEventListener('click', () => this.step(1));
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') this.step(-1);
      if (e.key === 'ArrowRight') this.step(1);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog || (e.target as HTMLElement).classList.contains('lightbox__figure')) dialog.close();
    });
    this.img.addEventListener('load', () => (this.img.dataset.loading = 'false'));

    let x0: number | null = null;
    let y0 = 0;
    dialog.addEventListener('pointerdown', (e) => {
      x0 = e.clientX;
      y0 = e.clientY;
    });
    dialog.addEventListener('pointerup', (e) => {
      if (x0 === null) return;
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) this.step(dx < 0 ? 1 : -1);
      else if (dy > 90) dialog.close(); // arrastar para baixo fecha
    });
  }

  open(i: number) {
    this.show(i);
    if (!this.dialog.open) this.dialog.showModal();
  }

  private async step(d: number) {
    const next = this.index + d;
    if (next >= state.fotos.length && state.nextOffset !== null) await this.needMore();
    this.show((next + state.fotos.length) % state.fotos.length);
  }

  private show(i: number) {
    const f = state.fotos[i];
    if (!f) return;
    this.index = i;
    this.img.dataset.loading = 'true';
    this.img.src = window.innerWidth > 1400 || window.devicePixelRatio > 2 ? f.full : f.medium;
    this.img.alt = f.legenda ?? 'Foto do casal';
    $('[data-lb-caption]', this.dialog).textContent = f.legenda ?? '';
    $('[data-lb-counter]', this.dialog).textContent = `${i + 1} / ${state.total}`;
    // pré-carrega as vizinhas
    for (const n of [i + 1, i - 1]) {
      const nf = state.fotos[(n + state.fotos.length) % state.fotos.length];
      if (nf) new Image().src = nf.medium;
    }
  }
}

/* ── Inicialização (no fim do módulo: todas as declarações acima já existem) ── */

const session = await boot();
if (session) void init(session);
