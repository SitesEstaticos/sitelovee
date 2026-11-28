import type { EventoAgenda, SiteConfig } from '../../../shared/types';
import { api } from '../core/api';
import { todayIso } from '../core/dates';
import { $ } from '../core/dom';
import { boot, setCoupleName } from '../core/layout';

const DEFAULT_MESSAGE = 'Você é o amor da minha vida.\nCada dia ao seu lado é um presente — obrigado por ser exatamente quem você é.';

async function init() {
  const [config, agenda] = await Promise.all([
    api.get<SiteConfig>('/config').catch(() => null),
    api.get<EventoAgenda[]>('/agenda').catch(() => [] as EventoAgenda[]),
  ]);

  const event = agenda.find((e) => e.data === todayIso());
  if (config) setCoupleName(config.nome_casal);

  $('[data-eyebrow]').textContent = event ? 'Hoje é um dia especial' : 'Para você';
  $('[data-title]').textContent = event ? `${event.titulo} 🎉` : 'Surpresa!';
  $('[data-message]').textContent = event?.mensagem ?? config?.mensagem_surpresa ?? DEFAULT_MESSAGE;

  const hearts = new HeartsCanvas($<HTMLCanvasElement>('[data-canvas]'));
  hearts.start(14);

  const open = $<HTMLButtonElement>('[data-open]');
  open.addEventListener('click', () => {
    open.hidden = true;
    $('[data-content]').hidden = false;
    hearts.burst(window.innerWidth / 2, window.innerHeight / 2, 90);
    navigator.vibrate?.([30, 40, 30]);
  });
}

/* ── Corações em canvas (leve: um único elemento, ~60 fps) ─────────────── */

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
  private raf = 0;
  private readonly colors = ['#ffffff', '#ffd1dc', '#ff9eb8', '#ffcf99', '#f06292'];
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private resize() {
    this.canvas.width = window.innerWidth * this.dpr;
    this.canvas.height = window.innerHeight * this.dpr;
  }

  private rand = (a: number, b: number) => a + Math.random() * (b - a);
  private pick = () => this.colors[Math.floor(Math.random() * this.colors.length)]!;

  start(floating: number) {
    if (this.reduced) return;
    for (let i = 0; i < floating; i++) {
      this.particles.push({
        x: this.rand(0, window.innerWidth),
        y: this.rand(0, window.innerHeight),
        vx: this.rand(-0.15, 0.15),
        vy: this.rand(-0.5, -0.2),
        size: this.rand(8, 22),
        rot: this.rand(-0.4, 0.4),
        vr: this.rand(-0.004, 0.004),
        life: Infinity,
        color: 'rgba(255,255,255,0.22)',
        floating: true,
      });
    }
    this.loop();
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
    const h = window.innerHeight;
    this.particles = this.particles.filter((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      if (p.floating) {
        if (p.y < -30) {
          p.y = h + 30;
          p.x = this.rand(0, window.innerWidth);
        }
      } else {
        p.vy += 0.18; // gravidade
        p.vx *= 0.985;
        p.life--;
      }
      this.heart(p);
      return p.life > 0 && p.y < h + 60;
    });
    this.raf = requestAnimationFrame(this.loop);
  };

  stop() {
    cancelAnimationFrame(this.raf);
  }
}

/* ── Inicialização (no fim do módulo: todas as declarações acima já existem) ── */

const session = await boot();
if (session) void init();
