import { h, setText } from './dom';

const NS = 'http://www.w3.org/2000/svg';
const L = 46;
const R = 12;
const T = 12;
const B = 36;
let made = 0;

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text = ''): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text) e.textContent = text;
  return e;
}

export interface Curve {
  x: readonly number[];
  y: readonly number[];
}
/** A moment worth a line across the graph. */
export interface Mark {
  x: number;
  label: string;
}
/** A stretch of time shown as a bar at the foot of the graph. */
export type Span = readonly [from: number, to: number];

export interface GraphSpec {
  title: string;
  aria: string;
  xName: string;
  yName: string;
  x: readonly [number, number];
  y: readonly [number, number];
  xTicks: readonly number[];
  yTicks: readonly number[];
  tick?: (v: number) => string;
  /** what the bars at the foot of the graph stand for */
  spans?: string;
}

/** One curve that is drawn while the scene moves, with a dot at its end. */
export class LiveGraph {
  readonly root: HTMLElement;
  private readonly box = h('div', { class: 'map-box' });
  private readonly caption = h('p', { class: 'map-caption' });
  private readonly svg: SVGSVGElement;
  private readonly back = el('g');
  private readonly marksAt = el('g');
  private readonly ghost = el('path', { class: 'ghost' });
  private readonly line = el('path', { class: 'curve' });
  private readonly dot = el('circle', { class: 'dot', r: 5.5 });
  private readonly clip = el('rect', { x: 0, y: 0, width: 0, height: 0 });
  private w = 0;
  private t = 0;
  private curve: Curve = { x: [], y: [] };
  private before: Curve | null = null;
  private marks: readonly Mark[] = [];
  private spans: readonly Span[] = [];
  private now = 0;

  constructor(private readonly spec: GraphSpec) {
    this.svg = el('svg', { class: 'live-graph', role: 'img', 'aria-label': spec.aria });
    const id = `graph-${++made}`;
    const clip = el('clipPath', { id });
    clip.append(this.clip);
    this.line.setAttribute('clip-path', `url(#${id})`);
    this.svg.append(clip, this.back, this.marksAt, this.ghost, this.line, this.dot);
    this.box.append(this.svg as unknown as HTMLElement);
    this.root = h('section', { class: 'map-panel', 'aria-label': spec.title }, h('header', { class: 'map-head' }, h('span', { class: 'map-title' }, spec.title), spec.spans ? h('span', { class: 'span-name' }, spec.spans) : null), this.box, this.caption);
    new ResizeObserver(() => this.resize()).observe(this.box);
  }

  setCaption(text: string): void {
    setText(this.caption, text);
  }

  /** The curve to draw, and one from another choice to compare it with, in grey. */
  set(curve: Curve, o: { before?: Curve | null; marks?: readonly Mark[]; spans?: readonly Span[] } = {}): void {
    this.curve = curve;
    this.before = o.before ?? null;
    this.marks = o.marks ?? [];
    this.spans = o.spans ?? [];
    this.paint();
  }

  /** Moves the dot; the curve is drawn as far as it. */
  at(x: number): void {
    this.now = x;
    if (!this.w) return;
    const [px, py] = this.px(x, this.value(x));
    this.clip.setAttribute('width', String(Math.max(0, px)));
    this.dot.setAttribute('cx', px.toFixed(1));
    this.dot.setAttribute('cy', py.toFixed(1));
  }

  private value(x: number): number {
    const { x: xs, y: ys } = this.curve;
    if (!xs.length) return 0;
    let i = 0;
    while (i < xs.length - 2 && xs[i + 1]! <= x) i++;
    const span = xs[i + 1]! - xs[i]!;
    const f = span > 0 ? Math.max(0, Math.min(1, (x - xs[i]!) / span)) : 0;
    return ys[i]! + f * (ys[i + 1]! - ys[i]!);
  }

  private px(x: number, y: number): [number, number] {
    const { x: rx, y: ry } = this.spec;
    return [L + ((x - rx[0]) / (rx[1] - rx[0])) * (this.w - L - R), this.t - B - ((y - ry[0]) / (ry[1] - ry[0])) * (this.t - T - B)];
  }

  private path(c: Curve): string {
    return c.x.map((x, i) => `${i ? 'L' : 'M'}${this.px(x, c.y[i]!).map((v) => v.toFixed(1)).join(' ')}`).join('');
  }

  private resize(): void {
    const [w, t] = [this.box.clientWidth, this.box.clientHeight];
    if (!w || !t || (w === this.w && t === this.t)) return;
    this.w = w;
    this.t = t;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${t}`);
    this.clip.setAttribute('height', String(t));
    this.paint();
  }

  private paint(): void {
    if (!this.w) return;
    const s = this.spec;
    const show = s.tick ?? ((v: number) => String(v).replace('-', '−'));
    const [x0, y0] = this.px(s.x[0], s.y[0]);
    const [x1, y1] = this.px(s.x[1], s.y[1]);
    const g: SVGElement[] = [];
    for (const v of s.xTicks) {
      const x = this.px(v, 0)[0];
      if (x > x0 + 1 && x < x1 - 1) g.push(el('line', { class: 'grid', x1: x, x2: x, y1: y0, y2: y1 }), el('line', { class: 'frame', x1: x, x2: x, y1: y0, y2: y0 - 5 }));
      g.push(el('text', { x, y: y0 + 14, 'text-anchor': 'middle' }, show(v)));
    }
    for (const v of s.yTicks) {
      const y = this.px(0, v)[1];
      if (y < y0 - 1 && y > y1 + 1) g.push(el('line', { class: 'grid', x1: x0, x2: x1, y1: y, y2: y }), el('line', { class: 'frame', x1: x0, x2: x0 + 5, y1: y, y2: y }));
      g.push(el('text', { x: x0 - 6, y: y + 3.5, 'text-anchor': 'end' }, show(v)));
    }
    const mid = (y0 + y1) / 2;
    g.push(
      el('rect', { class: 'frame', x: x0, y: y1, width: x1 - x0, height: y0 - y1 }),
      el('text', { x: (x0 + x1) / 2, y: y0 + 29, 'text-anchor': 'middle' }, s.xName),
      el('text', { x: 11, y: mid, 'text-anchor': 'middle', transform: `rotate(-90 11 ${mid})` }, s.yName),
    );
    this.back.replaceChildren(...g);
    const m: SVGElement[] = [];
    this.spans.forEach(([a, b]) => m.push(el('rect', { class: 'span', x: this.px(a, 0)[0], y: y0 - 7, width: Math.max(1, this.px(b, 0)[0] - this.px(a, 0)[0]), height: 6 })));
    for (const { x, label } of this.marks) {
      const px = this.px(x, 0)[0];
      const left = px > (x0 + x1) / 2;
      m.push(el('line', { class: 'mark', x1: px, x2: px, y1: y0, y2: y1 }), el('text', { class: 'name', x: px + (left ? -6 : 6), y: y1 + 14, 'text-anchor': left ? 'end' : 'start' }, label));
    }
    this.marksAt.replaceChildren(...m);
    this.line.setAttribute('d', this.path(this.curve));
    this.ghost.setAttribute('d', this.before ? this.path(this.before) : '');
    this.at(this.now);
  }
}
