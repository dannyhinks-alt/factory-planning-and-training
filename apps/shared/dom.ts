/**
 * Tiny DOM helpers: element builders, form controls, formatting, file I/O.
 */
export type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown>;

function applyAttrs(el: Element, attrs: Attrs): void {
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

function append(el: Element, children: Child[]): void {
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'number' ? String(c) : c);
}

/** HTML element builder: h('div', { class: 'card', onclick }, 'text', child). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  applyAttrs(el, attrs);
  append(el, children);
  return el;
}

/** SVG element builder. */
export function s(tag: string, attrs: Attrs = {}, ...children: Child[]): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  applyAttrs(el, attrs);
  append(el, children);
  return el;
}

/** Replace a container's children. */
export function mount(container: Element, ...children: Child[]): void {
  container.replaceChildren();
  append(container, children);
}

export const gbp = (v: number): string => {
  if (!Number.isFinite(v)) return '—';
  const sign = v < 0 ? '−' : '';
  const a = Math.abs(v);
  if (a >= 1e6) return `${sign}£${(a / 1e6).toFixed(2)}m`;
  if (a >= 1e4) return `${sign}£${Math.round(a / 1e3)}k`;
  return `${sign}£${Math.round(a).toLocaleString('en-GB')}`;
};
export const pct = (v: number, dp = 1): string => (Number.isFinite(v) ? `${v.toFixed(dp)}%` : '—');
export const num = (v: number, dp = 1): string => (Number.isFinite(v) ? v.toFixed(dp) : '—');

/** Labelled range slider; `onChange` fires on release, the label updates while dragging. */
export function slider(label: string, value: number, min: number, max: number, step: number, onChange: (v: number) => void, fmt: (v: number) => string = String): HTMLElement {
  const out = h('b', {}, fmt(value));
  const input = h('input', { type: 'range', min, max, step, value });
  input.addEventListener('input', () => (out.textContent = fmt(Number(input.value))));
  input.addEventListener('change', () => onChange(Number(input.value)));
  return h('div', { class: 'field' }, h('label', {}, h('span', {}, label), out), input);
}

/** Labelled select. */
export function select<T extends string>(label: string, value: T, options: readonly (T | [T, string])[], onChange: (v: T) => void): HTMLElement {
  const sel = h('select', { onchange: () => onChange(sel.value as T) });
  for (const o of options) {
    const [v, text] = Array.isArray(o) ? o : [o, o];
    sel.append(h('option', { value: v, selected: v === value }, text));
  }
  return h('div', { class: 'field' }, h('label', {}, h('span', {}, label)), sel);
}

/** Labelled checkbox. */
export function checkbox(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
  const box = h('input', { type: 'checkbox', checked, onchange: () => onChange(box.checked) });
  return h('label', { class: 'row', style: 'margin:4px 0;font-size:13px' }, box, label);
}

/** Download text as a file. */
export function download(filename: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Ask the user for a file and read it as text. */
export function pickFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept });
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : null);
    });
    input.click();
  });
}

/** Brief confirmation message in the corner. */
/** Short notice in the bottom-right corner; several notices stack rather than overlap. */
export function toast(message: string): void {
  let stack = document.querySelector<HTMLElement>('.toast-stack');
  if (!stack) {
    stack = h('div', { class: 'toast-stack' });
    document.body.append(stack);
  }
  const t = h('div', { class: 'toast' }, message);
  stack.append(t);
  setTimeout(() => t.remove(), 2600);
}

/** localStorage that never throws (private windows, file:// quirks). */
export const store = {
  get<T>(key: string): T | null {
    try {
      const v = localStorage.getItem(key);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable — the app still works for this session */
    }
  },
};

/** Simple modal; returns a close function. */
export function modal(...children: Child[]): () => void {
  const back = h('div', { class: 'modal-back' }, h('div', { class: 'modal' }, ...children));
  const close = (): void => back.remove();
  back.addEventListener('click', (e) => e.target === back && close());
  document.body.append(back);
  return close;
}
