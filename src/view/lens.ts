// Seeing a hole that something stands in front of: round the spot, what's nearer than it fades, and the board shows
// through. The boards are drawn again by themselves, just that bit of the view, and laid over the picture wherever
// something nearer than the spot was drawn. Nothing of it is drawn, or costs anything, the rest of the time.

import * as THREE from 'three';
import type { FlatCamera } from './flat-camera';

/** What the lens draws is on this layer besides its own: the boards, the marks on them and the lamps. */
export const BOARD_LAYER = 1;

/** How far round the spot it reaches, and how much nearer than it a thing has to be to be in the way, mm. */
const RADIUS = 10;
const NEARER = 1.2;
/** How much of what's in the way is left, and how long it takes to go, ms. */
const LEFT = 0.16;
const FADE_MS = 130;

export class Lens {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  private readonly uniforms = {
    uBoards: { value: this.target.texture },
    /** The picture's corner on the screen and its size, pixels. */
    uFrom: { value: new THREE.Vector2() },
    uSize: { value: 1 },
    uShow: { value: 0 },
  };
  /** A disc through the spot, facing the camera: seen only where the picture has something nearer than it. */
  readonly disc: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  private readonly at = new THREE.Vector3();
  private to = 0;
  private then = 0;

  constructor() {
    this.disc = new THREE.Mesh(
      new THREE.CircleGeometry(RADIUS, 40),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        depthFunc: THREE.GreaterDepth,
        vertexShader: /* glsl */ `
          varying vec2 vAcross;
          void main() {
            vAcross = position.xy / ${RADIUS.toFixed(1)};
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uBoards;
          uniform vec2 uFrom;
          uniform float uSize;
          uniform float uShow;
          varying vec2 vAcross;
          void main() {
            float edge = 1.0 - smoothstep(0.72, 1.0, length(vAcross));
            gl_FragColor = vec4(texture2D(uBoards, (gl_FragCoord.xy - uFrom) / uSize).rgb, edge * uShow * ${(1 - LEFT).toFixed(2)});
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.disc.renderOrder = 50;
    this.disc.visible = false;
    this.disc.frustumCulled = false;
  }

  /** Looks at a spot on a board that something is in front of, or at none. */
  look(at: THREE.Vector3 | null): void {
    if (at) this.at.copy(at);
    this.to = at ? 1 : 0;
  }

  /** Gone at once, as for a picture of the circuit. */
  hide(): void {
    this.to = this.uniforms.uShow.value = 0;
    this.disc.visible = false;
  }

  /** Goes on fading in or out. True while there's something of it to draw. */
  step(now: number): boolean {
    const show = this.uniforms.uShow;
    const dt = Math.min(50, now - this.then);
    this.then = now;
    const moving = show.value !== this.to;
    if (moving) show.value += THREE.MathUtils.clamp(this.to - show.value, -dt / FADE_MS, dt / FADE_MS);
    this.disc.visible = show.value > 0;
    return moving;
  }

  /** Draws the boards round the spot, just before the picture they're laid over. */
  prepare(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: FlatCamera): void {
    if (!this.disc.visible) return;
    const toCamera = camera.getWorldDirection(new THREE.Vector3()).negate();
    this.disc.position.copy(this.at).addScaledVector(toCamera, NEARER);
    this.disc.quaternion.copy(camera.quaternion);
    this.disc.updateMatrixWorld();
    const { width, height } = renderer.domElement;
    const distance = camera.position.distanceTo(this.at);
    const perMm = height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / distance;
    const size = Math.min(1024, Math.ceil(2 * RADIUS * perMm * 1.1));
    const spot = this.at.clone().project(camera);
    const from = this.uniforms.uFrom.value.set(
      Math.round(((spot.x + 1) / 2) * width - size / 2),
      Math.round(((spot.y + 1) / 2) * height - size / 2),
    );
    this.uniforms.uSize.value = size;
    if (this.target.width !== size) this.target.setSize(size, size);

    const eye = camera.clone();
    eye.setViewOffset(width, height, from.x, height - from.y - size, size, size);
    eye.layers.set(BOARD_LAYER);
    const { shadowMap } = renderer;
    // The shadows are the whole circuit's: not to be drawn afresh from the boards alone.
    const due = shadowMap.needsUpdate;
    shadowMap.needsUpdate = false;
    this.disc.visible = false;
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, eye);
    renderer.setRenderTarget(was);
    this.disc.visible = true;
    shadowMap.needsUpdate = due;
  }
}
