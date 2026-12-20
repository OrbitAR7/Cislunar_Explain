import { RATES, type App } from '../app/App';
import type { Chapter, ReadoutRow } from '../app/types';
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
  pre: 'Computed beforehand by a research package; the source is named in the row or the chapter',
} as const;

function tag(row: ReadoutRow): HTMLElement | null {
  if (!row.tag) return null;
  const title = row.source ? `${TAG_TITLE[row.tag]}. Source: ${row.source}` : TAG_TITLE[row.tag];
  return h('span', { class: `tag ${row.tag}`, title, tabindex: 0, 'aria-label': `${TAG_TEXT[row.tag]}: ${title}` }, TAG_TEXT[row.tag]);
}

/** The left panel: guided chapters, with live values and sources. */
export class BriefingPanel {
  readonly root: HTMLElement;
  private readonly counter = h('div', { class: 'chapter-counter' });
  private readonly title = h('h2', { class: 'chapter-title', tabindex: -1 });
  private readonly body = h('div', { class: 'chapter-body' });
  private readonly beats = h('div', { class: 'beats', role: 'group', 'aria-label': 'Scenes in this chapter' });
  private readonly controls = h('div', { class: 'chapter-controls' });
  private readonly readoutHead = h('div', { class: 'readout-head' }, 'Live values');
  private readonly readout = h('dl', { class: 'readout' });
  private readonly instrumentSlot = h('div');
  private readonly source = h('div', { class: 'source' });
  private readonly prev: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly index: HTMLOListElement;
  private readonly scroll: HTMLElement;
  private bindings: Binding[] = [];
  private rowEls: { dt: HTMLElement; dd: HTMLElement; key: string }[] = [];

  constructor(
    private readonly app: App,
    private readonly announce: (text: string) => void,
  ) {
    this.prev = h('button', { class: 'btn', type: 'button', onclick: () => this.go(app.chapterIndex - 1) }, icon(ICONS.chevronLeft), 'Previous');
    this.next = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => this.go(app.chapterIndex + 1) }, 'Next', icon(ICONS.chevronRight));
    this.index = h(
      'ol',
      { class: 'chapter-index' },
      ...app.chapters.map((c, i) =>
        h(
          'li',
          {},
          h(
            'button',
            { type: 'button', onclick: () => this.go(i), disabled: !c.available },
            h('span', {}, String(i + 1).padStart(2, '0')),
            c.available ? c.title : `${c.title} (next version)`,
          ),
        ),
      ),
    );
    this.scroll = h(
      'div',
      { class: 'briefing-scroll' },
      this.counter,
      this.title,
      this.body,
      this.beats,
      this.controls,
      this.instrumentSlot,
      this.readoutHead,
      this.readout,
      this.source,
      h('details', { class: 'chapter-toc' }, h('summary', {}, 'All chapters'), this.index),
    );
    this.root = h('section', { class: 'briefing', role: 'tabpanel', id: 'panel-briefing', 'aria-labelledby': 'tab-briefing' }, this.scroll, h('nav', { class: 'briefing-nav', 'aria-label': 'Chapters' }, this.prev, this.next));
    app.subscribe(() => this.refresh());
  }

  go(i: number): void {
    const c = this.app.chapters[i];
    if (!c || !c.available) return;
    this.app.goTo(i);
    this.show();
    this.announce(`Chapter ${i + 1} of ${this.app.chapters.length}: ${c.title}`);
    this.scroll.scrollTop = 0;
  }

  /** Builds the panel for the current chapter. */
  show(): void {
    const c = this.app.chapter as Chapter;
    const i = this.app.chapterIndex;
    setText(this.counter, `Chapter ${i + 1} of ${this.app.chapters.length}`);
    setText(this.title, c.title);
    this.body.replaceChildren(
      ...c.body.map((html) => {
        const p = h('p');
        p.innerHTML = html;
        return p;
      }),
    );
    this.bindings = [];
    this.beats.replaceChildren(
      ...(c.beats ?? []).map((b) => {
        const btn = h('button', { type: 'button', class: 'btn', onclick: () => (c.beat?.(b.id), this.app.notify()) }, b.label);
        this.bindings.push(() => btn.setAttribute('aria-pressed', String(c.activeBeat?.() === b.id)));
        return btn;
      }),
    );
    this.controls.replaceChildren(...(c.controls?.(this.app, this.bindings) ?? []));
    const inst = c.instrument?.(this.app, this.bindings) ?? null;
    this.instrumentSlot.replaceChildren(...(inst ? [inst] : []));
    this.source.replaceChildren(
      h('p', {}, h('b', {}, 'Source. '), ...c.sources.flatMap((s, k) => [k ? ' · ' : '', h('a', { href: s.href, target: '_blank', rel: 'noopener' }, s.text)])),
      h('p', {}, h('b', {}, 'Model limits. '), c.limits),
    );
    this.prev.disabled = i === 0;
    const nextC = this.app.chapters[i + 1];
    this.next.disabled = !nextC || !nextC.available;
    [...this.index.children].forEach((li, k) => li.classList.toggle('current', k === i));
    this.rowEls = [];
    this.readout.replaceChildren();
    this.refresh();
  }

  private refresh(): void {
    const c = this.app.chapter;
    if (!c) return;
    for (const b of this.bindings) b();
    const rows = c.readout(this.app);
    this.readoutHead.hidden = rows.length === 0;
    // rebuild only when the set of rows changes; otherwise update text in place
    const keys = rows.map((r) => r.label + '|' + (r.tag ?? ''));
    if (keys.length !== this.rowEls.length || keys.some((k, i) => this.rowEls[i]!.key !== k)) {
      this.rowEls = rows.map((r, i) => {
        const dt = h('dt', {}, r.color ? h('i', { class: 'swatch', style: `--c:${r.color}` }) : null, h('span', {}, r.label), tag(r));
        const dd = h('dd', {}, r.value);
        return { dt, dd, key: keys[i]! };
      });
      this.readout.replaceChildren(...this.rowEls.flatMap((e) => [e.dt, e.dd]));
    } else {
      rows.forEach((r, i) => setText(this.rowEls[i]!.dd, r.value));
    }
  }
}

