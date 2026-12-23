import { RATES, type App } from '../app/App';
import type { Chapter, LegendItem, ReadoutRow, Step } from '../app/types';
import { h, icon, ICONS, setText } from './dom';
import { duration } from './format';
import type { Binding } from './widgets';

const FRAME_NAMES = {
  rotating: 'Earth–Moon rotating frame',
  'moon-inertial': 'Moon-centred inertial frame',
  'earth-inertial': 'Earth-centred inertial frame',
} as const;

const TAG_TEXT = { live: 'LIVE', pre: 'PRECOMPUTED' } as const;
const TAG_TITLE = {
  live: 'Computed in your browser now, by the CR3BP integrator in this page',
  pre: 'Computed beforehand by a research package; the source is named in the row or below the scene',
} as const;

function tag(row: ReadoutRow): HTMLElement | null {
  if (!row.tag) return null;
  const title = row.source ? `${TAG_TITLE[row.tag]}. Source: ${row.source}` : TAG_TITLE[row.tag];
  return h('span', { class: `tag ${row.tag}`, title, tabindex: 0, 'aria-label': `${TAG_TEXT[row.tag]}: ${title}` }, TAG_TEXT[row.tag]);
}

export interface Part {
  name: string;
  steps: Step[];
}

/** What is open in a step beyond its simple picture: "Go deeper", or its full scene inside it. */
export type Open = 'deeper' | 'full' | null;

/** The left panel: one step at a time, with Previous and Next always at the bottom. */
export class BriefingPanel {
  readonly root: HTMLElement;
  /** on a phone the title stands above the picture */
  readonly head: HTMLElement;
  private readonly counters = [h('div', { class: 'chapter-counter' }), h('div', { class: 'chapter-counter' })];
  private readonly titles = [h('h2', { class: 'chapter-title', tabindex: -1 }), h('h2', { class: 'chapter-title' })];
  private readonly body = h('div', { class: 'chapter-body' });
  private readonly action = h('p', { class: 'action' });
  private readonly controls = h('div', { class: 'chapter-controls' });
  private readonly readoutHead = h('div', { class: 'readout-head' }, 'Right now');
  private readonly readout = h('dl', { class: 'readout' });
  private readonly lead = h('p', { class: 'lead' });
  private readonly deeperBody = h('div', { class: 'deeper-body' });
  private readonly deeper = h('details', { class: 'deeper' }, h('summary', {}, 'Go deeper'), this.deeperBody);
  private readonly prev = h('button', { type: 'button', class: 'btn', onclick: () => this.go(this.app.index - 1) }, icon(ICONS.chevronLeft), 'Previous');
  private readonly next = h('button', { type: 'button', class: 'btn btn-next', onclick: () => this.go(this.app.index + 1) }, 'Next', icon(ICONS.chevronRight));
  private readonly count = h('span', { class: 'nav-count' });
  private readonly list: HTMLButtonElement[] = [];
  private readonly toc: HTMLDetailsElement;
  private readonly scroll: HTMLElement;
  private readonly wide = window.matchMedia('(min-width: 961px)');
  private bindings: Binding[] = [];
  /** where the live values go: under the text, or in the full scene's section */
  private rows: { into: HTMLElement; head: HTMLElement; els: { dt: HTMLElement; dd: HTMLElement; key: string }[] } = { into: this.readout, head: this.readoutHead, els: [] };

  constructor(
    private readonly app: App,
    parts: readonly Part[],
    private readonly graphSlot: HTMLElement,
    private readonly announce: (text: string) => void,
    /** called when the step or what is open in it changes */
    private readonly moved: (index: number, open: Open, push: boolean) => void,
  ) {
    this.toc = h(
      'details',
      { class: 'toc' },
      h('summary', {}, 'All steps'),
      ...parts.flatMap((p) => [
        h('div', { class: 'toc-part' }, p.name),
        h(
          'ol',
          {},
          ...p.steps.map((c) => {
            const i = this.list.length;
            const b = h('button', { type: 'button', onclick: () => this.go(i) }, h('span', {}, String(i + 1)), c.title);
            this.list.push(b);
            return h('li', {}, b);
          }),
        ),
      ]),
    );
    this.head = h('div', { class: 'step-head' }, this.counters[1], this.titles[1]);
    this.scroll = h(
      'div',
      { class: 'briefing-scroll' },
      h('div', { class: 'step-title' }, this.counters[0], this.titles[0]),
      this.body,
      this.action,
      this.controls,
      this.readoutHead,
      this.readout,
      this.lead,
      this.deeper,
      this.toc,
    );
    this.root = h(
      'section',
      { class: 'briefing', role: 'tabpanel', id: 'panel-briefing', 'aria-labelledby': 'tab-briefing' },
      this.scroll,
      h('nav', { class: 'step-nav', 'aria-label': 'Steps' }, this.prev, this.count, this.next),
    );
    this.deeper.addEventListener('toggle', () => {
      if (!this.app.step) return;
      // closing the section takes its full scene off the stage
      if (!this.deeper.open && this.app.full) this.stage(false);
      else this.moved(this.app.index, this.open, false);
    });
    this.wide.addEventListener('change', () => this.place());
    app.subscribe(() => this.refresh());
  }

