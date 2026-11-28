import type { SurpresaEnviada, SurpresaRecebida, SurpresasResponse } from '../../../shared/types';
import { api, errorMessage } from '../core/api';
import { formatLong, formatTimestamp, todayIso } from '../core/dates';
import { confirmDialog } from '../core/dialog';
import { $, h, icon, withLoading } from '../core/dom';
import { boot } from '../core/layout';
import { notify } from '../core/toast';

/**
 * Surpresas direcionadas. O servidor decide tudo pelo perfil da sessão:
 * aqui só chega o que é PARA mim (já liberado) e os metadados do que EU enviei.
 */

const MAX_MSG = 2000;

const state = {
  hoje: todayIso(),
  recebidas: [] as SurpresaRecebida[],
  enviadas: [] as SurpresaEnviada[],
};

let hearts: HeartsCanvas;

const unopened = () =>
  state.recebidas.filter((s) => !s.aberta_em).sort((a, b) => a.revelar_em.localeCompare(b.revelar_em) || a.id - b.id);
const opened = () => state.recebidas.filter((s) => s.aberta_em);

async function load() {
  try {
    const r = await api.get<SurpresasResponse>('/surprises');
    Object.assign(state, r);
  } catch (err) {
    notify.error(errorMessage(err));
  }
  renderStage();
  renderOpened();
  renderSent();
}

/* ── Palco ─────────────────────────────────────────────────────────────── */

function renderStage() {
  const stage = $('[data-stage]');
  const pending = unopened();

  if (pending.length) {
    const n = pending.length;
    const gift = h(
      'button',
      { class: 'gift', type: 'button', 'aria-label': 'Abrir a surpresa' },
      icon('gift'),
      h('span', { class: 'gift__title' }, n === 1 ? 'Tem uma surpresa para você' : `Você tem ${n} surpresas`),
      h('span', { class: 'gift__cta' }, 'Toque para abrir'),
    );
    gift.addEventListener('click', () => void openSurprise(pending[0]!));
    stage.replaceChildren(gift);
    return;
  }

  stage.replaceChildren(
    h(
      'div',
      { class: 'stage-empty' },
      icon('gift'),
      h('strong', null, 'Nenhuma surpresa nova por enquanto'),
      h('p', null, 'Quando o seu amor preparar algo para você, vai aparecer aqui. Com as notificações ativas, você fica sabendo na hora.'),
      h('a', { class: 'btn', href: '#preparar' }, icon('heart'), 'Preparar uma para o seu amor'),
    ),
  );
}

async function openSurprise(s: SurpresaRecebida) {
  showReveal(s);
  const rect = $('.stage').getBoundingClientRect();
  hearts.burst(rect.width / 2, rect.height / 2, 90);
  navigator.vibrate?.([30, 40, 30]);

  if (s.aberta_em) return;
  s.aberta_em = new Date().toISOString(); // otimista: a revelação não espera a rede
  renderOpened();
  try {
    await api.post(`/surprises/${s.id}/open`);
  } catch {
    /* sem rede: na próxima visita ela aparece de novo como nova — sem perda */
  }
}