/** Top bar: brand, frame, model, mission clock, play/pause and rate. */
export class TopBar {
  readonly root: HTMLElement;
  constructor(app: App) {
    const frame = h('span', { class: 'topbar-frame' });
    const model = h('span', { class: 'topbar-model' }, 'Circular restricted three-body model, Earth–Moon');
    const clockValue = h('span', {});
    const clock = h('div', { class: 'clock', role: 'timer', 'aria-label': 'Simulated time since the start of the chapter' }, h('span', { class: 'clock-label' }, 'T+ '), clockValue);
    const play = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Play or pause (Space)', onclick: () => app.togglePlay() });
    const rates = RATES.map((r) => h('button', { type: 'button', onclick: () => app.setRate(r.days) }, r.label));
    const restart = h('button', { class: 'btn compact', type: 'button', title: 'Restart this chapter (R)', onclick: () => app.restartChapter() }, icon(ICONS.reset, 14), 'Restart');
    this.root = h(
      'header',
      { class: 'topbar' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }), h('h1', { class: 'brand-name', style: 'font-size:14px;margin:0' }, 'Cislunar Explain')),
      h('div', { class: 'topbar-meta' }, frame, model),
      h(
        'div',
        { class: 'topbar-clock' },
        clock,
        play,
        h('div', { class: 'segmented compact', role: 'group', 'aria-label': 'Simulation rate' }, ...rates),
        restart,
      ),
    );
    let lastPlaying: boolean | null = null;
    app.subscribe(() => {
      setText(frame, FRAME_NAMES[app.frame]);
      setText(clockValue, duration(app.days));
      rates.forEach((b, i) => b.setAttribute('aria-pressed', String(RATES[i]!.days === app.rateDays)));
      if (lastPlaying !== app.playing) {
        lastPlaying = app.playing;
        play.replaceChildren(icon(app.playing ? ICONS.pause : ICONS.play));
        play.setAttribute('aria-pressed', String(!app.playing));
      }
    });
  }
}

/** Overlays on the stage: camera views, frame badge, legend, attribution link, scene description. */
export class StageOverlays {
  private readonly cameraBar = h('div', { class: 'overlay camera-bar segmented compact', role: 'group', 'aria-label': 'Camera views' });
  private readonly legend = h('div', { class: 'overlay legend', 'aria-label': 'Legend' });
  readonly description = h('p', { class: 'sr-only', id: 'scene-description' });
  private lastChapter = -1;
  private lastDescribe = 0;

