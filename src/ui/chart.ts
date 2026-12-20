/** A small hand-written SVG chart: lines, points with intervals, a cursor, linear or log axes. */

const NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export interface Series {
  x: number[];
  y: number[];
  color: string;
  width?: number;
  dash?: string;
  label: string;
  /** lift the pen at non-finite y (default: join across them) */
  gaps?: boolean;
  opacity?: number;
  linecap?: 'butt' | 'round';
}

export interface PointSet {
  pts: { x: number; y: number; lo?: number; hi?: number }[];
  color: string;
  label: string;
  shape?: 'circle' | 'square';
  filled?: boolean;
}

export interface ChartSpec {
  width: number;
  height: number;
  xDomain: [number, number];
  yDomain: [number, number];
  yLog?: boolean;
  xTicks: number[];
  xFormat: (v: number) => string;
  yTicks: number[];
  yFormat: (v: number) => string;
  xLabel: string;
  yLabel: string;
  /** room above the plot; when set, the y label sits there instead of inside the plot */
  marginTop?: number;
}

export class Chart {
  readonly svg: SVGSVGElement;
  private readonly plot: SVGGElement;
  private readonly dyn: SVGGElement;
  private readonly cursor: SVGLineElement;
  private readonly m = { l: 44, r: 10, t: 8, b: 30 };
  constructor(private spec: ChartSpec, title: string) {
    const { width: W, height: H } = spec;
    if (spec.marginTop !== undefined) this.m.t = spec.marginTop;
    this.svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', class: 'chart', role: 'img', 'aria-label': title });
    this.plot = el('g');
    this.dyn = el('g');
    this.cursor = el('line', { stroke: '#e8ecf8', 'stroke-width': 1, 'stroke-dasharray': '2 3', opacity: 0.7 });
    this.svg.append(this.plot, this.dyn, this.cursor);
    this.axes();
  }

  setDomain(y: [number, number], ticks?: number[], x?: [number, number]): void {
    this.spec.yDomain = y;
    if (ticks) this.spec.yTicks = ticks;
    if (x) this.spec.xDomain = x;
    this.plot.replaceChildren();
    this.axes();
  }

  sx(x: number): number {
    const { xDomain: [a, b], width } = this.spec;
    return this.m.l + ((x - a) / (b - a)) * (width - this.m.l - this.m.r);
  }

  sy(y: number): number {
    const { yDomain: [a, b], height, yLog } = this.spec;
    const f = yLog ? (Math.log10(Math.max(y, 1e-300)) - Math.log10(a)) / (Math.log10(b) - Math.log10(a)) : (y - a) / (b - a);
    const c = Math.max(-0.05, Math.min(1.05, f));
    return height - this.m.b - c * (height - this.m.t - this.m.b);
  }

  private axes(): void {
    const s = this.spec;
    const g = el('g', { class: 'grid' });
    for (const t of s.yTicks) g.append(el('line', { x1: this.m.l, x2: s.width - this.m.r, y1: this.sy(t), y2: this.sy(t) }));
    const ax = el('g', { class: 'axis' });
    ax.append(el('line', { x1: this.m.l, x2: s.width - this.m.r, y1: s.height - this.m.b, y2: s.height - this.m.b }));
    for (const t of s.xTicks) {
      const x = this.sx(t);
      ax.append(el('line', { x1: x, x2: x, y1: s.height - this.m.b, y2: s.height - this.m.b + 3 }));
      const tx = el('text', { x, y: s.height - this.m.b + 13, 'text-anchor': 'middle' });
      tx.textContent = s.xFormat(t);
      ax.append(tx);
    }
    for (const t of s.yTicks) {
      const tx = el('text', { x: this.m.l - 5, y: this.sy(t) + 3, 'text-anchor': 'end' });
      tx.textContent = s.yFormat(t);
      ax.append(tx);
    }
    const xl = el('text', { x: (this.m.l + s.width - this.m.r) / 2, y: s.height - 2, 'text-anchor': 'middle' });
    xl.textContent = s.xLabel;
    const yl = el('text', { x: 10, y: this.m.t + 2, 'text-anchor': 'start', transform: '' });
    yl.textContent = s.yLabel;
    yl.setAttribute('x', String(s.marginTop !== undefined ? 4 : this.m.l + 4));
    yl.setAttribute('y', String(s.marginTop !== undefined ? s.marginTop - 7 : this.m.t + 8));
    this.plot.append(g, ax, xl, yl);
  }