function showReveal(s: SurpresaRecebida) {
  const next = unopened()[0];
  const actions = h('div', { class: 'reveal__actions' });
  if (next && next.id !== s.id) {
    actions.append(h('button', { class: 'btn btn--lg', type: 'button', onclick: () => void openSurprise(next) }, icon('gift'), 'Abrir a próxima'));
  }
  actions.append(h('button', { class: `btn btn--lg${next && next.id !== s.id ? ' btn--ghost' : ''}`, type: 'button', onclick: () => renderStage() }, icon('check'), 'Guardar'));

  $('[data-stage]').replaceChildren(
    h(
      'article',
      { class: 'reveal' },
      h('span', { class: 'eyebrow reveal__eyebrow' }, s.revelar_em === state.hoje ? 'Para você, hoje' : `Para você · ${formatLong(s.revelar_em)}`),
      h('h1', { class: 'reveal__title' }, s.titulo || 'Surpresa!'),
      h('p', { class: 'reveal__message' }, s.mensagem),
      h('p', { class: 'reveal__sign' }, 'Com todo o meu amor ♥'),
      actions,
    ),
  );
  $('.stage').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ── Já abertas ────────────────────────────────────────────────────────── */

function renderOpened() {
  const list = opened();
  $('[data-opened-section]').hidden = !list.length;
  $('[data-opened]').replaceChildren(
    ...list.map((s) =>
      h(
        'li',
        null,
        h(
          'button',
          { class: 'opened-card', type: 'button', onclick: () => showReveal(s) },
          h('span', { class: 'opened-card__title' }, icon('heart'), s.titulo || 'Surpresa!'),
          h('span', { class: 'opened-card__meta' }, `Revelada em ${formatLong(s.revelar_em)}`),
        ),
      ),
    ),
  );
}

/* ── Enviadas por mim (sem conteúdo) ───────────────────────────────────── */

function sentStatus(s: SurpresaEnviada): { state: string; icon: string; chip: HTMLElement } {
  if (s.aberta_em) return { state: 'opened', icon: 'check', chip: h('span', { class: 'chip chip--success' }, `Aberta em ${formatTimestamp(s.aberta_em)}`) };
  if (s.revelar_em > state.hoje) return { state: 'scheduled', icon: 'clock', chip: h('span', { class: 'chip chip--warning' }, `Agendada para ${formatLong(s.revelar_em)}`) };
  return { state: 'waiting', icon: 'gift', chip: h('span', { class: 'chip chip--primary' }, 'Entregue · ainda não aberta') };
}

function renderSent() {
  const el = $('[data-sent]');
  if (!state.enviadas.length) {
    el.replaceChildren(h('li', { class: 'sent-empty' }, 'Você ainda não enviou nenhuma surpresa.'));
    return;
  }
  el.replaceChildren(
    ...state.enviadas.map((s) => {
      const st = sentStatus(s);
      return h(
        'li',
        { class: 'list-item' },
        h('span', { class: 'sent-item__icon', dataset: { state: st.state } }, icon(st.icon)),
        h(
          'div',
          { class: 'list-item__body' },
          h('div', { class: 'list-item__title' }, s.titulo || 'Surpresa sem título'),
          h('div', { class: 'list-item__meta' }, st.chip, h('span', null, `Criada em ${formatTimestamp(s.criado_em)}`)),
        ),
        // Depois de aberta, a surpresa pertence a quem recebeu: não dá mais para cancelar.
        s.aberta_em
          ? null
          : h(
              'div',
              { class: 'list-item__actions' },
              h(
                'button',
                { class: 'btn btn--ghost btn--icon btn--sm', type: 'button', title: 'Cancelar surpresa', 'aria-label': 'Cancelar surpresa', onclick: (e: Event) => void removeSent(s, e.currentTarget as HTMLButtonElement) },
                icon('trash'),
              ),
            ),
      );
    }),
  );
}

async function removeSent(s: SurpresaEnviada, btn: HTMLButtonElement) {
  const ok = await confirmDialog({
    title: 'Cancelar surpresa?',
    message: 'Seu amor não vai mais receber essa surpresa.',
    confirmText: 'Cancelar surpresa',
    danger: true,
  });
  if (!ok) return;
  await withLoading(btn, async () => {
    try {
      await api.del(`/surprises/${s.id}`);
      state.enviadas = state.enviadas.filter((x) => x.id !== s.id);
      renderSent();
      notify.success('Surpresa cancelada');
    } catch (err) {
      notify.error(errorMessage(err));
    }
  });
}

/* ── Formulário ────────────────────────────────────────────────────────── */

function setupForm() {
  const form = $<HTMLFormElement>('#surprise-form');
  const titulo = form.elements.namedItem('titulo') as HTMLInputElement;
  const mensagem = form.elements.namedItem('mensagem') as HTMLTextAreaElement;
  const revelar = form.elements.namedItem('revelar_em') as HTMLInputElement;
  const count = $('[data-count]', form);
  const hint = $('[data-reveal-hint]', form);

  revelar.min = state.hoje;
  revelar.value = state.hoje;

  const updateCount = () => {
    count.textContent = `${mensagem.value.length}/${MAX_MSG}`;
    count.dataset.over = String(mensagem.value.length >= MAX_MSG);
  };
  const updateHint = () => {
    hint.textContent =
      !revelar.value || revelar.value <= state.hoje
        ? 'Hoje: aparece na hora para o seu amor.'
        : `Fica guardada em segredo até ${formatLong(revelar.value)}, e o seu amor é avisado no dia.`;
  };
  mensagem.addEventListener('input', updateCount);
  revelar.addEventListener('input', updateHint);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!mensagem.value.trim()) {
      mensagem.focus();
      return notify.warning('Escreva a mensagem da surpresa.');
    }
    if (revelar.value && revelar.value < state.hoje) {
      revelar.focus();
      return notify.warning('A data de revelação não pode estar no passado.');
    }
    await withLoading(form.querySelector('button[type="submit"]'), async () => {
      try {
        const created = await api.post<SurpresaEnviada>('/surprises', {
          titulo: titulo.value.trim() || null,
          mensagem: mensagem.value,
          revelar_em: revelar.value || null,
        });
        state.enviadas.unshift(created);
        renderSent();
        form.reset();
        revelar.value = state.hoje;
        updateCount();
        updateHint();
        notify.success(created.revelar_em > state.hoje ? `Surpresa agendada para ${formatLong(created.revelar_em)} 🎁` : 'Surpresa enviada! Só o seu amor consegue abrir 🎁');
        $('#enviadas').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (err) {
        notify.error(errorMessage(err));
      }
    });
  });
}