  constructor(
    private readonly app: App,
    stage: HTMLElement,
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
    if (this.lastChapter !== this.app.chapterIndex) {
      this.lastChapter = this.app.chapterIndex;
      this.cameraBar.replaceChildren(...c.cameraViews(this.app).map((v) => h('button', { type: 'button', onclick: v.go }, v.label)));
    }
    const items = c.legend(this.app);
    const key = items.map((i) => i.label + i.color).join();
    if (this.legend.dataset.key !== key) {
      this.legend.dataset.key = key;
      this.legend.replaceChildren(...items.map((i) => h('div', { class: 'legend-row' }, h('i', { class: i.kind, style: `--c:${i.color}` }), i.label)));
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
    'Orbits, uncertainty and stationkeeping data: the author’s research packages <a href="https://github.com/OrbitAR7/orbital-mechanics-jl" target="_blank" rel="noopener">orbital-mechanics-jl</a>, <a href="https://github.com/OrbitAR7/HaloKeeping.jl" target="_blank" rel="noopener">HaloKeeping.jl</a> and <a href="https://github.com/OrbitAR7/LiouvilleMixtures.jl" target="_blank" rel="noopener">LiouvilleMixtures.jl</a>, pinned by commit in this site’s <code>export/</code> folder.',
    'Software: <a href="https://threejs.org" target="_blank" rel="noopener">three.js</a> (MIT); IBM Plex fonts (SIL Open Font License).',
  ]
    .map((s) => `<li>${s}</li>`)
    .join('');
  dlg.append(ul, close);
  document.body.append(dlg);
  return dlg;
}

/** The second tab: what this is, how to drive it, and what is live. */
export function aboutPanel(): HTMLElement {
  const div = h('div', { class: 'about-scroll' });
  div.innerHTML = `
  <h3>What this is</h3>
  <p>An interactive explanation of motion, uncertainty, stationkeeping and navigation around the Moon, driven by research code: each chapter runs or replays results from one of the author's open repositories, and says which.</p>
  <h3>Live and precomputed</h3>
  <p>Values tagged <span class="tag live">LIVE</span> are computed in your browser as you watch: orbits by an eighth-order Runge-Kutta integrator (DOP853) on the circular restricted three-body equations, tested against the Julia packages to better than a metre over a full orbit, and the tracking geometry and satellite visibility by the same formulas as the source packages, tested against their output.</p>
  <p>Values tagged <span class="tag pre">PRECOMPUTED</span> come from the packages' own runs and result files (Monte Carlo campaigns, quadrature, mixture splits). Hover or focus a tag to see where.</p>
  <h3>The model</h3>
  <p>Chapters 1 to 5 use the circular restricted three-body problem: the Earth and the Moon on circular orbits about their barycentre, and a spacecraft too small to pull on them. The real Moon's orbit is eccentric and the Sun perturbs everything, so real orbits are only close to the periodic ones shown, and real missions are designed in ephemeris models. Chapter 6's satellites fly much closer to the Moon; their orbits come from a propagation with the Moon's gravity field and the Earth and Sun from analytic ephemerides.</p>
  <p>The three-body model has no Sun, so the sunlight on the Earth and the Moon is illustrative in every chapter: it turns once a synodic month, as the real Sun's direction does, but it is not the Sun's direction on any particular date.</p>
  <h3>Keys</h3>
  <ul>
    <li><kbd>Space</kbd> play or pause</li>
    <li><kbd>←</kbd> <kbd>→</kbd> previous or next chapter (when no control or the 3D view has focus)</li>
    <li><kbd>[</kbd> <kbd>]</kbd> slower or faster</li>
    <li><kbd>R</kbd> restart the chapter</li>
    <li>In the 3D view: drag to rotate, scroll or pinch to zoom, right-drag to pan; arrow keys pan when the view has focus.</li>
  </ul>
  <h3>Source</h3>
  <p>The code, export scripts and tests are on <a href="https://github.com/OrbitAR7/Cislunar_Explain" target="_blank" rel="noopener">GitHub</a>.</p>`;
  return h('section', { class: 'about', role: 'tabpanel', id: 'panel-about', 'aria-labelledby': 'tab-about', hidden: true }, div);
}