  get open(): Open {
    return this.app.full ? 'full' : this.deeper.open ? 'deeper' : null;
  }

  /** Moves to step i. */
  go(i: number, open: Open = null, push = true): void {
    const c = this.app.steps[i];
    if (!c) return;
    this.app.goTo(i, open === 'full');
    this.show(open);
    this.moved(i, open, push);
    this.announce(`Step ${i + 1} of ${this.app.steps.length}: ${c.title}`);
    this.scroll.scrollTop = 0;
    // on a phone the whole page scrolls
    window.scrollTo(0, 0);
    if (open) this.reveal(open);
  }

  private reveal(open: Open): void {
    (open === 'full' ? this.deeperBody.querySelector('.full-scene') : this.deeper)?.scrollIntoView({ block: 'start' });
  }

  /** Puts the full scene on the stage, or the step's own picture back. */
  private stage(full: boolean): void {
    const open: Open = full ? 'full' : this.deeper.open ? 'deeper' : null;
    this.app.goTo(this.app.index, full);
    this.show(open);
    this.moved(this.app.index, open, true);
    this.announce(full ? `The full scene is on the stage: ${this.app.chapter!.title}` : 'The simple picture is back on the stage');
    if (open) this.reveal(open);
  }

  /** Builds the panel for the current step. */
  show(open: Open = null): void {
    const c = this.app.step!;
    const i = this.app.index;
    const n = this.app.steps.length;
    const scene = this.app.full ? c.full! : null;
    for (const e of this.counters) setText(e, `Step ${i + 1} of ${n}`);
    for (const e of this.titles) setText(e, c.title);
    setText(this.count, `${i + 1} of ${n}`);
    this.prev.disabled = i === 0;
    this.next.disabled = i === n - 1;
    this.body.replaceChildren(...paragraphs(c.body));
    this.bindings = [];
    this.action.innerHTML = c.action;
    setText(this.lead, c.lead);
    // with the full scene on the stage, what belongs to the simple picture is put away
    this.action.hidden = !!scene;
    this.lead.hidden = !!scene || !c.lead;
    this.controls.replaceChildren(...(scene ? [] : c.controls(this.app, this.bindings)));
    this.graphSlot.hidden = !!scene || !c.graph;
    this.graphSlot.replaceChildren(...(c.graph && !scene ? [c.graph.root] : []));
    this.place();
    this.deeper.open = !!open;
    this.readoutHead.hidden = true;
    this.readout.replaceChildren();
    this.rows = { into: this.readout, head: this.readoutHead, els: [] };
    // the step's own values and controls need its picture, so the full scene stands in for them
    this.deeperBody.replaceChildren(...(scene ? this.fullScene(scene) : [...c.deeper(this.app, this.bindings), ...this.invitation(c), notes(c)]));
    this.list.forEach((b, k) => (k === i ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')));
    this.refresh();
  }

  private invitation(c: Step): HTMLElement[] {
    if (!c.full) return [];
    return [h('div', { class: 'full-scene' }, h('h3', {}, `The full scene: ${c.full.title}`), h('button', { type: 'button', class: 'btn do', onclick: () => this.stage(true) }, 'Put it on the stage'))];
  }

  private fullScene(c: Chapter): HTMLElement[] {
    const beats = (c.beats ?? []).map((b) => {
      const btn = h('button', { type: 'button', class: 'btn', onclick: () => (c.beat?.(b.id), this.app.notify()) }, b.label);
      this.bindings.push(() => btn.setAttribute('aria-pressed', String(c.activeBeat?.() === b.id)));
      return btn;
    });
    const head = h('div', { class: 'readout-head' }, 'Right now');
    const readout = h('dl', { class: 'readout' });
    this.rows = { into: readout, head, els: [] };
    const graph = c.instrument?.(this.app, this.bindings);
    // on a phone the picture is too small for a legend on top of it
    const legend = h('div', { class: 'legend-inline' });
    let key = '';
    this.bindings.push(() => {
      const items = c.legend(this.app);
      const k = items.map((i) => i.label + i.color).join();
      if (k !== key) legend.replaceChildren(...items.map(legendRow));
      key = k;
    });
    const back = () => h('button', { type: 'button', class: 'btn do', onclick: () => this.stage(false) }, 'Back to the simple picture');
    return [
      h('div', { class: 'full-scene' }, h('h3', {}, `The full scene: ${c.title}`), back()),
      legend,
      h('div', { class: 'chapter-body' }, ...paragraphs(c.body)),
      h('div', { class: 'beats', role: 'group', 'aria-label': 'Views of this scene' }, ...beats),
      h('div', { class: 'chapter-controls' }, ...(c.controls?.(this.app, this.bindings) ?? [])),
      ...(graph ? [graph] : []),
      head,
      readout,
      notes(c),
      back(),
    ];
  }

  /** On a wide screen the graph lies over the picture; on a phone it follows the thing to try. */
  private place(): void {
    if (!this.wide.matches) this.controls.after(this.graphSlot);
    else if (this.graphSlot.parentElement !== this.root.closest('#app')) this.root.closest('#app')?.append(this.graphSlot);
  }

  private refresh(): void {
    const c = this.app.chapter;
    if (!c) return;
    for (const b of this.bindings) b();
    const rows = c.readout(this.app);
    const to = this.rows;
    to.head.hidden = rows.length === 0;
    // rebuild only when the set of rows changes; otherwise update text in place
    const keys = rows.map((r) => r.label + '|' + (r.tag ?? '') + (r.color ?? ''));
    if (keys.length !== to.els.length || keys.some((k, i) => to.els[i]!.key !== k)) {
      to.els = rows.map((r, i) => ({
        dt: h('dt', {}, r.color ? h('i', { class: 'swatch', style: `--c:${r.color}` }) : null, h('span', {}, r.label), tag(r)),
        dd: h('dd', {}, r.value),
        key: keys[i]!,
      }));
      to.into.replaceChildren(...to.els.flatMap((e) => [e.dt, e.dd]));
    } else rows.forEach((r, i) => setText(to.els[i]!.dd, r.value));
  }
}

const paragraphs = (body: readonly string[]): HTMLElement[] =>
  body.map((html) => {
    const p = h(html.startsWith('<table') ? 'div' : 'p');
    p.innerHTML = html;
    return p;
  });

/** What the picture leaves out, and where it comes from. */
const notes = (c: { limits: string; sources: { text: string; href: string }[] }): HTMLElement =>
  h(
    'div',
    { class: 'source' },
    h('p', {}, h('b', {}, 'Limits. '), c.limits),
    h('p', {}, h('b', {}, 'Sources. '), ...c.sources.flatMap((s, k) => [k ? ' · ' : '', h('a', { href: s.href, target: '_blank', rel: 'noopener' }, s.text)])),
  );

/** Top bar: name, frame, clock, play or pause, and for the full scenes the rate. */
export class TopBar {
  readonly root: HTMLElement;
  constructor(app: App, restart: () => void) {
    const frame = h('span', { class: 'topbar-frame' });
    const label = h('span', { class: 'clock-label' }, 'Time ');
    const value = h('span', {});
    const clock = h('div', { class: 'clock', role: 'timer', 'aria-label': 'Simulated time' }, label, value);
    const play = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Play or pause (Space)', onclick: () => app.togglePlay() });
    const rates = RATES.map((r) => h('button', { type: 'button', onclick: () => app.setRate(r.days) }, r.label));
    const rateBox = h('div', { class: 'segmented compact', role: 'group', 'aria-label': 'Simulation rate' }, ...rates);
    this.root = h(
      'header',
      { class: 'topbar' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('h1', { class: 'brand-name' }, 'Cislunar Explain')),
      h('div', { class: 'topbar-meta' }, frame),
      h(
        'div',
        { class: 'topbar-clock' },
        clock,
        play,
        rateBox,
        h('button', { class: 'btn compact', type: 'button', title: 'Restart (R)', 'aria-label': 'Restart', onclick: restart }, icon(ICONS.reset, 14), h('span', { class: 'wide-only' }, 'Restart')),
      ),
    );
    let playing: boolean | null = null;
    app.subscribe(() => {
      const c = app.chapter;
      if (!c) return;
      const step = c.kind === 'step' ? c : null;
      setText(frame, step ? step.frameName(app) : FRAME_NAMES[app.frame]);
      const time = step ? step.clock(app) : duration(app.days);
      clock.style.visibility = play.style.visibility = time === null ? 'hidden' : '';
      setText(value, time ?? '');
      rateBox.hidden = !!step;
      rates.forEach((b, i) => b.setAttribute('aria-pressed', String(RATES[i]!.days === app.rateDays)));
      if (playing !== app.playing) {
        playing = app.playing;
        play.replaceChildren(icon(app.playing ? ICONS.pause : ICONS.play));
        play.setAttribute('aria-pressed', String(!app.playing));
      }
    });
  }
}

const legendRow = (i: LegendItem): HTMLElement => h('div', { class: 'legend-row' }, h('i', { class: i.kind, style: `--c:${i.color}` }), i.label);

/** Overlays on the stage: camera views, frame badge, legend, attribution link, scene description. */
export class StageOverlays {
  private readonly cameraBar = h('div', { class: 'overlay camera-bar segmented compact', role: 'group', 'aria-label': 'Camera views' });
  private readonly legend = h('div', { class: 'overlay legend', 'aria-label': 'Legend' });
  readonly description = h('p', { class: 'sr-only', id: 'scene-description' });
  private last: unknown = null;
  private lastDescribe = 0;

  constructor(
    private readonly app: App,
    private readonly stage: HTMLElement,
    openAttribution: () => void,
  ) {
    const canvas = app.scene.renderer.domElement;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '3D view of the Earth-Moon system');
    canvas.setAttribute('aria-describedby', 'scene-description');
    stage.append(
      this.cameraBar,
      this.legend,
      h('button', { class: 'attribution-link', type: 'button', onclick: openAttribution }, 'Data and image attribution'),
      this.description,
    );
    app.subscribe(() => this.refresh());
  }

  private refresh(): void {
    const c = this.app.chapter;
    if (!c) return;
    const now = performance.now();
    if (this.last !== c) {
      this.stage.classList.toggle('in-step', c.kind === 'step');
      this.last = c;
      this.cameraBar.replaceChildren(...c.cameraViews(this.app).map((v) => h('button', { type: 'button', onclick: v.go }, v.label)));
    }
    const items = c.kind === 'step' ? [] : c.legend(this.app);
    const key = items.map((i) => i.label + i.color).join();
    if (this.legend.dataset.key !== key) {
      this.legend.dataset.key = key;
      this.legend.replaceChildren(...items.map(legendRow));
      this.legend.hidden = items.length === 0;
    }
    // the text equivalent changes slowly; refresh it every 2 s, not every frame
    if (now - this.lastDescribe > 2000) {
      this.lastDescribe = now;
      setText(this.description, c.describe(this.app));
    }
  }
}

export function attributionDialog(): HTMLDialogElement {
  const close = h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Close');
  const dlg = h(
    'dialog',
    { class: 'attribution', 'aria-labelledby': 'attr-title' },
    h('h2', { id: 'attr-title' }, 'Data and image attribution'),
  ) as HTMLDialogElement;
  const ul = h('ul');
  ul.innerHTML = [
    'Moon colour and relief: <a href="https://science.nasa.gov/svs/cgi-moon-kit" target="_blank" rel="noopener">CGI Moon Kit</a>, NASA’s Scientific Visualization Studio (Ernie Wright, USRA; Noah Petro, NASA/GSFC), from the LROC WAC mosaic (Arizona State University) and LRO LOLA. Its colour map is tuned for appearance, not science; it is decoration here.',
    'Earth by day: <a href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/" target="_blank" rel="noopener">Blue Marble: Next Generation</a>, NASA Earth Observatory (Reto Stöckli, NASA GSFC), September 2004, resized.',
    'Earth at night: <a href="https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/" target="_blank" rel="noopener">Black Marble 2016</a>, NASA Earth Observatory, resized.',
    'The starfield is generated, not a star catalogue.',
    'Orbits, uncertainty, stationkeeping, tracking and satellite data: the author’s research packages <a href="https://github.com/OrbitAR7/orbital-mechanics-jl" target="_blank" rel="noopener">orbital-mechanics-jl</a>, <a href="https://github.com/OrbitAR7/HaloKeeping.jl" target="_blank" rel="noopener">HaloKeeping.jl</a>, <a href="https://github.com/OrbitAR7/LiouvilleMixtures.jl" target="_blank" rel="noopener">LiouvilleMixtures.jl</a>, <a href="https://github.com/OrbitAR7/lunar-gnss-sim" target="_blank" rel="noopener">lunar-gnss-sim</a> and <a href="https://github.com/OrbitAR7/lunar-odts" target="_blank" rel="noopener">lunar-odts</a>, pinned by commit in this site’s <code>export/</code> folder.',
    'Software: <a href="https://threejs.org" target="_blank" rel="noopener">three.js</a> (MIT); IBM Plex fonts (SIL Open Font License).',
  ]
    .map((s) => `<li>${s}</li>`)
    .join('');
  dlg.append(ul, close);
  document.body.append(dlg);
  return dlg;
}

/** The second tab: what this is, how to drive it, and what is live. */
export function aboutPanel(openAttribution: () => void): HTMLElement {
  const div = h('div', { class: 'about-scroll' });
  div.innerHTML = `
  <h3>What this is</h3>
  <p>A guided tour of flying near the Moon, for people who have never studied orbits. It follows one question: how do you keep a spacecraft near the Moon? Each step shows one idea and has a “Go deeper” section with the proper terms, the equations, more controls and the sources.</p>
  <p>Six of the steps also have a full scene inside “Go deeper”, with several views, every control and values marked by where they come from. These scenes run or replay results from the author's open research repositories, and say which.</p>
  <h3>Live and precomputed</h3>
  <p>The paths and clouds in steps 1 to 10 and in the last step are computed in your browser as you watch. The year of pushes, the best guess of the spacecraft’s place and the orbits of the navigation satellites are replayed from simulations made beforehand. In the full scenes each value has a tag.</p>
  <p>Values tagged <span class="tag live">LIVE</span> are computed in your browser as you watch: orbits by an eighth-order Runge-Kutta integrator (DOP853) on the circular restricted three-body equations, tested against the Julia packages to better than a metre over a full orbit, and the tracking geometry and satellite visibility by the same formulas as the source packages, tested against their output.</p>
  <p>Values tagged <span class="tag pre">PRECOMPUTED</span> come from the packages' own runs and result files (Monte Carlo campaigns, quadrature, mixture splits). Hover or focus a tag to see where.</p>
  <h3>The model</h3>
  <p>Everything except the navigation satellites uses the circular restricted three-body problem: the Earth and the Moon on circular orbits about their barycentre, and a spacecraft too small to pull on them. The real Moon's orbit is eccentric and the Sun perturbs everything, so real orbits are only close to the periodic ones shown, and real missions are designed in ephemeris models. The navigation satellites fly much closer to the Moon; their orbits come from a propagation with the Moon's gravity field and the Earth and Sun from analytic ephemerides.</p>
  <p>The three-body model has no Sun, so the sunlight on the Earth and the Moon is illustrative. In the steps it mostly stays still to keep the Moon lit. In the full scenes it turns once a synodic month, as the real Sun's direction does, but it is not the Sun's direction on any particular date.</p>
  <h3>Keys</h3>
  <ul>
    <li><kbd>Space</kbd> play or pause</li>
    <li><kbd>←</kbd> <kbd>→</kbd> previous or next step</li>
    <li><kbd>[</kbd> <kbd>]</kbd> slower or faster, in the full scenes</li>
    <li><kbd>R</kbd> restart the step</li>
    <li>In the 3D view: drag to rotate, scroll or pinch to zoom, right-drag to pan; arrow keys pan when the view has focus.</li>
  </ul>
  <h3>Source</h3>
  <p>The code, export scripts and tests are on <a href="https://github.com/OrbitAR7/Cislunar_Explain" target="_blank" rel="noopener">GitHub</a>.</p>`;
  div.append(h('button', { class: 'btn', type: 'button', onclick: openAttribution }, 'Data and image attribution'));
  return h('section', { class: 'about', role: 'tabpanel', id: 'panel-about', 'aria-labelledby': 'tab-about', hidden: true }, div);
}
