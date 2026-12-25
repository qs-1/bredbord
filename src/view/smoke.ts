// The puff of smoke that goes up from a part as it burns out: a few soft round blobs that rise, spread and are gone in
// under two seconds, all of them in one draw. Without any it draws nothing and costs nothing.

import * as THREE from 'three';

/** How many blobs a puff has on High and on Low, and the most there are of all of them at once. */
const BLOBS = { high: 8, low: 4 } as const;
const MOST = 48;
/** How long a blob is there, how much later than the first the last one starts, ms. */
const LIVES = 1300;
const SPREAD = 500;
/** How fast it rises and drifts, mm a second, and how big it is at first and at last, mm. */
const RISES = 15;
const DRIFTS = 5;
const [SMALL, BIG] = [3, 12];
const THICK = 0.34;

interface Blob {
  at: THREE.Vector3;
  start: number;
  /** Which way it drifts, and how big it gets against the others. */
  way: THREE.Vector2;
  size: number;
}

/** A number from 0 to 1 that's another for each `n`, and always the same one for that. */
const some = (n: number): number => Math.abs((Math.sin(n * 127.1 + 11.7) * 43758.5453) % 1);

export class Smoke {
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly fades = new THREE.InstancedBufferAttribute(new Float32Array(MOST), 1);
  private blobs: Blob[] = [];
  private seed = 0;

  constructor() {
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute('aFade', this.fades);
    const material = new THREE.ShaderMaterial({
      uniforms: { uLight: { value: 1 } },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aFade;
        varying vec2 vUv;
        varying float vFade;
        void main() {
          vUv = uv;
          vFade = aFade;
          // It always faces the camera.
          vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          center.xy += position.xy * length(instanceMatrix[0].xyz);
          gl_Position = projectionMatrix * center;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uLight;
        varying vec2 vUv;
        varying float vFade;
        void main() {
          float d = min(1.0, length(vUv - 0.5) * 2.0);
          gl_FragColor = vec4(vec3(0.42, 0.41, 0.4) * uLight, vFade * (1.0 - d) * (1.0 - d * d));
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, MOST);
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.renderOrder = 8;
    // What faces the camera reaches out of its own bounds.
    this.mesh.frustumCulled = false;
  }

  /** A puff from a spot on the desk. With a lot going at once, the first of them make way. */
  puff(at: THREE.Vector3, low: boolean, now = performance.now()): void {
    const count = low ? BLOBS.low : BLOBS.high;
    for (let i = 0; i < count; i++) {
      const k = ++this.seed;
      const [turn, far] = [some(k) * 2 * Math.PI, 0.3 + 0.7 * some(k + 0.5)];
      this.blobs.push({
        at: at.clone(),
        start: now + (SPREAD * i) / count,
        way: new THREE.Vector2(Math.cos(turn), Math.sin(turn)).multiplyScalar(far),
        size: 0.75 + 0.5 * some(k + 0.25),
      });
    }
    this.blobs = this.blobs.slice(-MOST);
  }

  /** Brings it to `now`, lit by as much as `light`, 0 to 1. True while there's something of it to draw. */
  step(now: number, light: number): boolean {
    if (!this.blobs.length) return false;
    this.blobs = this.blobs.filter((b) => now - b.start < LIVES);
    const { mesh } = this;
    const matrix = new THREE.Matrix4();
    this.blobs.forEach(({ at, start, way, size }, i) => {
      const age = Math.max(0, now - start);
      const [seconds, share] = [age / 1000, age / LIVES];
      const wide = size * (SMALL + (BIG - SMALL) * Math.sqrt(share));
      matrix.makeScale(wide, wide, wide).setPosition(
        at.x + DRIFTS * way.x * seconds,
        // Slower as it goes, as warm air does.
        at.y + 1 + RISES * seconds * (1 - 0.35 * share),
        at.z + DRIFTS * way.y * seconds,
      );
      mesh.setMatrixAt(i, matrix);
      this.fades.setX(i, now < start ? 0 : THICK * Math.min(1, age / 120) * (1 - share) ** 1.5);
    });
    mesh.count = this.blobs.length;
    mesh.visible = mesh.count > 0;
    mesh.instanceMatrix.needsUpdate = this.fades.needsUpdate = true;
    mesh.material.uniforms.uLight.value = 0.15 + 0.85 * light;
    // Once more after the last of it has gone, to draw the desk without it.
    return true;
  }
}
