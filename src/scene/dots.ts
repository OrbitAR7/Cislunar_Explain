import * as THREE from 'three';

/** Plain round dots of a fixed size on screen, each with its own colour and opacity. */
export class Dots {
  readonly object: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pos: THREE.BufferAttribute;
  private readonly tint: THREE.BufferAttribute;

  constructor(readonly capacity: number, size: number) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(3 * capacity), 3).setUsage(THREE.DynamicDrawUsage);
    this.tint = new THREE.BufferAttribute(new Float32Array(4 * capacity), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('tint', this.tint);
    this.object = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { size: { value: size * Math.min(window.devicePixelRatio, 2) } },
        vertexShader: `attribute vec4 tint; varying vec4 vT; uniform float size;
          #include <common>
          #include <logdepthbuf_pars_vertex>
          void main(){ vT = tint; gl_PointSize = size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
          }`,
        fragmentShader: `varying vec4 vT;
          #include <common>
          #include <logdepthbuf_pars_fragment>
          void main(){
          #include <logdepthbuf_fragment>
          float a = vT.a * smoothstep(0.5, 0.36, length(gl_PointCoord - 0.5)); if (a < 0.01) discard; gl_FragColor = vec4(vT.rgb, a);
          #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.object.frustumCulled = false;
    this.object.renderOrder = 4;
  }

  put(i: number, x: number, y: number, z: number, color: THREE.Color, alpha: number): void {
    this.pos.setXYZ(i, x, y, z);
    this.tint.setXYZW(i, color.r, color.g, color.b, alpha);
  }

  /** Shows the first n dots as put. */
  draw(n: number): void {
    this.object.geometry.setDrawRange(0, Math.min(n, this.capacity));
    this.pos.needsUpdate = this.tint.needsUpdate = true;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.object.material.dispose();
  }
}
