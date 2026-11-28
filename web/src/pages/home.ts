import type { EventoAgenda, Foto, Page, Recadinho, SessionInfo, SiteConfig } from '../../../shared/types';
import { api, errorMessage } from '../core/api';
import {
  daysUntil,
  describeCalendarDiff,
  formatLong,
  dayMonth,
  formatTimestamp,
  formatWeekday,
  pad2,
  parseLocalDate,
  relativeDays,
  splitDuration,
  todayIso,
} from '../core/dates';
import { $, clear, emptyState, h, withLoading } from '../core/dom';
import { boot, setCoupleName } from '../core/layout';
import { notify } from '../core/toast';

async function init(session: SessionInfo) {
  setupNoteForm(session);

  const [config, photos, messages, agenda] = await Promise.allSettled([
    api.get<SiteConfig>('/config'),
    api.get<Page<Foto>>('/photos?limit=12'),
    api.get<Recadinho[]>('/messages'),
    api.get<EventoAgenda[]>('/agenda'),
  ]);

  if (config.status === 'fulfilled') startCounters(config.value);
  else notify.error(errorMessage(config.reason));

  new Slideshow($('[data-slideshow]'), photos.status === 'fulfilled' ? photos.value.items : [], session);
  renderNotes(messages.status === 'fulfilled' ? messages.value : []);
  if (agenda.status === 'fulfilled') renderAgenda(agenda.value);

  // Conteúdo carregou depois do scroll inicial: reposiciona em links como /#recadinhos
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

/* ── Contadores ao vivo ────────────────────────────────────────────────── */

function startCounters(c: SiteConfig) {
  setCoupleName(c.nome_casal);
  document.title = `${c.nome_casal} ♥`;
  $('[data-since]').textContent = `Desde ${formatLong(c.inicio_relacionamento)}`;

  const set = (key: string, text: string) => {
    const el = document.querySelector<HTMLElement>(`[data-c="${key}"]`);
    if (el && el.textContent !== text) el.textContent = text;
  };
  const clock = (ms: number) => {
    const d = splitDuration(ms);
    return `${pad2(d.hours)}:${pad2(d.minutes)}:${pad2(d.seconds)}`;
  };

  const tick = () => {
    const now = new Date();
    const today = parseLocalDate(todayIso());

    // Juntos há
    const start = parseLocalDate(c.inicio_relacionamento);
    const together = now.getTime() - start.getTime();
    set('together-days', splitDuration(together).days.toLocaleString('pt-BR'));
    set('together-detail', describeCalendarDiff(start, today));
    set('together-clock', clock(together));

    // Sem nos ver há
    const last = parseLocalDate(c.ultima_vez_vistos);
    const apart = Math.max(0, now.getTime() - last.getTime());
    const apartDays = daysUntil(c.ultima_vez_vistos) * -1;
    set('apart-days', String(Math.max(0, apartDays)));
    set('apart-detail', apartDays <= 0 ? 'Nos vimos hoje 💕' : `desde ${formatLong(c.ultima_vez_vistos)} · ${clock(apart)}`);

    // Faltam para nos vermos
    const card = document.querySelector<HTMLElement>('[data-c="next-days"]')?.closest<HTMLElement>('.counter');
    const target = parseLocalDate(c.proximo_encontro);
    const left = daysUntil(c.proximo_encontro);
    const bar = document.querySelector<HTMLElement>('[data-c="next-progress"]');
    if (left > 0) {
      const remaining = target.getTime() - now.getTime();
      set('next-label', 'Faltam para nos vermos');
      set('next-days', String(splitDuration(remaining).days));
      set('next-unit', 'dias');
      set('next-clock', clock(remaining));
      set('next-date', formatWeekday(c.proximo_encontro));
      const total = target.getTime() - last.getTime();
      bar?.style.setProperty('--value', `${total > 0 ? Math.min(100, Math.max(0, ((now.getTime() - last.getTime()) / total) * 100)) : 0}%`);
      if (card) card.dataset.today = 'false';
    } else if (left === 0) {
      set('next-label', 'Nosso encontro');
      set('next-days', 'Hoje!');
      set('next-unit', '');
      set('next-clock', '');
      set('next-date', 'Chegou o dia 🥰');
      bar?.style.setProperty('--value', '100%');
      if (card) card.dataset.today = 'true';
    } else {
      set('next-label', 'Próximo encontro');
      set('next-days', '—');
      set('next-unit', '');
      set('next-clock', '');
      set('next-date', 'Ainda vamos marcar a próxima data 💭');
      bar?.style.setProperty('--value', '0%');
    }
  };

  tick();
  let timer = window.setInterval(tick, 1000);
  // Economiza bateria: para de atualizar com a aba escondida.
  document.addEventListener('visibilitychange', () => {
    window.clearInterval(timer);
    if (document.visibilityState === 'visible') {
      tick();
      timer = window.setInterval(tick, 1000);
    }
  });
}

/* ── Slideshow ─────────────────────────────────────────────────────────── */

class Slideshow {
  private index = 0;
  private timer: number | undefined;
  private slides: HTMLElement[] = [];
  private dots: HTMLButtonElement[] = [];
  private readonly track: HTMLElement;

  constructor(
    private root: HTMLElement,
    private fotos: Foto[],
    session: SessionInfo,
  ) {
    this.track = $('[data-track]', root);
    clear(this.track);
    if (!fotos.length) {
      const cta =
        session.role !== 'guest' ? h('a', { class: 'btn btn--primary', href: '/galeria#enviar' }, 'Enviar as primeiras fotos') : undefined;
      this.track.append(emptyState('image', 'Nenhuma foto ainda', 'Os nossos momentos vão aparecer aqui.', cta));
      return;
    }
    this.build();
    this.bind();
    this.go(0);
    this.play();
  }

  private build() {
    const dotsEl = $('[data-dots]', this.root);
    this.fotos.forEach((f, i) => {
      const img = h('img', { alt: f.legenda ?? `Foto ${i + 1}`, decoding: 'async', draggable: 'false' });
      img.dataset.src = f.medium;
      const slide = h('div', { class: 'slideshow__slide', role: 'group', 'aria-roledescription': 'slide', 'aria-label': `${i + 1} de ${this.fotos.length}` }, img);
      if (f.legenda) slide.append(h('p', { class: 'slideshow__caption' }, f.legenda));
      this.slides.push(slide);
      this.track.append(slide);
      const dot = h('button', { class: 'slideshow__dot', type: 'button', role: 'tab', 'aria-label': `Ir para a foto ${i + 1}` });
      dot.addEventListener('click', () => this.go(i, true));
      this.dots.push(dot);
      dotsEl.append(dot);
    });
    const multi = this.fotos.length > 1;
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-prev],[data-next]')) b.hidden = !multi;
    dotsEl.hidden = !multi;
  }

  private load(i: number) {
    const img = this.slides[i]?.querySelector('img');
    if (img?.dataset.src) {
      img.src = img.dataset.src;
      delete img.dataset.src;
    }
  }

  go(i: number, user = false) {
    const n = this.slides.length;
    this.index = (i + n) % n;
    this.slides.forEach((s, k) => (s.dataset.active = String(k === this.index)));
    this.dots.forEach((d, k) => d.setAttribute('aria-selected', String(k === this.index)));
    this.load(this.index);
    this.load((this.index + 1) % n); // pré-carrega a próxima
    if (user) this.play();
  }

  private play() {
    window.clearInterval(this.timer);
    if (this.slides.length > 1) this.timer = window.setInterval(() => this.go(this.index + 1), 6000);
  }
  private pause() {
    window.clearInterval(this.timer);
  }

  private bind() {
    this.root.querySelector('[data-prev]')?.addEventListener('click', () => this.go(this.index - 1, true));
    this.root.querySelector('[data-next]')?.addEventListener('click', () => this.go(this.index + 1, true));
    this.root.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && this.pause());
    this.root.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && this.play());
    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') this.go(this.index - 1, true);
      if (e.key === 'ArrowRight') this.go(this.index + 1, true);
    });
    document.addEventListener('visibilitychange', () => (document.hidden ? this.pause() : this.play()));

    // Gesto de deslizar (celular)
    let x0: number | null = null;
    this.root.addEventListener('pointerdown', (e) => (x0 = e.clientX));
    this.root.addEventListener('pointerup', (e) => {
      if (x0 === null) return;
      const dx = e.clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 40) this.go(this.index + (dx < 0 ? 1 : -1), true);
    });
  }
}

