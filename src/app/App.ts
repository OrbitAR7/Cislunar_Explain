import { fromDays, toDays, type Frame } from '../physics/cr3bp';
import { prefersReducedMotion, Scene } from '../scene/Scene';
import type { Step, Stop } from './types';

/** Simulation rates, in days of simulated time per second of real time. */
export const RATES: { days: number; label: string }[] = [
  { days: 1 / 24, label: '1 h/s' },
  { days: 6 / 24, label: '6 h/s' },
  { days: 1, label: '1 d/s' },
  { days: 4, label: '4 d/s' },
];

type Listener = () => void;

/** Application state: the simulation clock, the current step, what is on the stage, and the scene. */
export class App {
  readonly scene: Scene;
  readonly steps: Step[];
  index = -1;
  /** the step's full scene is on the stage in place of its simple one */
  full = false;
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

  constructor(stage: HTMLElement, steps: Step[]) {
    this.scene = new Scene(stage);
    this.steps = steps;
    if (prefersReducedMotion()) this.playing = false;
  }

  get step(): Step | null {
    return this.steps[this.index] ?? null;
  }

  /** What is on the stage: the step, or its full scene. */
  get chapter(): Stop | null {
    return (this.full ? this.step?.full : null) ?? this.step;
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

  goTo(index: number, full = false): void {
    const step = this.steps[index];
    if (!step) return;
    this.chapter?.exit(this);
    this.scene.labels.clear();
    this.index = index;
    this.full = full && !!step.full;
    this.t = 0;
    this.tLimit = Infinity;
    this.scene.frame = 'rotating';
    this.scene.earthPhase = 0;
    this.scene.moonAxes = null;
    this.scene.setFollow(null);
    this.chapter!.enter(this);
    this.notify();
  }

  restart(): void {
    this.goTo(this.index, this.full);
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
