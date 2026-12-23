import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import './styles/app.css';

import { App, RATES } from './app/App';
import type { Chapter } from './app/types';
import { threeBodyChapter } from './chapters/threeBody';
import { haloFamilyChapter } from './chapters/haloFamily';
import { uncertaintyChapter } from './chapters/uncertainty';
import { stationkeepingChapter } from './chapters/stationkeeping';
import { navigationChapter } from './chapters/navigation';
import { constellationChapter } from './chapters/constellation';
import { h, setText } from './ui/dom';
import { antennasStep } from './steps/antennas';
import { bananaStep, cloudStep } from './steps/cloud';
import { driftStep } from './steps/drift';
import { flownStep } from './steps/flown';
import { guessStep, lateStep } from './steps/guess';
import { hillStep } from './steps/hill';
import { loopStep } from './steps/loop';
import { placesStep } from './steps/places';
import { pullsStep } from './steps/pulls';
import { pushStep, wheelsStep } from './steps/push';
import { recapStep } from './steps/recap';
import { rideStep } from './steps/ride';
import { satnavStep } from './steps/satnav';
import { stretchStep } from './steps/stretch';
import { wallsStep } from './steps/walls';
import { aboutPanel, attributionDialog, BriefingPanel, StageOverlays, TopBar, type Open, type Part } from './ui/shell';

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

function mount(): void {
  const root = document.getElementById('app')!;
  const stage = h('main', { class: 'stage', 'aria-label': '3D view' });
  if (!webglAvailable()) {
    root.append(h('div', { class: 'loading' }, 'This simulation needs WebGL 2, which this browser does not provide.'));
    return;
  }
  const app = new App(stage, []);
  const parts: Part[] = [
    { name: 'A path near the Moon', steps: [pullsStep(), rideStep(), placesStep(), hillStep(), loopStep(), stretchStep(), flownStep()] },
    { name: 'Staying on it', steps: [cloudStep(), bananaStep(), driftStep(), pushStep(), wheelsStep()] },
    { name: 'Knowing where you are', steps: [antennasStep(), guessStep(), lateStep(), satnavStep()] },
    { name: 'Looking back', steps: [recapStep()] },
    { name: 'One more thing', steps: [wallsStep()] },
  ];
  const steps = app.steps;
  steps.push(...parts.flatMap((p) => p.steps));
  // the full scenes, each behind the step on the same subject; their order is that of the old ?chapter=1 to 6
  const full: [string, Chapter][] = [
    ['walls', threeBodyChapter(app)],
    ['stretch', haloFamilyChapter(app)],
    ['banana', uncertaintyChapter(app)],
    ['push', stationkeepingChapter(app)],
    ['guess', navigationChapter(app)],
    ['satnav', constellationChapter(app)],
  ];
  for (const [id, chapter] of full) steps.find((s) => s.id === id)!.full = chapter;

  const live = h('div', { class: 'sr-only', 'aria-live': 'polite', role: 'status' });
  const announce = (text: string) => {
    setText(live, '');
    setTimeout(() => setText(live, text), 50);
  };
  const graphSlot = h('div', { class: 'map-slot', hidden: true });
  const address = (i: number, open: Open, push: boolean) => {
    const to = `?step=${steps[i]!.id}${open ? `&${open}` : ''}`;
    if (to !== location.search) history[push ? 'pushState' : 'replaceState'](null, '', to);
  };
  const briefing = new BriefingPanel(app, parts, graphSlot, announce, address);
  const dlg = attributionDialog();
  const about = aboutPanel(() => dlg.showModal());
  const tabs = {
    briefing: h('button', { class: 'tab', role: 'tab', id: 'tab-briefing', 'aria-controls': 'panel-briefing', 'aria-selected': 'true', type: 'button' }, 'Steps'),
    about: h('button', { class: 'tab', role: 'tab', id: 'tab-about', 'aria-controls': 'panel-about', 'aria-selected': 'false', tabindex: -1, type: 'button' }, 'About'),
  };
  const showTab = (key: keyof typeof tabs) => {
    (Object.keys(tabs) as (keyof typeof tabs)[]).forEach((k) => {
      tabs[k].setAttribute('aria-selected', String(k === key));
      tabs[k].tabIndex = k === key ? 0 : -1;
    });
    briefing.root.hidden = key !== 'briefing';
    about.hidden = key !== 'about';
  };
  tabs.briefing.addEventListener('click', () => showTab('briefing'));
  tabs.about.addEventListener('click', () => showTab('about'));
  const tablist = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Panels' }, tabs.briefing, tabs.about);
  tablist.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const next = tabs.briefing.getAttribute('aria-selected') === 'true' ? 'about' : 'briefing';
      showTab(next);
      tabs[next].focus();
      e.preventDefault();
    }
  });
  // links in the text from one step to another
  briefing.root.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a[href^="?"]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    briefing.go(...find(a.getAttribute('href')!));
  });
  const left = h('aside', { class: 'left-panel', 'aria-label': 'Step text' }, tablist, briefing.root, about);
  new StageOverlays(app, stage, () => dlg.showModal());
  const restart = () => {
    app.restart();
    briefing.show(briefing.open);
  };
  const top = new TopBar(app, restart);
  root.append(top.root, briefing.head, left, stage, graphSlot, live);

  // on wide screens a graph floats over the stage; keep the picture centred beside it
  const wide = window.matchMedia('(min-width: 961px)');
  const inset = () => app.scene.setInset(wide.matches && !graphSlot.hidden ? graphSlot.offsetWidth + 14 : 0);
  new ResizeObserver(inset).observe(graphSlot);
  wide.addEventListener('change', inset);

  // keyboard shortcuts (not while typing in a field or adjusting a slider)
  window.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement;
    if (el.closest('input, select, textarea, [role="tablist"]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const onCanvas = el === app.scene.renderer.domElement;
    if (e.key === ' ' && (el === document.body || onCanvas)) {
      app.togglePlay();
      e.preventDefault();
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && el === document.body) {
      briefing.go(app.index + (e.key === 'ArrowRight' ? 1 : -1));
    } else if ((e.key === '[' || e.key === ']') && app.chapter?.kind !== 'step') {
      const i = RATES.findIndex((r) => r.days === app.rateDays);
      const j = Math.max(0, Math.min(RATES.length - 1, (i < 0 ? 2 : i) + (e.key === ']' ? 1 : -1)));
      app.setRate(RATES[j]!.days);
    } else if (e.key === 'r' || e.key === 'R') restart();
  });
  app.scene.controls.listenToKeyEvents(app.scene.renderer.domElement);

  /** Which step an address names, and what is open in it: ?step=ride, ?step=ride&deeper or ?step=push&full. */
  function find(search: string): [number, Open] {
    const q = new URLSearchParams(search);
    const at = (id: string | null | undefined) => Math.max(0, steps.findIndex((s) => s.id === id));
    // the six full scenes used to be chapters with their own addresses
    const chapter = Number(q.get('chapter'));
    if (chapter >= 1) return [at(full[Math.min(full.length, Math.floor(chapter)) - 1]![0]), 'full'];
    const i = at(q.get('step'));
    return [i, q.has('full') && steps[i]!.full ? 'full' : q.has('deeper') || q.has('full') ? 'deeper' : null];
  }
  const open = () => {
    const [i, what] = find(location.search);
    briefing.go(i, what, false);
  };
  window.addEventListener('popstate', open);
  open();
  inset();
  app.start();
  if (import.meta.env.DEV) (window as unknown as { app: App }).app = app;
}

mount();
