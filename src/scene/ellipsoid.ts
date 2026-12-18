import * as THREE from 'three';
import { eigSym3 } from '../physics/linalg';

const geo = new THREE.SphereGeometry(1, 40, 24);

/** A translucent "glass" ellipsoid with a bright rim, for covariance ellipsoids. */
export function ellipsoidMesh(color: THREE.ColorRepresentation, opacity = 1): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, opacity: { value: opacity } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color; uniform float opacity;
      varying vec3 vN; varying vec3 vV;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        gl_FragColor = vec4(color, (0.05 + 0.75 * rim) * opacity);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 3;
  return m;
}

const basis = new THREE.Matrix4();

/**
 * Shapes an ellipsoid mesh to the k-sigma surface of a CR3BP position covariance (symmetric 3×3
 * given as xx xy xz yy yz zz, nondimensional), scaled by `scale` scene units per unit.
 */
export function setEllipsoid(mesh: THREE.Mesh, cov6: ArrayLike<number>, k: number, scale: number): void {
  const [xx, xy, xz, yy, yz, zz] = [cov6[0]!, cov6[1]!, cov6[2]!, cov6[3]!, cov6[4]!, cov6[5]!];
  const { values, vectors } = eigSym3([xx, xy, xz, xy, yy, yz, xz, yz, zz]);
  // CR3BP axes (x, y, z) -> three.js (x, z, -y)
  const col = (j: number) => new THREE.Vector3(vectors[j]!, vectors[6 + j]!, -vectors[3 + j]!);
  const a = col(0);
  const b = col(1);
  const c = a.clone().cross(b); // right-handed
  basis.makeBasis(a, b, c);
  mesh.quaternion.setFromRotationMatrix(basis);
  const s = (v: number) => Math.max(1e-9, k * Math.sqrt(Math.max(0, v)) * scale);
  mesh.scale.set(s(values[0]), s(values[1]), s(values[2]));
}