/* ── Corações em canvas, restritos ao palco (um único elemento, ~60 fps) ── */

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vr: number;
  life: number;
  color: string;
  floating: boolean;
}

class HeartsCanvas {
  private ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private dpr = Math.min(2, window.devicePixelRatio || 1);
  private w = 0;
  private h = 0;
  private running = false;
  private readonly colors = ['#ffffff', '#ffd1dc', '#ff9eb8', '#ffcf99', '#f06292'];
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  private resize() {
    const r = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
  }

  private rand = (a: number, b: number) => a + Math.random() * (b - a);
  private pick = () => this.colors[Math.floor(Math.random() * this.colors.length)]!;

  start(floating: number) {
    if (this.reduced) return;
    for (let i = 0; i < floating; i++) {
      this.particles.push({
        x: this.rand(0, this.w),
        y: this.rand(0, this.h),
        vx: this.rand(-0.15, 0.15),
        vy: this.rand(-0.5, -0.2),
        size: this.rand(8, 22),
        rot: this.rand(-0.4, 0.4),
        vr: this.rand(-0.004, 0.004),
        life: Infinity,
        color: 'rgba(255,255,255,0.2)',
        floating: true,
      });
    }
    this.run();
  }

  burst(x: number, y: number, n: number) {
    if (this.reduced) return;
    for (let i = 0; i < n; i++) {
      const a = this.rand(0, Math.PI * 2);
      const s = this.rand(3, 11);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 4,
        size: this.rand(7, 18),
        rot: this.rand(-1, 1),
        vr: this.rand(-0.08, 0.08),
        life: this.rand(90, 160),
        color: this.pick(),
        floating: false,
      });
    }
    this.run();
  }

  private run() {
    if (this.running) return;
    this.running = true;
    requestAnimationFrame(this.loop);
  }

  private heart(p: Particle) {
    const { ctx } = this;
    const s = p.size / 16;
    ctx.save();
    ctx.translate(p.x * this.dpr, p.y * this.dpr);
    ctx.rotate(p.rot);
    ctx.scale(s * this.dpr, s * this.dpr);
    ctx.globalAlpha = p.floating ? 1 : Math.min(1, p.life / 40);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo(0, 5);
    ctx.bezierCurveTo(-9, -1, -7, -10, 0, -5);
    ctx.bezierCurveTo(7, -10, 9, -1, 0, 5);
    ctx.fill();
    ctx.restore();
  }

  private loop = () => {
    const { ctx } = this;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.particles = this.particles.filter((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      if (p.floating) {
        if (p.y < -30) {
          p.y = this.h + 30;
          p.x = this.rand(0, this.w);
        }
      } else {
        p.vy += 0.18; // gravidade
        p.vx *= 0.985;
        p.life--;
      }
      this.heart(p);
      return p.life > 0 && p.y < this.h + 60;
    });
    if (this.particles.length) requestAnimationFrame(this.loop);
    else this.running = false;
  };
}

/* ── Inicialização (no fim do módulo: todas as declarações acima já existem) ── */

// Surpresas têm dono: visitantes veem o portão de login.
const session = await boot({ minRole: 'partner' });
if (session) {
  hearts = new HeartsCanvas($<HTMLCanvasElement>('[data-canvas]'));
  hearts.start(14);
  setupForm();
  await load();
  // A data "hoje" oficial é a do servidor (fuso do casal), não a do aparelho.
  const revelar = $<HTMLInputElement>('#surprise-form [name="revelar_em"]');
  revelar.min = state.hoje;
  if (!revelar.value || revelar.value < state.hoje) revelar.value = state.hoje;
}
