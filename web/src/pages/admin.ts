import type { EventoAgenda, Foto, Page, Recadinho, SessionInfo, SiteConfig } from '../../../shared/types';
import { api, errorMessage } from '../core/api';
import { formatLong, formatTimestamp, relativeDays, todayIso } from '../core/dates';
import { confirmDialog, promptDialog } from '../core/dialog';
import { $, $$, emptyState, h, icon, withLoading } from '../core/dom';
import { boot, setCoupleName, turnOnPush } from '../core/layout';
import { getPushState } from '../core/push';
import { notify } from '../core/toast';

function init(session: SessionInfo) {
  setupTabs({
    config: loadConfig,
    fotos: () => photos.reset(),
    recadinhos: loadMessages,
    agenda: loadAgenda,
    notificacoes: () => void renderPushStatus(session),
  });
  setupConfigForm();
  setupPhotos(session);
  setupMessages();
  setupAgenda();
  setupPushForm();
  setupBackup();
  void refreshPendingBadge();
}

/* ── Abas (sincronizadas com o #hash da URL) ───────────────────────────── */

function setupTabs(loaders: Record<string, () => unknown>) {
  const tabs = $$<HTMLButtonElement>('[data-tab]');
  const loaded = new Set<string>();

  const activate = (name: string) => {
    if (!tabs.some((t) => t.dataset.tab === name)) name = 'config';
    for (const t of tabs) {
      const on = t.dataset.tab === name;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(`#tab-${t.dataset.tab}`).hidden = !on;
    }
    if (!loaded.has(name)) {
      loaded.add(name);
      void loaders[name]?.();
    }
  };

  for (const t of tabs) {
    t.addEventListener('click', () => {
      history.replaceState(null, '', `#${t.dataset.tab}`);
      activate(t.dataset.tab!);
    });
  }
  // Setas do teclado entre as abas (padrão ARIA)
  $('[role="tablist"].admin-tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]!;
    next.focus();
    next.click();
  });
  window.addEventListener('hashchange', () => activate(location.hash.slice(1)));
  activate(location.hash.slice(1));
}

/* ── Geral ─────────────────────────────────────────────────────────────── */

const configForm = () => $<HTMLFormElement>('#config-form');

async function loadConfig() {
  try {
    const c = await api.get<SiteConfig>('/config');
    const f = configForm();
    for (const [k, v] of Object.entries(c)) {
      const field = f.elements.namedItem(k) as HTMLInputElement | HTMLTextAreaElement | null;
      if (field) field.value = v ?? '';
    }
    setCoupleName(c.nome_casal);
  } catch (err) {
    notify.error(errorMessage(err));
  }
}

function setupConfigForm() {
  const f = configForm();
  const save = async () => {
    if (!f.reportValidity()) return;
    const data = Object.fromEntries(new FormData(f)) as Record<string, string>;
    try {
      const c = await api.put<SiteConfig>('/config', data);
      setCoupleName(c.nome_casal);
      notify.success('Configurações salvas ✨');
    } catch (err) {
      notify.error(errorMessage(err));
    }
  };
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    void withLoading(f.querySelector('button[type="submit"]'), save);
  });
  $<HTMLButtonElement>('[data-met-today]', f).addEventListener('click', (e) => {
    (f.elements.namedItem('ultima_vez_vistos') as HTMLInputElement).value = todayIso();
    void withLoading(e.currentTarget as HTMLButtonElement, save);
  });
}

/* ── Fotos (seleção múltipla + exclusão em lote) ───────────────────────── */

const photos = {
  items: [] as Foto[],
  nextOffset: 0 as number | null,
  total: 0,
  selected: new Set<number>(),
  async reset() {
    this.items = [];
    this.nextOffset = 0;
    this.selected.clear();
    $('[data-photos]').replaceChildren();
    await this.more();
  },
  async more() {
    if (this.nextOffset === null) return;
    try {
      const page = await api.get<Page<Foto>>(`/photos?offset=${this.nextOffset}&limit=60`);
      this.items.push(...page.items);
      this.total = page.total;
      this.nextOffset = page.nextOffset;
      const grid = $('[data-photos]');
      grid.append(...page.items.map(photoCard));
      if (!this.items.length) grid.replaceChildren(emptyState('image', 'Nenhuma foto ainda', 'Use “Enviar fotos” para adicionar várias de uma vez.'));
      this.render();
    } catch (err) {
      notify.error(errorMessage(err));
    }
  },
  render() {
    $('[data-photo-total]').textContent = String(this.total);
    $('[data-photos-more]').hidden = this.nextOffset === null;
    $('[data-selection-bar]').hidden = this.selected.size === 0;
    $('[data-selection-count]').textContent = this.selected.size === 1 ? '1 selecionada' : `${this.selected.size} selecionadas`;
  },
};

