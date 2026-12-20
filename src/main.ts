import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles/app.css';

import { App, RATES } from './app/App';
import { threeBodyChapter } from './chapters/threeBody';
import { haloFamilyChapter } from './chapters/haloFamily';
import { uncertaintyChapter } from './chapters/uncertainty';
import { stationkeepingChapter } from './chapters/stationkeeping';
import { navigationChapter } from './chapters/navigation';
import { constellationChapter } from './chapters/constellation';
import { h, setText } from './ui/dom';
import { aboutPanel, attributionDialog, BriefingPanel, StageOverlays, TopBar } from './ui/shell';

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
  const chapters: ReturnType<typeof threeBodyChapter>[] = [];
  const app = new App(stage, chapters);
  chapters.push(
    threeBodyChapter(app),
    haloFamilyChapter(app),
    uncertaintyChapter(app),
    stationkeepingChapter(app),
    navigationChapter(app),
    constellationChapter(app),
  );

  const live = h('div', { class: 'sr-only', 'aria-live': 'polite', role: 'status' });
  const announce = (text: string) => {
    setText(live, '');
    setTimeout(() => setText(live, text), 50);
  };
  const briefing = new BriefingPanel(app, announce);
  const about = aboutPanel();
  const tabs = {
    briefing: h('button', { class: 'tab', role: 'tab', id: 'tab-briefing', 'aria-controls': 'panel-briefing', 'aria-selected': 'true', type: 'button' }, 'Briefing'),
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
  const left = h('aside', { class: 'left-panel', 'aria-label': 'Briefing' }, tablist, briefing.root, about);
  const dlg = attributionDialog();
  new StageOverlays(app, stage, () => dlg.showModal());
  const top = new TopBar(app);
  root.append(top.root, left, stage, live);

  // keyboard shortcuts (not while typing in a field or adjusting a slider)
  window.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement;
    if (el.closest('input, select, textarea, [role="tablist"]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const onCanvas = el === app.scene.renderer.domElement;
    if (e.key === ' ' && (el === document.body || onCanvas)) {
      app.togglePlay();
      e.preventDefault();
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && el === document.body) {
      briefing.go(app.chapterIndex + (e.key === 'ArrowRight' ? 1 : -1));
    } else if (e.key === '[' || e.key === ']') {
      const i = RATES.findIndex((r) => r.days === app.rateDays);
      const j = Math.max(0, Math.min(RATES.length - 1, (i < 0 ? 2 : i) + (e.key === ']' ? 1 : -1)));
      app.setRate(RATES[j]!.days);
    } else if (e.key === 'r' || e.key === 'R') {
      app.restartChapter();
      briefing.show();
    }
  });
  app.scene.controls.listenToKeyEvents(app.scene.renderer.domElement);

  const params = new URLSearchParams(location.search);
  const start = Math.max(0, Math.min(chapters.length - 1, Number(params.get('chapter') ?? 1) - 1));
  app.goTo(start);
  briefing.show();
  app.start();
}

mount();
