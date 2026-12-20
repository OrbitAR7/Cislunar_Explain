import { fromDays, toDays, type Frame } from '../physics/cr3bp';
import { prefersReducedMotion, Scene } from '../scene/Scene';
import type { Chapter } from './types';

/** Simulation rates, in days of simulated time per second of real time. */
export const RATES: { days: number; label: string }[] = [
  { days: 1 / 24, label: '1 h/s' },
  { days: 6 / 24, label: '6 h/s' },
  { days: 1, label: '1 d/s' },
  { days: 4, label: '4 d/s' },
];

type Listener = () => void;

/** Application state: the simulation clock, the current chapter and the scene. */
export class App {
  readonly scene: Scene;
  readonly chapters: Chapter[];
  chapterIndex = -1;
  /** simulation time, nondimensional (1 unit ≈ 4.34 days) */
  t = 0;
  rateDays = 1;
  playing = true;
  /** an upper limit on t set by a chapter (e.g. while a worker computes ahead) */
  tLimit = Infinity;
  private readonly listeners: Listener[] = [];
  private last = 0;
  private uiTimer = 0;
  frameTimes: number[] = [];

  constructor(stage: HTMLElement, chapters: Chapter[]) {
    this.scene = new Scene(stage);
    this.chapters = chapters;
    if (prefersReducedMotion()) this.playing = false;
  }

  get chapter(): Chapter | null {
    return this.chapters[this.chapterIndex] ?? null;
  }

  subscribe(fn: Listener): void {
    this.listeners.push(fn);
  }

  /** Refreshes the UI now (controls call this after a change). */
  notify(): void {
    for (const f of this.listeners) f();
  }

  get frame(): Frame {
    return this.scene.frame;
  }

  setFrame(f: Frame): void {
    this.scene.frame = f;
    this.notify();
  }

  setRate(days: number): void {
    this.rateDays = days;
    this.playing = true;
    this.notify();
  }

  togglePlay(): void {
    this.playing = !this.playing;
    this.notify();
  }

  get days(): number {
    return toDays(this.t);
  }

  goTo(index: number): void {
    const next = this.chapters[index];
    if (!next || !next.available) return;
    this.chapter?.exit(this);
    this.scene.labels.root.replaceChildren();
    this.chapterIndex = index;
    this.t = 0;
    this.tLimit = Infinity;
    this.scene.frame = 'rotating';
    this.scene.earthPhase = 0;
    this.scene.moonAxes = null;
    this.scene.setFollow(null);
    next.enter(this);
    this.notify();
  }

  restartChapter(): void {
    this.goTo(this.chapterIndex);
  }

  start(): void {
    const loop = (now: number) => {
      const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
      this.last = now;
      if (this.playing && dt > 0) this.t = Math.min(this.tLimit, this.t + fromDays(this.rateDays) * dt * (this.chapter?.rateScale?.(this) ?? 1));
      this.chapter?.frame(this, dt);
      this.scene.time = this.t;
      this.scene.updateBodies();
      this.scene.render();
      this.frameTimes.push(dt);
      if (this.frameTimes.length > 120) this.frameTimes.shift();
      this.uiTimer += dt;
      if (this.uiTimer > 0.15) {
        this.uiTimer = 0;
        this.notify();
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