  /** Replaces the plotted data. */
  draw(series: Series[], points: PointSet[] = []): void {
    this.dyn.replaceChildren();
    for (const s of series) {
      let d = '';
      let pen = false;
      s.x.forEach((x, i) => {
        const y = s.y[i]!;
        if (!Number.isFinite(y) || !Number.isFinite(x)) {
          if (s.gaps) pen = false;
          return;
        }
        d += `${pen ? 'L' : 'M'}${this.sx(x).toFixed(1)},${this.sy(y).toFixed(1)}`;
        pen = true;
      });
      const p = el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': s.width ?? 1.6, 'stroke-linejoin': 'round' });
      if (s.dash) p.setAttribute('stroke-dasharray', s.dash);
      if (s.opacity !== undefined) p.setAttribute('stroke-opacity', String(s.opacity));
      if (s.linecap) p.setAttribute('stroke-linecap', s.linecap);
      this.dyn.append(p);
    }
    for (const ps of points) {
      for (const p of ps.pts) {
        const x = this.sx(p.x);
        if (p.lo !== undefined && p.hi !== undefined)
          this.dyn.append(el('line', { x1: x, x2: x, y1: this.sy(p.lo), y2: this.sy(p.hi), stroke: ps.color, 'stroke-width': 1.2 }));
        const fill = ps.filled === false ? 'none' : ps.color;
        if (ps.shape === 'square') this.dyn.append(el('rect', { x: x - 3, y: this.sy(p.y) - 3, width: 6, height: 6, fill, stroke: ps.color, 'stroke-width': 1.2 }));
        else this.dyn.append(el('circle', { cx: x, cy: this.sy(p.y), r: 2.6, fill, stroke: ps.color, 'stroke-width': 1.2 }));
      }
    }
  }

  setCursor(x: number | null): void {
    if (x === null) {
      this.cursor.setAttribute('visibility', 'hidden');
      return;
    }
    const sx = this.sx(Math.max(this.spec.xDomain[0], Math.min(this.spec.xDomain[1], x)));
    this.cursor.setAttribute('visibility', 'visible');
    this.cursor.setAttribute('x1', String(sx));
    this.cursor.setAttribute('x2', String(sx));
    this.cursor.setAttribute('y1', String(this.m.t));
    this.cursor.setAttribute('y2', String(this.spec.height - this.m.b));
  }
}

export function legendRow(items: { label: string; color: string; dash?: boolean; dot?: boolean }[]): HTMLElement {
  const div = document.createElement('div');
  div.className = 'instrument-note';
  div.style.display = 'flex';
  div.style.flexWrap = 'wrap';
  div.style.gap = '4px 12px';
  for (const it of items) {
    const s = document.createElement('span');
    s.style.display = 'inline-flex';
    s.style.alignItems = 'center';
    s.style.gap = '5px';
    const sw = document.createElement('i');
    sw.style.display = 'inline-block';
    sw.style.width = it.dot ? '7px' : '14px';
    sw.style.height = it.dot ? '7px' : '0';
    sw.style.borderRadius = it.dot ? '50%' : '0';
    sw.style.background = it.dot ? it.color : 'none';
    sw.style.borderTop = it.dot ? 'none' : `2px ${it.dash ? 'dashed' : 'solid'} ${it.color}`;
    s.append(sw, it.label);
    div.append(s);
  }
  return div;
}
