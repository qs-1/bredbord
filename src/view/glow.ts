// Light from things that are on. A lit LED keeps its glossy lens but glows from inside, white-hot
// where the chip is, with a soft halo and its colour thrown on what's around it.
// Display segments light flat, the way a diffused segment does.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../engine/breadboard';
import { setSpillLights, spillsRead, type SpillLight } from './grounding';
import {
  ledDome,
  ledLensGeometry,
  litBarGeometry,
  litSegmentGeometry,
  POWER_LED,
  powerLedGeometry,
} from './components';

export interface GlowItem {
  /** A 5 mm or 3 mm LED, a little surface-mount LED (power module, Nano), one segment of a display, or a display's halo. */
  kind: 'led' | 'small' | 'segment' | 'bar' | 'halo';
  /** Segment a–g, dp (0–7), for segments. */
  segment?: number;
  /** LED size, mm. For a little surface-mount one, how much bigger it is than a Nano's. */
  size?: number;
  /** The part's placement; the lens and segment geometry are in the part's own frame. */
  matrix: THREE.Matrix4;
  color: number;
  /** 0..1 */
  level: number;
  /** World position of the middle of the light. */
  center: THREE.Vector3;
}

/** Brightness steps lit lenses are drawn in; each step is its own material. */
const STEPS = 6;
const WHITE = new THREE.Color(0xffffff);

/**
 * Soft round light, many at once in one draw: each instance's matrix gives its centre and size,
 * and its colour is already scaled by how bright it is. Billboarded ones always face the camera
 * (halos); flat ones lie on the board (the colour a light throws around it).
 */
function softLight(billboard: boolean, nearer = 0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: billboard ? { BILLBOARD: '', NEARER: nearer.toFixed(1) } : {},
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        vUv = uv;
        vColor = instanceColor;
        #ifdef BILLBOARD
          vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          center.xy += position.xy * length(instanceMatrix[0].xyz);
          center.xyz *= max(0.1, 1.0 - NEARER / length(center.xyz));
          gl_Position = projectionMatrix * center;
        #else
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        #endif
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        float d = min(1.0, length(vUv - 0.5) * 2.0);
        // Bright middle falling away smoothly to nothing at the edge.
        float a = (1.0 - d) * (1.0 - d) * (0.55 + 0.45 * exp(-12.0 * d * d));
        gl_FragColor = vec4(vColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    // Light adds to what's behind it; colours arrive already scaled by brightness.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    toneMapped: false,
  });
}

export const haloMaterial = softLight(true);
/** The halo of a light that lies flat in something: brought nearer by this, mm, so what it's in doesn't cut it in half. */
export const flatHaloMaterial = softLight(true, 7);
const spillMaterial = softLight(false);
const haloGeometry = new THREE.PlaneGeometry(1, 1);

export interface LitLens {
  readonly material: THREE.MeshStandardMaterial;
  /** Sets its colour, and how bright it is, 0 to 1. */
  shine(color: THREE.Color, level: number): void;
}

/**
 * A glossy lens lit from inside. The light comes from `at`, a point in the lens's own frame: white-hot where you look
 * straight through that point, its own full colour further out, and deeper towards the edges, which is what tells a
 * lit lens from a bright sticker.
 */
