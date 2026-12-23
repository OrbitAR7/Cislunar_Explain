import * as THREE from 'three';
import type { App } from '../app/App';
import type { CameraView, ReadoutRow, SourceLink, Step } from '../app/types';
import { MOON_X, L2 } from '../physics/tour';
import { MU, toDays } from '../physics/cr3bp';
import { FOV, prefersReducedMotion, S, SUN_PHASE } from '../scene/Scene';
import { h, setText } from '../ui/dom';
import { num } from '../ui/format';
import type { Binding } from '../ui/widgets';

export const DEG = Math.PI / 180;
export const CRAFT = '#e6a15c';
export const PATH = '#94b3c4';
export const POINT = '#dedcd7';

export const CONSTANTS: SourceLink = { text: 'masses and distances: orbital-mechanics-jl', href: 'https://github.com/OrbitAR7/orbital-mechanics-jl' };
export const OM: SourceLink = { text: 'equations and orbits: orbital-mechanics-jl', href: 'https://github.com/OrbitAR7/orbital-mechanics-jl#halo-orbits-around-the-moon-from-the-mass-ratio-alone' };
export const HK: SourceLink = { text: 'reference orbit: HaloKeeping.jl', href: 'https://github.com/OrbitAR7/HaloKeeping.jl#verification' };

/** Scene position of a point of the turning frame. */
export const at = (p: ArrayLike<number>, out = new THREE.Vector3(), i = 0): THREE.Vector3 => out.set(p[i]! * S, p[i + 2]! * S, -p[i + 1]! * S);
export const MOON = at([MOON_X, 0, 0]);
export const EARTH = at([-MU, 0, 0]);
export const L2_AT = at(L2);

/** label options for a dot or a mark: clear of it, and not on a phone's edge */
export const DOT = { gap: 13 };

type Drawable = THREE.Object3D | { object: THREE.Object3D; dispose(): void };
export type Add = <T extends Drawable>(o: T) => T;

export interface ViewOptions {
  margin?: number;
  duration?: number;
  fov?: number;
}

/** What every guided step shares: its objects on the stage, the note on scale, the camera and the clock. */
export abstract class StepBase implements Step {
  readonly kind = 'step' as const;
  abstract id: string;
  abstract title: string;
  abstract body: string[];
  abstract action: string;
  abstract lead: string;
  abstract sources: SourceLink[];
  abstract limits: string;
  /** simulated days per second */
  protected pace = 1;
  /** where the sunlight comes from: a direction in the turning view, rad */
  protected sun = -78 * DEG;
  /** extra light on the Earth, 0 to 1 */
  protected earthLight = 1;
  /** seconds to stand still at the start */
  protected wait = 0;
  protected app!: App;
  /** the visitor has used the control, so the step stops showing it by itself */
  protected touched = false;
  private objects: Drawable[] = [];
  private marks: [THREE.Sprite, number][] = [];
  private entered = 0;
  private held = 0;
  private readonly badge = h('div', { class: 'overlay scale-badge' });

  /** Sets up the scene; `add` puts objects on the stage and takes them away again on exit. */
  protected abstract build(app: App, add: Add): void;
  protected abstract update(app: App, dt: number): void;
  /** Points the camera at the step's own view. */
  protected abstract frameView(duration?: number): void;
  /** What an expert wants to know, and extra controls. */
  abstract deeper(app: App, b: Binding[]): HTMLElement[];
  abstract describe(app: App): string;
  protected leave(): void {}

  /** Keeps a dot or a mark the same size on the screen, whatever the zoom; a little smaller on a phone. */
  protected sized<T extends THREE.Sprite>(sprite: T, pixels: number): T {
    this.marks.push([sprite, pixels]);
    return sprite;
  }

  protected get small(): boolean {
    return this.app.scene.width < 600;
  }

  enter(app: App): void {
    this.app = app;
    this.touched = false;
    this.entered = performance.now();
    app.rateDays = this.pace;
    app.playing = !prefersReducedMotion();
    app.scene.sunFixed = true;
    app.scene.sunPhase = this.sun;
    app.scene.earthFill = this.earthLight;
    this.build(app, (o) => {
      this.objects.push(o);
      app.scene.world.add(o instanceof THREE.Object3D ? o : o.object);
      return o;
    });
    app.scene.renderer.domElement.parentElement!.append(this.badge);
    app.scene.onResize = () => this.frameView(0);
    // on a narrow screen the note is as wide as the picture: keep the picture above it
    app.scene.setInsetBottom(app.scene.width < 600 ? this.badge.offsetHeight + 12 : 0);
    this.frameView(0);
  }

