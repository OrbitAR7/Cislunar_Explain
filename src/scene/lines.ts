import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const materials = new Set<LineMaterial>();

/** Keeps every fat-line material's resolution in step with the canvas. */
export function setLineResolution(w: number, h: number): void {
  for (const m of materials) m.resolution.set(w, h);
}

export interface FatLineOptions {
  color?: THREE.ColorRepresentation;
  width?: number;
  opacity?: number;
  vertexColors?: boolean;
  additive?: boolean;
  dashed?: boolean;
  dashSize?: number;
  gapSize?: number;
  depthTest?: boolean;
}

/**
 * A screen-space-width polyline with a fixed capacity whose points can be rewritten every
 * frame without reallocating (three.js LineSegments2 with its instance buffers kept).
 */
export class FatLine {
  readonly object: LineSegments2;
  readonly material: LineMaterial;
  private readonly geometry: LineSegmentsGeometry;
  private readonly pos: Float32Array;
  private readonly col: Float32Array | null;
  private readonly posBuf: THREE.InstancedInterleavedBuffer;
  private readonly colBuf: THREE.InstancedInterleavedBuffer | null;
  readonly capacity: number;

  constructor(capacity: number, opts: FatLineOptions = {}) {
    this.capacity = capacity;
    this.geometry = new LineSegmentsGeometry();
    this.pos = new Float32Array(Math.max(1, capacity - 1) * 6);
    this.posBuf = new THREE.InstancedInterleavedBuffer(this.pos, 6, 1);
    this.posBuf.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('instanceStart', new THREE.InterleavedBufferAttribute(this.posBuf, 3, 0));
    this.geometry.setAttribute('instanceEnd', new THREE.InterleavedBufferAttribute(this.posBuf, 3, 3));
    if (opts.vertexColors) {
      this.col = new Float32Array(this.pos.length);
      this.colBuf = new THREE.InstancedInterleavedBuffer(this.col, 6, 1);
      this.colBuf.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute('instanceColorStart', new THREE.InterleavedBufferAttribute(this.colBuf, 3, 0));
      this.geometry.setAttribute('instanceColorEnd', new THREE.InterleavedBufferAttribute(this.colBuf, 3, 3));
    } else {
      this.col = null;
      this.colBuf = null;
    }
    this.material = new LineMaterial({
      color: opts.vertexColors ? 0xffffff : (opts.color ?? 0xffffff),
      linewidth: opts.width ?? 2,
      transparent: true,
      opacity: opts.opacity ?? 1,
      vertexColors: !!opts.vertexColors,
      dashed: !!opts.dashed,
      dashSize: opts.dashSize ?? 1,
      gapSize: opts.gapSize ?? 1,
      depthWrite: false,
      depthTest: opts.depthTest ?? true,
      toneMapped: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    materials.add(this.material);
    this.object = new LineSegments2(this.geometry, this.material);
    this.object.frustumCulled = false;
    this.geometry.instanceCount = 0;
  }

  /**
   * Sets the polyline from n points (xyz triplets in `pts`), optionally with n colours (rgb).
   */
  set(pts: ArrayLike<number>, n: number, colors?: ArrayLike<number>): void {
    n = Math.min(n, this.capacity);
    const p = this.pos;
    for (let i = 0; i < n - 1; i++) {
      const a = 3 * i;
      const o = 6 * i;
      p[o] = pts[a]!;
      p[o + 1] = pts[a + 1]!;
      p[o + 2] = pts[a + 2]!;
      p[o + 3] = pts[a + 3]!;
      p[o + 4] = pts[a + 4]!;
      p[o + 5] = pts[a + 5]!;
    }
    if (this.col && colors) {
      const c = this.col;
      for (let i = 0; i < n - 1; i++) {
        const a = 3 * i;
        const o = 6 * i;
        c[o] = colors[a]!;
        c[o + 1] = colors[a + 1]!;
        c[o + 2] = colors[a + 2]!;
        c[o + 3] = colors[a + 3]!;
        c[o + 4] = colors[a + 4]!;
        c[o + 5] = colors[a + 5]!;
      }
      this.colBuf!.needsUpdate = true;
    }
    this.geometry.instanceCount = Math.max(0, n - 1);
    this.posBuf.needsUpdate = true;
    if (this.material.dashed) this.object.computeLineDistances();
  }

  set visible(v: boolean) {
    this.object.visible = v;
  }

  dispose(): void {
    materials.delete(this.material);
    this.geometry.dispose();
    this.material.dispose();
  }
}