/* ── Agenda ────────────────────────────────────────────────────────────── */

function renderAgenda(events: EventoAgenda[]) {
  const today = todayIso();
  const upcoming = events.filter((e) => e.data >= today).slice(0, 6);
  if (!upcoming.length) return;
  const list = $('[data-agenda]');
  list.replaceChildren(
    ...upcoming.map((e) => {
      const { day, month } = dayMonth(e.data);
      return h(
        'li',
        { class: 'timeline__item', dataset: { today: String(e.data === today) } },
        h('div', { class: 'timeline__date', 'aria-hidden': 'true' }, h('b', null, day), h('span', null, month)),
        h(
          'div',
          null,
          h('div', { class: 'timeline__title' }, e.titulo),
          h('div', { class: 'timeline__when' }, `${formatWeekday(e.data)} · ${relativeDays(e.data)}`),
        ),
      );
    }),
  );
  $('#datas').hidden = false;
}

/* ── Recadinhos ────────────────────────────────────────────────────────── */

function noteCard(r: Recadinho): HTMLElement {
  return h(
    'article',
    { class: `note${r.autor === 'Eu' ? ' note--mine' : ''}` },
    h('p', { class: 'note__text' }, r.mensagem),
    h('div', { class: 'note__meta' }, h('span', { class: 'note__author' }, `— ${r.autor}`), h('time', { datetime: r.criado_em }, formatTimestamp(r.criado_em))),
  );
}