  exit(app: App): void {
    for (const o of this.objects) {
      app.scene.world.remove(o instanceof THREE.Object3D ? o : o.object);
      if (!(o instanceof THREE.Object3D)) o.dispose();
      else
        o.traverse((c) => {
          if (c instanceof THREE.Mesh || c instanceof THREE.Line) (c.geometry as THREE.BufferGeometry).dispose();
        });
    }
    this.objects = [];
    this.marks = [];
    this.badge.remove();
    const s = app.scene;
    s.onResize = null;
    s.setInsetBottom(0);
    s.sunFixed = false;
    s.sunPhase = SUN_PHASE;
    s.earthFill = 0;
    s.spin = 0;
    s.world.position.set(0, 0, 0);
    s.turnStars(0);
    s.showStars(true);
    s.setFov(FOV);
    this.leave();
  }

  frame(app: App, dt: number): void {
    this.update(app, dt);
    const { camera, height } = app.scene;
    const unit = (2 * Math.tan((camera.fov * DEG) / 2) * (this.small ? 0.8 : 1)) / height;
    for (const [sprite, pixels] of this.marks) sprite.scale.setScalar(pixels * unit);
  }

  controls(_app: App, _b: Binding[]): HTMLElement[] {
    return [];
  }

  readout(_app: App): ReadoutRow[] {
    return [];
  }

  /** Real seconds since the step began. */
  protected get seconds(): number {
    return (performance.now() - this.entered) / 1000;
  }

  rateScale(_app: App): number {
    return this.seconds < this.wait ? 0 : 1;
  }

  clock(app: App): string | null {
    const hours = app.days * 24;
    return hours < 48 ? `${num(hours)} h` : `${num(Math.floor(app.days))} d ${num(Math.floor(hours % 24))} h`;
  }

  frameName(_app: App): string {
    const d = this.pace;
    const hours = Math.round(d * 24);
    return `One second here is ${d < 1 ? (hours === 1 ? 'one hour' : `${num(hours)} hours`) : d === 1 ? 'one day' : `${num(d, Number.isInteger(d) ? 0 : 1)} days`}`;
  }

  cameraViews(_app: App): CameraView[] {
    return [{ label: 'Reset view', go: () => this.frameView() }];
  }

  /** The note on what is to scale and what is not. */
  protected note(text: string): void {
    setText(this.badge, text);
  }

  /** Starts the clock again from zero after a visitor's choice. */
  protected replay(): void {
    this.touched = true;
    this.app.t = 0;
    this.app.playing = true;
    this.app.notify();
  }

  /** Holds the last picture for a moment and then starts the clock again. */
  protected repeat(end: number, dt: number, hold = 2): void {
    if (this.app.t < end - 1e-9 || !this.app.playing) this.held = 0;
    else if ((this.held += dt) > hold) {
      this.held = 0;
      this.app.t = 0;
    }
  }

  /** Flies to azimuth and height angle (rad), as close as shows all the points beside any panel. */
  protected fit(points: readonly THREE.Vector3[], az: number, up: number, { margin = 1.12, duration = 1.8, fov = FOV }: ViewOptions = {}): void {
    const s = this.app.scene;
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(up), Math.sin(up), Math.cos(az) * Math.cos(up));
    const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
    const top = new THREE.Vector3().crossVectors(dir, right);
    const span = (v: THREE.Vector3) => {
      const d = points.map((p) => p.dot(v));
      return [Math.min(...d), Math.max(...d)] as const;
    };
    const mid = (v: THREE.Vector3) => (span(v)[0] + span(v)[1]) / 2;
    const target = new THREE.Vector3().addScaledVector(dir, mid(dir)).addScaledVector(right, mid(right)).addScaledVector(top, mid(top));
    const tan = Math.tan((fov * DEG) / 2) / margin;
    let dist = 0;
    for (const p of points) {
      tmp.subVectors(p, target);
      dist = Math.max(dist, tmp.dot(dir) + Math.max(Math.abs(tmp.dot(right)) / (tan * s.freeAspect), Math.abs(tmp.dot(top)) / (tan * s.freeHeight)));
    }
    s.flyTo(target.clone().addScaledVector(dir, dist), target, duration, { fov, swing: true });
  }
}

const tmp = new THREE.Vector3();

export const para = (html: string, cls?: string): HTMLElement => {
  const p = h('p', { class: cls });
  p.innerHTML = html;
  return p;
};

export const table = (head: string[], rows: string[][]): HTMLElement =>
  h('table', { class: 'plain' }, h('thead', {}, h('tr', {}, ...head.map((t) => h('th', {}, t)))), h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((t) => h('td', {}, t))))));

/** A two-column table whose right side follows the scene. */
export function liveTable(rows: () => [string, string][], b: Binding[]): HTMLElement {
  const first = rows();
  const cells = first.map(([, v]) => h('td', {}, v));
  b.push(() => rows().forEach(([, v], i) => setText(cells[i]!, v)));
  return h('table', { class: 'plain' }, h('tbody', {}, ...first.map(([k], i) => h('tr', {}, h('td', {}, k), cells[i]!))));
}

/** "71,000 km" */
export const farKm = (km: number, to = 1000): string => `${num(Math.round(km / to) * to)} km`;
/** "6.6 days" */
export const inDays = (t: number): string => `${num(toDays(t), 1)} days`;
