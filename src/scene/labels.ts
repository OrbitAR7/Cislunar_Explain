import * as THREE from 'three';

export interface LabelOptions {
  /** centred above or below the point instead of beside it */
  place?: 'above' | 'below';
  /** pixels between the point (or the body's edge) and the label */
  gap?: number;
  /** radius of the body the label must clear, scene units */
  radius?: () => number;
  /** a body in the middle: the label goes outside its outline, in the direction of its point */
  around?: () => { middle: THREE.Vector3; radius: number };
}

interface Label extends LabelOptions {
  el: HTMLElement;
  get: () => THREE.Vector3 | null;
}

type Box = [x0: number, y0: number, x1: number, y1: number];
const hits = (b: Box, x: number, y: number, wide: number, tall: number) => b[0] < x + wide + 4 && b[2] > x - 4 && b[1] < y + tall && b[3] > y;

/** HTML labels pinned to 3D points (projected each frame). */
export class Labels {
  readonly root: HTMLElement;
  private readonly items = new Set<Label>();
  private readonly v = new THREE.Vector3();
  private readonly m = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'labels';
    this.root.setAttribute('aria-hidden', 'true');
    container.append(this.root);
  }

  add(text: string, get: () => THREE.Vector3 | null, cls = '', opts: LabelOptions = {}): HTMLElement {
    const el = document.createElement('div');
    el.className = `label3d ${cls}`;
    el.textContent = text;
    this.root.append(el);
    this.items.add({ el, get, ...opts });
    return el;
  }

  clear(): void {
    this.items.clear();
    this.root.replaceChildren();
  }

  /** `insetRight` and `insetBottom` are what panels cover on the right and at the bottom, px. */
  update(camera: THREE.PerspectiveCamera, w: number, h: number, insetRight = 0, insetBottom = 0): void {
    const placed: Box[] = [];
    for (const it of this.items) {
      const p = it.get();
      const dist = p ? camera.position.distanceTo(p) : 0;
      if (p) this.v.copy(p).project(camera);
      if (!p || Math.abs(this.v.z) > 1 || Math.abs(this.v.x) > 1 || Math.abs(this.v.y) > 1) {
        it.el.style.display = 'none';
        continue;
      }
      it.el.style.display = '';
      const x = (this.v.x * 0.5 + 0.5) * w;
      const y = (-this.v.y * 0.5 + 0.5) * h;
      const wide = it.el.offsetWidth;
      const tall = it.el.offsetHeight;
      const clear = ((it.radius?.() ?? 0) * h) / (2 * dist * Math.tan((camera.fov * Math.PI) / 360));
      const right = w - insetRight - 6;
      // keep clear of the camera buttons above and the note below
      const top = 42;
      const bottom = h - tall - (insetBottom ? insetBottom + 2 : w < 600 || x < 320 ? 58 : 6);
      const gap = it.gap ?? 8;
      let lx = x + clear + gap;
      let ly = y - tall / 2;
      if (it.around) {
        const { middle, radius } = it.around();
        this.m.copy(middle).project(camera);
        const cx = (this.m.x * 0.5 + 0.5) * w;
        const cy = (-this.m.y * 0.5 + 0.5) * h;
        const body = (radius * h) / (2 * camera.position.distanceTo(middle) * Math.tan((camera.fov * Math.PI) / 360));
        const far = Math.hypot(x - cx, y - cy);
        const angle = far > 3 ? Math.atan2(y - cy, x - cx) : -0.6;
        // try the point's own direction first, then turn away from labels already there
        for (const turn of [0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.7, -0.7]) {
          const [c, s] = [Math.cos(angle + turn), Math.sin(angle + turn)];
          const d = Math.max(body, far) + 8 + (Math.abs(c) * wide + Math.abs(s) * tall) / 2;
          lx = Math.max(6, Math.min(right - wide, cx + d * c - wide / 2));
          ly = Math.max(top, Math.min(bottom, cy + d * s - tall / 2));
          if (!placed.some((b) => hits(b, lx, ly, wide, tall))) break;
        }
      } else if (it.place) {
        lx = Math.max(6, Math.min(right - wide, x - wide / 2));
        const [above, below] = [y - clear - tall - gap + 2, y + clear + gap - 2];
        ly = it.place === 'above' ? (above < top ? below : above) : below > bottom ? above : below;
      } else {
        if (lx + wide > right) lx = x - clear - gap - wide;
        ly = Math.max(top, Math.min(bottom, ly));
      }
      // still on top of another label: move just above or below it
      for (const b of placed) if (hits(b, lx, ly, wide, tall)) ly = ly + tall / 2 < (b[1] + b[3]) / 2 ? b[1] - tall - 1 : b[3] + 1;
      placed.push([lx, ly, lx + wide, ly + tall]);
      it.el.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`;
    }
  }
}