function photoCard(f: Foto): HTMLElement {
  const checkbox = h('input', { type: 'checkbox', class: 'photo-card__select', 'aria-label': 'Selecionar foto', value: f.id });
  checkbox.checked = photos.selected.has(f.id);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) photos.selected.add(f.id);
    else photos.selected.delete(f.id);
    photos.render();
  });
  const captionBtn = h('button', { class: 'photo-card__caption-btn', type: 'button', title: 'Legenda', 'aria-label': 'Editar legenda' }, icon('edit'));
  captionBtn.addEventListener('click', async () => {
    const legenda = await promptDialog({ title: 'Legenda da foto', label: 'Legenda (opcional)', value: f.legenda ?? '', maxLength: 200 });
    if (legenda === null) return;
    try {
      await api.patch(`/photos/${f.id}`, { legenda: legenda || null });
      f.legenda = legenda || null;
      notify.success('Legenda salva');
    } catch (err) {
      notify.error(errorMessage(err));
    }
  });
  return h(
    'li',
    { class: 'photo-card', dataset: { id: String(f.id) } },
    h('img', { src: f.thumb, alt: f.legenda ?? '', loading: 'lazy', decoding: 'async' }),
    checkbox,
    h('span', { class: 'photo-card__tick' }, icon('check')),
    captionBtn,
  );
}

function setupPhotos(session: SessionInfo) {
  $('[data-photos-more]').addEventListener('click', (e) => void withLoading(e.currentTarget as HTMLButtonElement, () => photos.more()));
  $('[data-upload]').addEventListener('click', async () => {
    const { openUploadPanel } = await import('../upload/upload-panel');
    openUploadPanel(session, {
      onSaved: (fotos) => {
        photos.items.unshift(...fotos);
        photos.total += fotos.length;
        if (photos.nextOffset !== null) photos.nextOffset += fotos.length;
        const grid = $('[data-photos]');
        grid.querySelector('.empty')?.remove();
        grid.prepend(...fotos.map(photoCard));
        photos.render();
      },
    });
  });
  $('[data-select-all]').addEventListener('click', () => {
    for (const f of photos.items) photos.selected.add(f.id);
    for (const c of $$<HTMLInputElement>('.photo-card__select')) c.checked = true;
    photos.render();
  });
  $('[data-select-none]').addEventListener('click', () => {
    photos.selected.clear();
    for (const c of $$<HTMLInputElement>('.photo-card__select')) c.checked = false;
    photos.render();
  });
  $('[data-delete-selected]').addEventListener('click', async (e) => {
    const ids = [...photos.selected];
    if (!ids.length) return;
    const ok = await confirmDialog({
      title: ids.length === 1 ? 'Excluir 1 foto?' : `Excluir ${ids.length} fotos?`,
      message: 'Elas serão removidas da galeria e do armazenamento. Não dá para desfazer.',
      confirmText: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    await withLoading(e.currentTarget as HTMLButtonElement, async () => {
      try {
        const { deleted } = await api.post<{ deleted: number }>('/photos/delete', { ids });
        const gone = new Set(ids);
        photos.items = photos.items.filter((f) => !gone.has(f.id));
        photos.total -= deleted;
        if (photos.nextOffset !== null) photos.nextOffset = Math.max(0, photos.nextOffset - deleted);
        for (const el of $$('.photo-card')) if (gone.has(Number(el.dataset.id))) el.remove();
        photos.selected.clear();
        photos.render();
        notify.success(deleted === 1 ? 'Foto excluída' : `${deleted} fotos excluídas`);
      } catch (err) {
        notify.error(errorMessage(err));
      }
    });
  });
}

/* ── Recadinhos (moderação) ────────────────────────────────────────────── */

let messages: Recadinho[] = [];
let filter: 'pending' | 'all' = 'pending';

async function refreshPendingBadge() {
  try {
    messages = await api.get<Recadinho[]>('/messages/all');
    renderPendingBadge();
  } catch {
    /* silencioso */
  }
}

function renderPendingBadge() {
  const n = messages.filter((m) => !m.aprovado).length;
  const badge = $('[data-pending]');
  badge.hidden = n === 0;
  badge.textContent = String(n);
}

async function loadMessages() {
  try {
    messages = await api.get<Recadinho[]>('/messages/all');
    // Sem pendentes, mostra todos direto.
    if (filter === 'pending' && !messages.some((m) => !m.aprovado)) setFilter('all');
    renderMessages();
  } catch (err) {
    notify.error(errorMessage(err));
  }
}

function setFilter(f: typeof filter) {
  filter = f;
  for (const b of $$('[data-filter]')) b.setAttribute('aria-selected', String(b.dataset.filter === f));
}

function renderMessages() {
  renderPendingBadge();
  const list = $('[data-messages]');
  const shown = filter === 'pending' ? messages.filter((m) => !m.aprovado) : messages;
  if (!shown.length) {
    list.replaceChildren(emptyState('check', filter === 'pending' ? 'Tudo em dia' : 'Nenhum recadinho', filter === 'pending' ? 'Não há recadinhos esperando aprovação.' : undefined));
    return;
  }
  list.replaceChildren(
    ...shown.map((m) => {
      const approve = !m.aprovado
        ? h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: (e: Event) => void approveMessage(m, e.currentTarget as HTMLButtonElement) }, icon('check'), 'Aprovar')
        : null;
      const del = h(
        'button',
        { class: 'btn btn--danger btn--sm btn--icon', type: 'button', title: 'Excluir', 'aria-label': 'Excluir', onclick: () => void deleteMessage(m) },
        icon('trash'),
      );
      return h(
        'div',
        { class: 'list-item' },
        h(
          'div',
          { class: 'list-item__body' },
          h('p', { class: 'list-item__quote' }, m.mensagem),
          h(
            'div',
            { class: 'list-item__meta' },
            h('span', { class: 'chip chip--primary' }, m.autor),
            h('span', { class: `chip ${m.aprovado ? 'chip--success' : 'chip--warning'}` }, m.aprovado ? 'Publicado' : 'Pendente'),
            h('time', { datetime: m.criado_em }, formatTimestamp(m.criado_em)),
          ),
        ),
        h('div', { class: 'list-item__actions' }, approve, del),
      );
    }),
  );
}

