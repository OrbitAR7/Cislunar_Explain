import * as THREE from 'three';
import { MU } from '../physics/cr3bp';
import { S } from './Scene';

/**
 * Zero-velocity curves and surfaces of the rotating frame, drawn on the GPU from the
 * pseudo-potential: the forbidden region at Jacobi constant C is where 2U(x, y, z) < C.
 *   - a plane in the Earth-Moon (xy) plane shading the forbidden region and tracing the curve
 *   - an optional ray-marched surface 2U = C in 3D
 */
export class ZeroVelocity {
  readonly group = new THREE.Group();
  readonly plane: THREE.Mesh;
  readonly surface: THREE.Mesh;
  private readonly planeMat: THREE.ShaderMaterial;
  private readonly surfMat: THREE.ShaderMaterial;

  constructor() {
    const half = 1.7;
    this.planeMat = new THREE.ShaderMaterial({
      uniforms: { C: { value: 3.0 }, mu: { value: MU }, S: { value: S }, opacity: { value: 1 } },
      vertexShader: PLANE_VS,
      fragmentShader: PLANE_FS,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.plane = new THREE.Mesh(new THREE.PlaneGeometry(2 * half * S, 2 * half * S, 1, 1), this.planeMat);
    this.plane.rotation.x = -Math.PI / 2;
    this.plane.renderOrder = -1;

    const box = new THREE.BoxGeometry(3.2 * S, 1.6 * S, 3.2 * S); // x, z (up), y
    this.surfMat = new THREE.ShaderMaterial({
      uniforms: { C: { value: 3.0 }, mu: { value: MU }, S: { value: S }, boxHalf: { value: new THREE.Vector3(1.6, 0.8, 1.6) } },
      vertexShader: SURF_VS,
      fragmentShader: SURF_FS,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
    });
    this.surface = new THREE.Mesh(box, this.surfMat);
    this.surface.renderOrder = 2;
    this.surface.visible = false;
    this.group.add(this.plane, this.surface);
  }

  set C(c: number) {
    this.planeMat.uniforms.C!.value = c;
    this.surfMat.uniforms.C!.value = c;
  }

  dispose(): void {
    this.plane.geometry.dispose();
    this.surface.geometry.dispose();
    this.planeMat.dispose();
    this.surfMat.dispose();
  }
}

const POT = /* glsl */ `
uniform float mu;
float twoU(vec3 p) {
  float r1 = length(p - vec3(-mu, 0.0, 0.0));
  float r2 = length(p - vec3(1.0 - mu, 0.0, 0.0));
  return p.x * p.x + p.y * p.y + 2.0 * (1.0 - mu) / r1 + 2.0 * mu / r2;
}
vec3 grad2U(vec3 p) {
  vec3 d1 = p - vec3(-mu, 0.0, 0.0);
  vec3 d2 = p - vec3(1.0 - mu, 0.0, 0.0);
  float r1 = length(d1);
  float r2 = length(d2);
  return vec3(2.0 * p.x, 2.0 * p.y, 0.0) - 2.0 * (1.0 - mu) * d1 / (r1 * r1 * r1) - 2.0 * mu * d2 / (r2 * r2 * r2);
}`;

const PLANE_VS = /* glsl */ `
varying vec3 vWorld;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;

const PLANE_FS = /* glsl */ `
uniform float C;
uniform float S;
uniform float opacity;
varying vec3 vWorld;
${POT}
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  vec3 p = vec3(vWorld.x / S, -vWorld.z / S, 0.0);
  float f = twoU(p) - C;              // v² available; negative = forbidden
  float w = fwidth(f);
  float line = 1.0 - smoothstep(0.0, 1.6 * w, abs(f));
  // faint hatch inside the forbidden region
  float hatch = step(0.5, fract((vWorld.x + vWorld.z) * 0.18));
  float forb = step(f, 0.0);
  float edgeFade = 1.0 - smoothstep(1.35, 1.7, max(abs(p.x - 0.0), abs(p.y)));
  vec3 colF = vec3(1.0, 0.42, 0.5);
  float a = forb * (0.10 + 0.05 * hatch) + line * 0.95;
  vec3 col = mix(colF * 0.9, vec3(1.0, 0.62, 0.68), line);
  gl_FragColor = vec4(col, a * edgeFade * opacity);
}`;

const SURF_VS = /* glsl */ `
varying vec3 vWorld;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;

const SURF_FS = /* glsl */ `
uniform float C;
uniform float S;
uniform vec3 boxHalf;   // in nondimensional units: x, z(up), y
varying vec3 vWorld;
${POT}
#include <common>
#include <logdepthbuf_pars_fragment>
// three.js (x, y up, z) -> CR3BP (x, y, z)
vec3 toCr(vec3 w) { return vec3(w.x / S, -w.z / S, w.y / S); }
vec2 boxHit(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bmin - ro) * inv;
  vec3 t1 = (bmax - ro) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
}
void main() {
  #include <logdepthbuf_fragment>
  vec3 ro = toCr(cameraPosition);
  vec3 rd = normalize(toCr(vWorld) - ro);
  vec3 bh = vec3(boxHalf.x, boxHalf.z, boxHalf.y);
  vec2 th = boxHit(ro, rd, -bh, bh);
  float t0 = max(th.x, 0.0);
  float t1 = th.y;
  if (t1 <= t0) discard;
  const int N = 180;
  float dt = (t1 - t0) / float(N);
  float prev = twoU(ro + rd * t0) - C;
  float t = t0;
  bool hit = false;
  for (int i = 1; i <= N; i++) {
    float tn = t0 + dt * float(i);
    float f = twoU(ro + rd * tn) - C;
    if (sign(f) != sign(prev)) {
      float a = tn - dt;
      float b = tn;
      for (int k = 0; k < 8; k++) {
        float m = 0.5 * (a + b);
        float fm = twoU(ro + rd * m) - C;
        if (sign(fm) == sign(prev)) a = m; else b = m;
      }
      t = 0.5 * (a + b);
      hit = true;
      break;
    }
    prev = f;
  }
  if (!hit) discard;
  vec3 p = ro + rd * t;
  vec3 n = normalize(grad2U(p));
  float fres = pow(1.0 - abs(dot(n, rd)), 2.0);
  float diff = 0.35 + 0.65 * abs(dot(n, normalize(vec3(0.4, 0.3, 0.85))));
  vec3 col = mix(vec3(0.95, 0.42, 0.52), vec3(1.0, 0.75, 0.8), fres) * diff;
  gl_FragColor = vec4(col, 0.18 + 0.5 * fres);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
