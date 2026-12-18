import { h, setText } from './dom';

/** UI bindings that refresh a control from the state (run on every notify). */
export type Binding = () => void;

let uid = 0;

export function segmented<T extends string | number>(
  label: string,
  options: [T, string][],
  get: () => T,
  set: (v: T) => void,
  bindings: Binding[],
): HTMLElement {
  const id = `seg-${++uid}`;
  const buttons = options.map(([value, text]) => h('button', { type: 'button', onclick: () => set(value) }, text));
  bindings.push(() => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i]![0] === get()))));
  return h(
    'div',
    { class: 'field' },
    h('span', { class: 'field-label', id }, label),
    h('div', { class: 'segmented', role: 'group', 'aria-labelledby': id }, ...buttons),
  );
}

export function slider(
  label: string,
  min: number,
  max: number,
  step: number,
  get: () => number,
  set: (v: number) => void,
  format: (v: number) => string,
  bindings: Binding[],
  hint?: string,
): { root: HTMLElement; input: HTMLInputElement } {
  const value = h('span', { class: 'field-value' });
  const input = h('input', { type: 'range', min, max, step, value: get() });
  input.addEventListener('input', () => set(Number(input.value)));
  bindings.push(() => {
    const v = get();
    setText(value, format(v));
    input.setAttribute('aria-valuetext', format(v));
    if (document.activeElement !== input) input.value = String(v);
  });
  const root = h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label' }, label, value),
    input,
    hint ? h('span', { class: 'field-hint' }, hint) : null,
  );
  return { root, input };
}

export function checkbox(label: string, get: () => boolean, set: (v: boolean) => void, bindings: Binding[], color?: string): HTMLElement {
  const input = h('input', { type: 'checkbox' });
  input.addEventListener('change', () => set(input.checked));
  bindings.push(() => (input.checked = get()));
  return h(
    'label',
    { class: 'check' },
    input,
    h('span', {}, color ? h('i', { class: 'swatch', style: `--c:${color}` }) : null, label),
  );
}

export function snaps(items: [string, () => void][], label?: string): HTMLElement {
  return h(
    'div',
    { class: 'snaps', role: 'group', 'aria-label': label ?? 'Presets' },
    ...items.map(([text, fn]) => h('button', { type: 'button', class: 'btn', onclick: fn }, text)),
  );
}
