import * as THREE from 'three';

let glow: THREE.Texture | null = null;

/** A round dot with a faint soft edge (canvas-generated). */
export function glowTexture(): THREE.Texture {
  if (glow) return glow;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.2, 'rgba(255,255,255,1)');
  grd.addColorStop(0.27, 'rgba(255,255,255,0.16)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.05)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  glow = new THREE.CanvasTexture(c);
  glow.colorSpace = THREE.SRGBColorSpace;
  return glow;
}

/** A dot of constant screen size (size as a fraction of the view height). */
export function marker(color: THREE.ColorRepresentation, size = 0.03, opacity = 1): THREE.Sprite {
  const m = new THREE.SpriteMaterial({
    map: glowTexture(),
    color,
    sizeAttenuation: false,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
  });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(size);
  s.renderOrder = 5;
  return s;
}

/** A diamond glyph (for equilibrium points), constant screen size. */
export function diamond(color: THREE.ColorRepresentation, size = 0.016): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  g.translate(16, 16);
  g.rotate(Math.PI / 4);
  g.strokeStyle = 'white';
  g.lineWidth = 3;
  g.strokeRect(-8, -8, 16, 16);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, color, sizeAttenuation: false, transparent: true, depthWrite: false }));
  s.scale.setScalar(size);
  s.renderOrder = 4;
  return s;
}

/**
 * A small modular station in the style of a lunar-orbit outpost (not a model of any real
 * one), kept at a constant apparent size by `keepScreenSize`.
 */
export function station(): THREE.Group {
  const g = new THREE.Group();
  const hull = new THREE.MeshStandardMaterial({ color: 0xd8dce6, roughness: 0.5, metalness: 0.4 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xc9a85a, roughness: 0.4, metalness: 0.7 });
  const panel = new THREE.MeshStandardMaterial({ color: 0x1d3a7a, roughness: 0.35, metalness: 0.6, emissive: 0x0a1840, emissiveIntensity: 0.6 });
  const cyl = (r: number, l: number, m: THREE.Material, x: number) => {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 16), m);
    c.rotation.z = Math.PI / 2;
    c.position.x = x;
    g.add(c);
  };
  cyl(0.5, 2.2, hull, 0);
  cyl(0.42, 1.4, gold, 1.8);
  cyl(0.55, 1.6, hull, -1.9);
  cyl(0.3, 0.6, hull, -3.0);
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.2), hull);
    arm.position.set(1.8, 0, s * 0.95);
    g.add(arm);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.05, 3.4), panel);
    wing.position.set(1.8, 0, s * 3.2);
    g.add(wing);
  }
  const halo = marker(0xe6a15c, 0.03, 0.4);
  g.add(halo);
  return g;
}

/** Rescales an object so that it spans about `px` pixels on screen. */
export function keepScreenSize(obj: THREE.Object3D, camera: THREE.PerspectiveCamera, viewHeightPx: number, px: number, modelSize = 8): void {
  const d = camera.position.distanceTo(obj.getWorldPosition(tmp));
  const worldPerPx = (2 * d * Math.tan((camera.fov * Math.PI) / 360)) / viewHeightPx;
  obj.scale.setScalar((px * worldPerPx) / modelSize);
}

const tmp = new THREE.Vector3();
