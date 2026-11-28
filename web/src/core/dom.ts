/**
 * Utilitários de DOM. Regra do projeto: conteúdo vindo do servidor/usuário
 * NUNCA entra via innerHTML — só por textContent/atributos (anti-XSS por construção).
 */

type Child = Node | string | number | false | null | undefined;
type AttrValue = string | number | boolean | null | undefined | EventListener;
type Attrs = { class?: string; dataset?: Record<string, string> } & { [name: string]: AttrValue | Record<string, string> };

const SVG_NS = 'http://www.w3.org/2000/svg';

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'dataset') Object.assign(el.dataset, v as unknown as Record<string, string>);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: Element, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Ícone do sprite (#i-nome). */
export function icon(name: string, cls = ''): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `icon ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

export function setIcon(container: Element, name: string) {
  container.querySelector('use')?.setAttribute('href', `#i-${name}`);
}

export function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Elemento não encontrado: ${sel}`);
  return el;
}

export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];

export const clear = (el: Element) => el.replaceChildren();

/** Estado de carregamento em botões (spinner + desabilita). */
export async function withLoading<T>(el: Element | null | undefined, fn: () => Promise<T>): Promise<T> {
  const btn = el as HTMLButtonElement | null | undefined;
  if (btn) {
    btn.dataset.loading = 'true';
    btn.disabled = true;
  }
  try {
    return await fn();
  } finally {
    if (btn) {
      delete btn.dataset.loading;
      btn.disabled = false;
    }
  }
}

export function emptyState(iconName: string, title: string, text?: string, action?: Node): HTMLElement {
  return h('div', { class: 'empty' }, icon(iconName), h('strong', null, title), text ? h('p', null, text) : null, action ?? null);
}

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;
