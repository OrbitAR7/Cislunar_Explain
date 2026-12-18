import * as THREE from 'three';

interface Label {
  el: HTMLElement;
  get: () => THREE.Vector3 | null;
}

/** HTML labels pinned to 3D points (projected each frame). */
export class Labels {
  readonly root: HTMLElement;
  private readonly items = new Set<Label>();
  private readonly v = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'labels';
    this.root.setAttribute('aria-hidden', 'true');
    container.append(this.root);
  }

  add(text: string, get: () => THREE.Vector3 | null, cls = ''): { el: HTMLElement; remove: () => void } {
    const el = document.createElement('div');
    el.className = `label3d ${cls}`;
    el.textContent = text;
    this.root.append(el);
    const item = { el, get };
    this.items.add(item);
    return {
      el,
      remove: () => {
        el.remove();
        this.items.delete(item);
      },
    };
  }

  update(camera: THREE.Camera, w: number, h: number): void {
    for (const it of this.items) {
      const p = it.get();
      if (!p) {
        it.el.style.display = 'none';
        continue;
      }
      this.v.copy(p).project(camera);
      if (this.v.z > 1 || this.v.z < -1 || Math.abs(this.v.x) > 1.2 || Math.abs(this.v.y) > 1.2) {
        it.el.style.display = 'none';
        continue;
      }
      it.el.style.display = '';
      const x = (this.v.x * 0.5 + 0.5) * w;
      const y = (-this.v.y * 0.5 + 0.5) * h;
      // flip to the left of the point when the label would run off the right edge
      const flip = x + 8 + it.el.offsetWidth > w - 4;
      it.el.style.transform = flip
        ? `translate(${(x - 8 - it.el.offsetWidth).toFixed(1)}px, ${(y - 8).toFixed(1)}px)`
        : `translate(${(x + 8).toFixed(1)}px, ${(y - 8).toFixed(1)}px)`;
    }
  }
}
