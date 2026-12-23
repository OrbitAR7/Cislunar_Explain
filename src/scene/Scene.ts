import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MU, R_EARTH_KM, R_MOON_KM, L_STAR_KM, T_STAR_S, toInertial, type Frame } from '../physics/cr3bp';
import { setLineResolution } from './lines';
import { Labels } from './labels';

/** Scene units per nondimensional length (the Earth-Moon distance is 100 units). */
export const S = 100;
const YEAR_ND = (365.25 * 86400) / T_STAR_S;
const EARTH_SPIN = (2 * Math.PI * T_STAR_S) / 86164.0905; // sidereal rotation, rad per time unit

/** CR3BP (x, y, z) with z up, mapped to three.js (y up). */
export function toThree(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(x * S, z * S, -y * S);
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

interface Flight {
  fromPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPos: THREE.Vector3;
  toTarget: THREE.Vector3;
  start: number;
  duration: number;
  fromFov: number;
  toFov: number;
  /** go round the target instead of straight */
  swing: boolean;
}

/** The camera's usual field of view, degrees. */
export const FOV = 38;

/**
 * The three.js stage: renderer, camera and controls, starfield, Earth and Moon, the Sun's
 * light, and the frame in which everything is drawn.
 */
export class Scene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly labels: Labels;
  readonly world = new THREE.Group();
  frame: Frame = 'rotating';
  /** simulation time (nondimensional) the bodies are drawn at */
  time = 0;
  readonly earth: THREE.Group;
  readonly moon: THREE.Group;
  private readonly earthMat: THREE.ShaderMaterial;
  private readonly sun: THREE.DirectionalLight;
  private readonly stars: THREE.Points;
  private readonly container: HTMLElement;
  private flight: Flight | null = null;
  /** camera target follows this point each frame when set */
  follow: (() => THREE.Vector3) | null = null;
  private readonly followPrev = new THREE.Vector3();
  private followInit = false;
  readonly lowPower: boolean;
  /** angle of the Earth's prime meridian from the rotating x-axis at t = 0 (rad) */
  earthPhase = 0;
  /**
   * The Moon's mean-Earth axes in the rotating frame (row-major 3×3, ME → rotating), or
   * null for a uniformly rotating Moon whose longitude 0 faces the Earth.
   */
  moonAxes: ArrayLike<number> | null = null;
  /** how far everything drawn is turned about the vertical (rad), for views from outside */
  spin = 0;
  /** direction of the sunlight at t = 0 in the rotating frame (rad) */
  sunPhase = SUN_PHASE;
  /** keep the sunlight where it is, so that the bodies stay lit from the camera's side */
  sunFixed = false;
  /** extra light on the Earth from all sides, 0 to 1, so that it is recognised where it is small or turned from the Sun */
  earthFill = 0;
  width = 1;
  height = 1;
  /** pixels on the right that a panel covers; the picture is centred in what is left */
  private insetRight = 0;
  /** pixels at the bottom that a note covers */
  private insetBottom = 0;
  /** called after a real change of shape, so a step can refit its view */
  onResize: (() => void) | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.lowPower = window.matchMedia?.('(max-width: 960px)').matches ?? false;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.lowPower ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x08090a);
    container.append(this.renderer.domElement);
    this.renderer.domElement.setAttribute('tabindex', '0');

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.001, 50000);
    this.camera.position.set(40, 60, 140);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    // on phones one finger scrolls the page when it moves vertically
    if (this.lowPower) this.renderer.domElement.style.touchAction = 'pan-y';
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.05;
    this.controls.maxDistance = 2500;
    this.controls.zoomSpeed = 0.9;
    // zoom towards what is under the cursor, so the user can get down to the Moon
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('start', () => (this.flight = null));

    this.labels = new Labels(container);
    this.scene.add(this.world);
    this.stars = makeStars(this.lowPower ? 3000 : 7000);
    this.scene.add(this.stars);

    this.sun = new THREE.DirectionalLight(0xffffff, 3.2);
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(0x8899cc, 0x000000, 0.05));

    const loader = new THREE.TextureLoader();
    const tex = (url: string) => {
      const t = loader.load(url);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    };
    // Earth: day and night maps lit by the Sun direction, and a thin atmosphere rim
    this.earthMat = new THREE.ShaderMaterial({
      uniforms: {
        dayMap: { value: tex('./textures/earth_day_2k.jpg') },
        nightMap: { value: tex('./textures/earth_night_2k.jpg') },
        sunDir: { value: new THREE.Vector3(1, 0, 0) },
        fill: { value: 0 },
      },
      vertexShader: EARTH_VS,
      fragmentShader: EARTH_FS,
    });
    const rE = (R_EARTH_KM / L_STAR_KM) * S;
    this.earth = new THREE.Group();
    const earthMesh = new THREE.Mesh(new THREE.SphereGeometry(rE, 96, 64), this.earthMat);
    earthMesh.name = 'earth-surface';
    const atmo = new THREE.Mesh(
      new THREE.SphereGeometry(rE * 1.035, 64, 48),
      new THREE.ShaderMaterial({
        uniforms: { sunDir: this.earthMat.uniforms.sunDir! },
        vertexShader: ATMO_VS,
        fragmentShader: ATMO_FS,
        side: THREE.BackSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.earth.add(earthMesh, atmo);

    const rM = (R_MOON_KM / L_STAR_KM) * S;
    const moonColor = tex('./textures/moon_color_2k.jpg');
    const relief = loader.load('./textures/moon_relief_1k.jpg');
    this.moon = new THREE.Group();
    const moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(rM, 96, 64),
      new THREE.MeshStandardMaterial({ map: moonColor, bumpMap: relief, bumpScale: 2.2, roughness: 1, metalness: 0 }),
    );
    moonMesh.name = 'moon-surface';
    this.moon.add(moonMesh);
    this.world.add(this.earth, this.moon);

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(container);
    this.resize();
  }

  setInset(right: number): void {
    if (right === this.insetRight) return;
    this.insetRight = right;
    this.resize();
    this.onResize?.();
  }

  setInsetBottom(bottom: number): void {
    this.insetBottom = bottom;
    this.resize();
  }

  /** The share of the stage's height that no note covers. */
  get freeHeight(): number {
    return Math.max(0.5, 1 - this.insetBottom / this.height);
  }

  /** Width over height of the part of the stage that no panel covers. */
  get freeAspect(): number {
    return Math.max(0.3, (this.width - this.insetRight) / this.height);
  }

  resize(): void {
    const old = this.freeAspect;
    const w = (this.width = this.container.clientWidth || 1);
    const h = (this.height = this.container.clientHeight || 1);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.insetRight > 0 || this.insetBottom > 0) this.camera.setViewOffset(w, h, this.insetRight / 2, this.insetBottom / 2, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    setLineResolution(w * pr, h * pr);
    // small changes (a phone's address bar) should not undo the visitor's own view
    if (Math.abs(this.freeAspect / old - 1) > 0.08) this.onResize?.();
  }

  /** Scene position of a rotating-frame point (nondimensional) at time t in the current frame. */
  place(p: ArrayLike<number>, t: number, out: THREE.Vector3): THREE.Vector3 {
    const q = tmpArr;
    toInertial(p, t, this.frame, q);
    return toThree(q[0]!, q[1]!, q[2]!, out);
  }

  /** Positions the bodies and the Sun for the current time and frame. */
  updateBodies(): void {
    const t = this.time;
    this.world.rotation.y = this.spin;
    this.place([-MU, 0, 0], t, this.earth.position);
    this.place([1 - MU, 0, 0], t, this.moon.position);
    const frameAngle = this.frame === 'rotating' ? 0 : t; // rotation of the rotating frame seen from this frame
    // The sphere's texture has longitude 0 on the mesh's +x axis and north up. The Moon
    // keeps its near side (longitude 0) towards the Earth (−x in the rotating frame).
    if (this.moonAxes && this.frame === 'rotating') {
      const m = this.moonAxes;
      // rotating (x, y, z) -> three (x, z, -y): R3 = P M P^-1
      moonBasis.set(m[0]!, m[2]!, -m[1]!, 0, m[6]!, m[8]!, -m[7]!, 0, -m[3]!, -m[5]!, m[4]!, 0, 0, 0, 0, 1);
      this.moon.quaternion.setFromRotationMatrix(moonBasis);
    } else this.moon.rotation.set(0, frameAngle + Math.PI, 0);
    // the Earth turns at its sidereal rate in inertial space; earthPhase places the prime
    // meridian at t = 0 (rotation about the vertical by a puts longitude 0 at angle a)
    this.earth.rotation.set(0, this.earthPhase + EARTH_SPIN * t - (this.frame === 'rotating' ? t : 0), 0);
    // the Sun direction: fixed in inertial space apart from the annual motion; in the
    // rotating frame it turns once per synodic month
    const sunAngle = this.sunPhase + this.spin + (this.sunFixed ? 0 : (2 * Math.PI * t) / YEAR_ND - (this.frame === 'rotating' ? t : 0));
    const dir = toThree(Math.cos(sunAngle), Math.sin(sunAngle), 0, tmpV);
    this.sun.position.copy(dir).multiplyScalar(1000);
    this.sun.target.position.set(0, 0, 0);
    (this.earthMat.uniforms.sunDir!.value as THREE.Vector3).copy(dir).normalize();
    this.earthMat.uniforms.fill!.value = this.earthFill;
  }

  /** Hides the stars where they could be taken for something else. */
  showStars(on: boolean): void {
    this.stars.visible = on;
  }

  /** Turns the sky (rad); it is decoration, and stays put except where a step says otherwise. */
  turnStars(angle: number): void {
    this.stars.rotation.y = angle;
  }

  /** Eased camera flight; instant when the user prefers reduced motion. */
  flyTo(position: THREE.Vector3, target: THREE.Vector3, duration = 1.4, { fov = this.camera.fov, swing = false } = {}): void {
    this.follow = null;
    this.followInit = false;
    if (prefersReducedMotion() || duration <= 0) {
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.setFov(fov);
      this.flight = null;
      return;
    }
    this.flight = {
      fromPos: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      toPos: position.clone(),
      toTarget: target.clone(),
      start: performance.now(),
      duration: duration * 1000,
      fromFov: this.camera.fov,
      toFov: fov,
      swing,
    };
  }

  setFov(fov: number): void {
    if (fov === this.camera.fov) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** True while an eased camera flight is under way. */
  get flying(): boolean {
    return this.flight !== null;
  }

  /** Makes the camera track a moving point, keeping its offset (or flying there first). */
  setFollow(get: (() => THREE.Vector3) | null): void {
    this.follow = get;
    this.followInit = false;
  }

  render(): void {
    if (this.flight) {
      const f = this.flight;
      const a = Math.min(1, (performance.now() - f.start) / f.duration);
      const e = a < 0.5 ? 4 * a * a * a : 1 - (-2 * a + 2) ** 3 / 2;
      this.controls.target.lerpVectors(f.fromTarget, f.toTarget, e);
      if (f.swing) {
        sphA.setFromVector3(tmpV2.subVectors(f.fromPos, f.fromTarget));
        sphB.setFromVector3(tmpV2.subVectors(f.toPos, f.toTarget));
        let turn = sphB.theta - sphA.theta;
        turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
        sphA.radius *= (sphB.radius / sphA.radius) ** e;
        sphA.phi += (sphB.phi - sphA.phi) * e;
        sphA.theta += turn * e;
        this.camera.position.setFromSpherical(sphA).add(this.controls.target);
      } else this.camera.position.lerpVectors(f.fromPos, f.toPos, e);
      this.setFov(f.fromFov + (f.toFov - f.fromFov) * e);
      if (a >= 1) this.flight = null;
    } else if (this.follow) {
      const p = this.follow();
      if (this.followInit) {
        const d = tmpV2.copy(p).sub(this.followPrev);
        this.camera.position.add(d);
        this.controls.target.add(d);
      } else {
        const d = tmpV2.copy(p).sub(this.controls.target);
        this.camera.position.add(d);
        this.controls.target.copy(p);
        this.followInit = true;
      }
      this.followPrev.copy(p);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labels.update(this.camera, this.width, this.height, this.insetRight, this.insetBottom);
  }
}

/** where the chapters have the Sun at t = 0 */
export const SUN_PHASE = 0.6;
const sphA = new THREE.Spherical();
const sphB = new THREE.Spherical();
const tmpArr = [0, 0, 0];
const moonBasis = new THREE.Matrix4();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();

function makeStars(n: number): THREE.Points {
  // decorative: a seeded random sky, denser towards a tilted band
  let seed = 1234567;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const tilt = new THREE.Matrix4().makeRotationX(1.05).multiply(new THREE.Matrix4().makeRotationZ(0.4));
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const band = rnd() < 0.45;
    const u = rnd() * 2 - 1;
    const th = rnd() * Math.PI * 2;
    const z = band ? (rnd() - 0.5) * 0.35 : u;
    const r = Math.sqrt(1 - z * z);
    v.set(r * Math.cos(th), z, r * Math.sin(th)).applyMatrix4(tilt).multiplyScalar(9000);
    pos.set([v.x, v.y, v.z], i * 3);
    const m = rnd() ** 3;
    size[i] = 0.6 + 2.6 * m;
    const temp = rnd();
    const c = temp < 0.2 ? [1, 0.82, 0.68] : temp < 0.6 ? [0.95, 0.96, 1] : [0.72, 0.82, 1];
    const b = 0.35 + 0.65 * m;
    col.set([c[0]! * b, c[1]! * b, c[2]! * b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    vertexShader: `attribute float size; varying vec3 vColor;
      void main(){ vColor = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * ${Math.min(window.devicePixelRatio, 2).toFixed(2)}; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vColor; void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(d)); gl_FragColor = vec4(vColor * a, a); }`,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -10;
  // the sky stays centred on the camera
  pts.onBeforeRender = (_r, _s, cam) => pts.position.copy(cam.position);
  return pts;
}

const EARTH_VS = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalW;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vUv = uv;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const EARTH_FS = /* glsl */ `
uniform sampler2D dayMap;
uniform sampler2D nightMap;
uniform vec3 sunDir;
uniform float fill;
varying vec2 vUv;
varying vec3 vNormalW;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float ndl = dot(normalize(vNormalW), sunDir);
  vec3 day = texture2D(dayMap, vUv).rgb;
  vec3 night = texture2D(nightMap, vUv).rgb;
  float dayMix = smoothstep(-0.12, 0.18, ndl);
  vec3 col = day * (0.04 + 1.25 * max(ndl, 0.0)) * dayMix + night * vec3(1.0, 0.85, 0.6) * 1.4 * (1.0 - dayMix);
  // the map's sea is almost black: lift it and add the blue of the air, on the night side too
  vec3 lifted = pow(day, vec3(0.72)) + vec3(0.02, 0.07, 0.16);
  col = mix(col, lifted * (0.4 + 0.75 * max(ndl, 0.0)), fill);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const ATMO_VS = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vViewDir;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;

const ATMO_FS = /* glsl */ `
uniform vec3 sunDir;
varying vec3 vNormalW;
varying vec3 vViewDir;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float rim = pow(1.0 - abs(dot(normalize(vNormalW), vViewDir)), 3.0);
  float lit = smoothstep(-0.3, 0.4, dot(-normalize(vNormalW), sunDir));
  vec3 c = vec3(0.30, 0.62, 1.0) * rim * (0.25 + 1.1 * lit);
  gl_FragColor = vec4(c, rim);
}`;