async function approveMessage(m: Recadinho, btn: HTMLButtonElement) {
  await withLoading(btn, async () => {
    try {
      Object.assign(m, await api.patch<Recadinho>(`/messages/${m.id}`, { aprovado: true }));
      notify.success('Recadinho publicado no mural 💌');
      renderMessages();
    } catch (err) {
      notify.error(errorMessage(err));
    }
  });
}

async function deleteMessage(m: Recadinho) {
  if (!(await confirmDialog({ title: 'Excluir recadinho?', message: `“${m.mensagem.slice(0, 80)}${m.mensagem.length > 80 ? '…' : ''}”`, confirmText: 'Excluir', danger: true }))) return;
  try {
    await api.del(`/messages/${m.id}`);
    messages = messages.filter((x) => x.id !== m.id);
    renderMessages();
    notify.success('Recadinho excluído');
  } catch (err) {
    notify.error(errorMessage(err));
  }
}

function setupMessages() {
  for (const b of $$('[data-filter]'))
    b.addEventListener('click', () => {
      setFilter(b.dataset.filter as typeof filter);
      renderMessages();
    });

  const form = $<HTMLFormElement>('#my-note-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const field = form.elements.namedItem('mensagem') as HTMLTextAreaElement;
    const mensagem = field.value.trim();
    if (!mensagem) return field.focus();
    void withLoading(form.querySelector('button[type="submit"]'), async () => {
      try {
        const r = await api.post<Recadinho>('/messages', { mensagem });
        messages.unshift(r);
        field.value = '';
        setFilter('all');
        renderMessages();
        notify.success('Recadinho publicado 💌');
      } catch (err) {
        notify.error(errorMessage(err));
      }
    });
  });
}

/* ── Agenda ────────────────────────────────────────────────────────────── */

let agenda: EventoAgenda[] = [];

async function loadAgenda() {
  try {
    agenda = await api.get<EventoAgenda[]>('/agenda');
    renderAgenda();
  } catch (err) {
    notify.error(errorMessage(err));
  }
}