export function litLens(at: THREE.Vector3, radius: number): LitLens {
  const m = new THREE.MeshStandardMaterial({
    roughness: 0.1,
    transparent: true,
    opacity: 0.96,
    toneMapped: false,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const own = { uLampAt: { value: at }, uLampR: { value: radius }, uLampLevel: { value: 1 } };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uLampAt;\nvarying vec3 vLamp;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
          vec4 lampAt = vec4(uLampAt, 1.0);
          #ifdef USE_INSTANCING
            lampAt = instanceMatrix * lampAt;
          #endif
          vLamp = (modelViewMatrix * lampAt).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uLampR;\nuniform float uLampLevel;\nvarying vec3 vLamp;',
      )
      .replace(
        '#include <opaque_fragment>',
        `{
            // How near the line of sight passes to the light.
            vec3 look = normalize(vViewPosition);
            vec3 off = -vViewPosition - vLamp;
            off -= look * dot(off, look);
            float d2 = dot(off, off) / (uLampR * uLampR);
            float hot = exp(-1.7 * d2) * uLampLevel;
            float body = 1.0 + 0.75 * exp(-0.4 * d2);
            float edge = 1.0 - abs(dot(normal, look));
            vec3 glow = emissive * body * (1.0 - 0.3 * edge * edge) * (0.5 + 0.62 * uLampLevel);
            glow = mix(glow, mix(emissive, vec3(1.0), 0.86), 0.92 * hot);
            outgoingLight = glow + 0.5 * (reflectedLight.directSpecular + reflectedLight.indirectSpecular);
          }
          #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => 'lit-lens';
  return {
    material: m,
    shine(color, level) {
      m.color.copy(color).multiplyScalar(0.25);
      m.emissive.copy(color);
      own.uLampLevel.value = level;
    },
  };
}

const lensMaterials = new Map<string, THREE.MeshStandardMaterial>();
/** A lens lit in a colour at a given brightness step, shared by all that are. */
function litIn(color: number, step: number, at: THREE.Vector3, radius: number): THREE.MeshStandardMaterial {
  const key = `${color}-${step}-${radius}`;
  let m = lensMaterials.get(key);
  if (!m) {
    const lens = litLens(at, radius);
    lens.shine(new THREE.Color(color), step / STEPS);
    lensMaterials.set(key, (m = lens.material));
  }
  return m;
}

const spillGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const dummy = new THREE.Object3D();

export class Glow {
  readonly group = new THREE.Group();
  private parts: THREE.Object3D[] = [];
  private readonly flat = new THREE.MeshBasicMaterial({
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  /** `throws`: whether what it lights falls on the things round it (there's one lot of that light, the desk's). */
  constructor(private readonly throws = true) {}

  update(items: readonly GlowItem[]): void {
    for (const o of this.parts) {
      this.group.remove(o);
      if (o instanceof THREE.InstancedMesh) o.dispose();
    }
    this.parts = [];
    const lit = items.filter((i) => i.level > 0.02);
    const color = new THREE.Color();
    const add = (o: THREE.Object3D, order: number): void => {
      o.renderOrder = order;
      this.group.add(o);
      this.parts.push(o);
    };
    const instanced = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      list: GlowItem[],
      tint?: (item: GlowItem) => THREE.Color,
    ): void => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach((item, i) => {
        mesh.setMatrixAt(i, item.matrix);
        if (tint) mesh.setColorAt(i, tint(item));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      add(mesh, 6);
    };

    // 5 mm and 3 mm lenses, grouped by colour and brightness step so each group shares a material.
    const leds = lit.filter((i) => i.kind === 'led');
    const groups = new Map<string, GlowItem[]>();
    for (const item of leds) {
      const key = `${item.size ?? 5}|${item.color}|${Math.max(1, Math.round(item.level * STEPS))}`;
      const list = groups.get(key);
      if (list) list.push(item);
      else groups.set(key, [item]);
    }
    for (const [key, list] of groups) {
      const [size, hex, step] = key.split('|').map(Number);
      instanced(ledLensGeometry(size), litIn(hex, step, ledDome(size), size === 3 ? 1.35 : 2.2), list);
    }
    const small = lit.filter((i) => i.kind === 'small');
    for (const hex of new Set(small.map((i) => i.color)))
      instanced(
        powerLedGeometry(),
        litIn(hex, STEPS, POWER_LED, 0.8),
        small.filter((i) => i.color === hex),
      );
    for (let s = 0; s < 8; s++) {
      instanced(
        litSegmentGeometry(s),
        this.flat,
        lit.filter((i) => i.kind === 'segment' && i.segment === s),
        (item) =>
          color
            .setHex(item.color)
            .multiplyScalar(0.55 + 0.6 * item.level)
            .lerp(WHITE, 0.2 * item.level),
      );
    }

    instanced(
      litBarGeometry(),
      this.flat,
      lit.filter((i) => i.kind === 'bar'),
      (item) =>
        color
          .setHex(item.color)
          .multiplyScalar(0.45 + 0.55 * item.level)
          .lerp(WHITE, 0.12 * item.level),
    );

    // A soft halo around each light, and its colour thrown onto the board around it.
    const halos: [THREE.Vector3, number, THREE.Color][] = [];
    const spills: [THREE.Vector3, number, THREE.Color][] = [];
    const thrown: SpillLight[] = [];
    for (const item of lit) {
      if (item.kind === 'segment' || item.kind === 'bar') continue;
      const scale = item.kind === 'led' ? (item.size ?? 5) / 5 : (item.size ?? 1);
      const size = (item.kind === 'small' ? 7 : item.kind === 'halo' ? 26 : 19) * scale * (0.75 + 0.25 * item.level);
      halos.push([
        item.center,
        size,
        new THREE.Color(item.color).multiplyScalar(
          (item.kind === 'halo' ? 0.2 : item.kind === 'small' ? 0.26 * scale : 0.38) * item.level,
        ),
      ]);
      thrown.push({
        // From just over the face it shines out of, or what it's in would keep it all to itself.
        at: item.center.clone().setY(item.center.y + (item.kind === 'halo' ? 4 : item.kind === 'small' ? 1 : 0)),
        clear: item.kind === 'led' ? 3 * scale : 1,
        color: new THREE.Color(item.color).multiplyScalar(
          (item.kind === 'small' ? 0.35 * scale : item.kind === 'halo' ? 0.9 : 1.5 * scale) * item.level,
        ),
        reach: item.kind === 'small' ? 26 : item.kind === 'halo' ? 90 : 76 * scale,
      });
      if (item.kind === 'small') continue;
      const reach = (item.kind === 'halo' ? 30 : 18) * scale;
      spills.push([
        new THREE.Vector3(item.center.x, H + 0.06, item.center.z),
        reach,
        new THREE.Color(item.color).multiplyScalar(0.34 * item.level),
      ]);
    }
    this.lights(haloGeometry, haloMaterial, halos, 7, add);
    // Where the materials read the light themselves it falls on wires, chips and the desk too; elsewhere
    // (the landing page) it's laid over the board.
    if (this.throws) setSpillLights(thrown);
    if (!spillsRead()) this.lights(spillGeometry, spillMaterial, spills, 5, add);
  }

  private lights(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    list: [THREE.Vector3, number, THREE.Color][],
    order: number,
    add: (o: THREE.Object3D, order: number) => void,
  ): void {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach(([at, size, color], i) => {
      dummy.position.copy(at);
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color);
    });
    // Billboards reach out of their own bounds, so never cull them.
    mesh.frustumCulled = false;
    add(mesh, order);
  }
}