function renderNotes(list: Recadinho[]) {
  const el = $('[data-notes]');
  if (!list.length) {
    el.replaceChildren(emptyState('mail', 'O mural está esperando', 'Que tal deixar o primeiro recadinho?'));
    return;
  }
  el.replaceChildren(...list.map(noteCard));
}

function setupNoteForm(session: SessionInfo) {
  const form = $<HTMLFormElement>('#note-form');
  const textarea = form.elements.namedItem('mensagem') as HTMLTextAreaElement;
  const count = $('[data-count]', form);
  const moderated = session.role === 'guest';

  $('[data-note-hint]', form).textContent = moderated
    ? 'Ele aparece no mural assim que for aprovado.'
    : 'Ele aparece no mural na hora — e quem você ama recebe uma notificação 💌';

  const updateCount = () => {
    count.textContent = `${textarea.value.length}/200`;
    count.dataset.over = String(textarea.value.length >= 200);
  };
  textarea.addEventListener('input', updateCount);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mensagem = textarea.value.trim();
    if (!mensagem) {
      textarea.focus();
      return notify.warning('Escreva uma mensagem antes de enviar.');
    }
    await withLoading(form.querySelector('button[type="submit"]'), async () => {
      try {
        const r = await api.post<Recadinho>('/messages', { mensagem });
        textarea.value = '';
        updateCount();
        if (r.aprovado) {
          const list = $('[data-notes]');
          if (list.querySelector('.empty')) list.replaceChildren();
          list.prepend(noteCard(r));
          notify.success('Recadinho publicado no mural 💌');
        } else {
          notify.success('Recadinho enviado! Ele aparece assim que for aprovado 💌');
        }
      } catch (err) {
        notify.error(errorMessage(err));
      }
    });
  });
}

/* ── Inicialização (no fim do módulo: todas as declarações acima já existem) ── */

const session = await boot();
if (session) void init(session);