function renderAgenda() {
  const list = $('[data-agenda]');
  if (!agenda.length) return list.replaceChildren(emptyState('calendar', 'Nenhuma data ainda', 'Aniversários, viagens, primeiras vezes…'));
  const today = todayIso();
  list.replaceChildren(
    ...agenda.map((e) =>
      h(
        'div',
        { class: 'list-item' },
        h(
          'div',
          { class: 'list-item__body' },
          h('div', { class: 'list-item__title' }, e.titulo),
          h(
            'div',
            { class: 'list-item__meta' },
            h('span', { class: `chip ${e.data === today ? 'chip--primary' : e.data < today ? '' : 'chip--success'}` }, relativeDays(e.data)),
            formatLong(e.data),
          ),
          e.mensagem ? h('p', { class: 'muted mt-4' }, e.mensagem) : null,
        ),
        h(
          'div',
          { class: 'list-item__actions' },
          h('button', { class: 'btn btn--danger btn--sm btn--icon', type: 'button', title: 'Excluir', 'aria-label': 'Excluir', onclick: () => void deleteEvent(e) }, icon('trash')),
        ),
      ),
    ),
  );
}

async function deleteEvent(e: EventoAgenda) {
  if (!(await confirmDialog({ title: 'Excluir data?', message: `${e.titulo} — ${formatLong(e.data)}`, confirmText: 'Excluir', danger: true }))) return;
  try {
    await api.del(`/agenda/${e.id}`);
    agenda = agenda.filter((x) => x.id !== e.id);
    renderAgenda();
    notify.success('Data excluída');
  } catch (err) {
    notify.error(errorMessage(err));
  }
}

function setupAgenda() {
  const form = $<HTMLFormElement>('#agenda-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    void withLoading(form.querySelector('button[type="submit"]'), async () => {
      try {
        const ev = await api.post<EventoAgenda>('/agenda', Object.fromEntries(new FormData(form)));
        agenda = [...agenda, ev].sort((a, b) => a.data.localeCompare(b.data));
        form.reset();
        renderAgenda();
        notify.success('Data adicionada à agenda 🗓️');
      } catch (err) {
        notify.error(errorMessage(err));
      }
    });
  });
}

/* ── Notificações ──────────────────────────────────────────────────────── */

async function renderPushStatus(session: SessionInfo) {
  const el = $('[data-push-status]');
  if (!session.push.enabled) {
    el.replaceChildren(h('span', { class: 'chip chip--warning' }, 'Push desativado no servidor — configure as chaves VAPID (npm run setup)'));
    $<HTMLButtonElement>('#push-form button[type="submit"]').disabled = true;
    return;
  }
  const state = await getPushState(session);
  if (state === 'on') return el.replaceChildren(h('span', { class: 'chip chip--success' }, icon('check'), 'Este aparelho recebe notificações'));
  const btn = h('button', { class: 'btn btn--soft btn--sm', type: 'button' }, icon('bell'), 'Ativar neste aparelho');
  btn.addEventListener('click', () => void withLoading(btn, () => turnOnPush(session)).then(() => renderPushStatus(session)));
  el.replaceChildren(h('span', { class: 'chip' }, 'Este aparelho não recebe notificações'), btn);
}

function setupPushForm() {
  const form = $<HTMLFormElement>('#push-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    void withLoading(form.querySelector('button[type="submit"]'), async () => {
      try {
        const r = await api.post<{ sent: number; failed: number; removed: number }>('/push/send', Object.fromEntries(new FormData(form)));
        if (r.sent) notify.success(r.sent === 1 ? 'Notificação entregue a 1 aparelho 🔔' : `Notificação entregue a ${r.sent} aparelhos 🔔`);
        else notify.warning('Nenhum aparelho inscrito recebeu. Peça para ativar as notificações (ícone do sino).');
        (form.elements.namedItem('body') as HTMLTextAreaElement).value = '';
      } catch (err) {
        notify.error(errorMessage(err));
      }
    });
  });
}

/* ── Backup ────────────────────────────────────────────────────────────── */

function setupBackup() {
  const input = $<HTMLInputElement>('#import-file');
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return notify.error('Arquivo inválido: não é um JSON.');
    }
    const ok = await confirmDialog({
      title: 'Importar backup?',
      message: 'As configurações serão substituídas e os recadinhos, fotos e datas do arquivo serão adicionados.',
      confirmText: 'Importar',
    });
    if (!ok) return;
    try {
      const r = await api.post<{ recadinhos: number; fotos: number; agenda: number }>('/admin/backup', data, 60_000);
      notify.success(`Importado: ${r.recadinhos} recadinhos, ${r.fotos} fotos e ${r.agenda} datas.`);
    } catch (err) {
      notify.error(errorMessage(err));
    }
  });
}

/* ── Inicialização (no fim do módulo: todas as declarações acima já existem) ── */

const session = await boot({ minRole: 'admin' });
if (session) init(session);
