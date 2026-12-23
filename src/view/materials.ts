// Shared materials, colours and the light/dark palette used inside the 3D view.

import * as THREE from 'three';
import type { WireColor } from '../engine/circuit';
import type { LedColor } from '../engine/parts';
import { WIRE_RADIUS } from './routing';

export type Theme = 'light' | 'dark';
/** `accent` tints what's selected or being placed (a warm grey, like the chrome); `mark` is the ink for its edges and hole markers. */
type Role = 'accent' | 'mark' | 'danger';

const PALETTES: Record<Theme, Record<Role, number>> = {
  light: { accent: 0x57524a, mark: 0x1f1d1a, danger: 0xd2402f },
  dark: { accent: 0xc8f169, mark: 0x16201b, danger: 0xf0846f },
};

/** Current highlight colours. Short-lived materials read these when they are made. */
export const palette: Record<Role, number> = { ...PALETTES.light };

const themedMaterials: { material: { color: THREE.Color }; role: Role }[] = [];

/** Registers a long-lived material whose colour follows the theme. */
export function themed<M extends { color: THREE.Color }>(material: M, role: Role): M {
  material.color.setHex(palette[role]);
  themedMaterials.push({ material, role });
  return material;
}

export function applyPalette(theme: Theme): void {
  Object.assign(palette, PALETTES[theme]);
  for (const t of themedMaterials) t.material.color.setHex(palette[t.role]);
}

export const WIRE_HEX: Readonly<Record<WireColor, number>> = {
  red: 0xd3343f,
  black: 0x2a2c30,
  blue: 0x2a62cf,
  yellow: 0xe9bd34,
  green: 0x2c9a52,
  // Whiter than the ivory board, so it shows against it.
  white: 0xf4f3ef,
  orange: 0xe8772d,
  purple: 0x7a52d1,
};

export const LED_HEX: Readonly<Record<LedColor, number>> = {
  red: 0xff2d2d,
  green: 0x2bd65a,
  yellow: 0xffcf2e,
  blue: 0x2f7dff,
  white: 0xeef4ff,
};

/** Where the key light shines from: it never moves. */
export const LIGHT_DIRECTION = new THREE.Vector3(-150, 330, 210).normalize();

// ---- wires drawn as ribbons ----
// A wire is a flat strip along its centre line that the vertex shader turns to face the camera,
// as wide as the wire, and the fragment shader gives a round wire's normal across it: it shades
// like a round wire at any zoom for a fraction of a tube's triangles. In the shadow pass the strip
// turns to face the light instead, so it casts a wire-wide shadow.

/** Radius of the wire a ribbon draws, mm: the drawn wire's, shared by every ribbon so all change at once. */
const ribbonRadius = { value: WIRE_RADIUS };

/** Draws ribbons as wires of this radius (Classic wires are thicker). */
export function setRibbonRadius(r: number): void {
  ribbonRadius.value = r;
}

// ---- shade between wires ----
// Little light gets down between wires lying side by side, or under one lying on the board. The lower
// a wire's side faces, the darker it is, so the wires of a bundle stand out one from the next.

/** How much of that shade is drawn: 1, or 0 for Classic wires, which are as they always were. */
const wireShade = { value: 1 };

export function setWireShade(on: boolean): void {
  wireShade.value = on ? 1 : 0;
}

function shaded(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uWireShade = wireShade;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uWireShade;')
    .replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      {
        float wireUp = dot(normal, viewMatrix[1].xyz);
        float open = mix(1.0, mix(0.3, 1.0, smoothstep(-0.35, 0.8, wireUp)), uWireShade);
        reflectedLight.indirectDiffuse *= open;
        reflectedLight.indirectSpecular *= open;
        reflectedLight.directDiffuse *= mix(1.0, open, 0.6);
      }`,
    );
}

const RIBBON_HEAD = /* glsl */ `
attribute vec3 aTangent;
attribute float aSide;
uniform float uWireRadius;
uniform vec3 uWireToLight;
varying float vAcross;
varying vec3 vSideView;
// Towards the eye from a point: an orthographic camera (the light's, drawing shadows) looks one way everywhere.
vec3 wireToEye(vec3 p) {
  return isOrthographic ? normalize(vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])) : normalize(cameraPosition - p);
}
// Across the wire, square to it and to the eye: the way its edges go.
vec3 wireAcross(vec3 eye) {
  vec3 t = normalize(aTangent);
  vec3 s = cross(t, eye);
  if (dot(s, s) < 1e-8) s = cross(t, abs(t.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0));
  return normalize(s);
}
`;

/** The wire meshes are never moved, so a point's model space is world space. */
function ribbonUniforms(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uWireRadius = ribbonRadius;
  shader.uniforms.uWireToLight = { value: LIGHT_DIRECTION };
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n' + RIBBON_HEAD);
}

function asRibbon(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  material.side = THREE.DoubleSide;
  material.onBeforeCompile = (shader) => {
    ribbonUniforms(shader);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <beginnormal_vertex>',
        `vec3 wireEye = wireToEye((modelMatrix * vec4(position, 1.0)).xyz);
        vec3 wireSide = wireAcross(wireEye);
        vec3 objectNormal = wireEye;`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = position + wireSide * (aSide * uWireRadius);
        vAcross = aSide;
        vSideView = normalize((viewMatrix * vec4(wireSide, 0.0)).xyz);`,
      )
      // Each point looks up its shadow from just outside the wire on the light's side, so the
      // strip isn't shadowed by the wire it stands for.
      .replace(
        '#include <shadowmap_vertex>',
        '#ifdef USE_SHADOWMAP\nworldPosition.xyz += uWireToLight * (uWireRadius * 1.1);\n#endif\n#include <shadowmap_vertex>',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAcross;\nvarying vec3 vSideView;')
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        {
          float u = clamp(vAcross, -1.0, 1.0);
          normal = normalize(normalize(vSideView) * u + normalize(vViewPosition) * sqrt(max(0.0, 1.0 - u * u)));
          nonPerturbedNormal = normal;
        }`,
      );
    shaded(shader);
  };
  material.customProgramCacheKey = () => 'wire-ribbon';
  return material;
}

/** What a ribbon puts in the shadow map: the strip, turned to face the light. */
export const ribbonDepthMaterial = new THREE.MeshDepthMaterial();
ribbonDepthMaterial.onBeforeCompile = (shader) => {
  ribbonUniforms(shader);
  shader.vertexShader = shader.vertexShader.replace(
    '#include <begin_vertex>',
    `vec3 transformed = position + wireAcross(wireToEye((modelMatrix * vec4(position, 1.0)).xyz)) * (aSide * uWireRadius);`,
  );
};
ribbonDepthMaterial.customProgramCacheKey = () => 'wire-ribbon-depth';

const ribbons = new Map<WireColor | 'levels', THREE.MeshStandardMaterial>();
const tubes = new Map<WireColor | 'levels', THREE.MeshStandardMaterial>();

/**
 * A wire's insulation, as a ribbon (see ribbon in geometry.ts) or a round tube. 'levels' is
 * coloured by its vertices instead: every wire at once, each in the colour of the level it carries.
 */
export function wireMaterial(color: WireColor | 'levels', ribbon: boolean): THREE.MeshStandardMaterial {
  const cache = ribbon ? ribbons : tubes;
  let m = cache.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial(
      color === 'levels'
        ? { vertexColors: true, roughness: 0.42, metalness: 0 }
        : { color: WIRE_HEX[color], roughness: 0.42, metalness: 0 },
    );
    if (ribbon) asRibbon(m);
    else {
      m.onBeforeCompile = shaded;
      m.customProgramCacheKey = () => 'wire-tube';
    }
    cache.set(color, m);
  }
  return m;
}

/**
 * Clear coloured plastic, without the cost of really bending light: thin where you look straight through
 * it, thick and deep in colour round its edges, with some of the room's light caught inside.
 */
export function clearPlastic(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{
        float lensEdge = 1.0 - abs(dot(normal, normalize(vViewPosition)));
        diffuseColor.a = mix(diffuseColor.a, 1.0, smoothstep(0.25, 1.0, lensEdge));
        float lensUp = 0.5 + 0.5 * dot(normal, viewMatrix[1].xyz);
        outgoingLight += diffuse * mix(0.55, 0.1, lensUp) * (1.0 - 0.6 * lensEdge);
      }
      #include <opaque_fragment>`,
    );
  };
  m.customProgramCacheKey = () => 'clear-plastic';
  return m;
}

export const tinMaterial = new THREE.MeshStandardMaterial({ color: 0xcfd2d7, metalness: 1, roughness: 0.27 });
export const epoxyMaterial = new THREE.MeshStandardMaterial({ color: 0x2b2c2f, roughness: 0.44 });

// Pulled a little toward the camera, so a ghost over a part already there is drawn on top of it
// rather than flickering through it.
const ghostLook = {
  transparent: true,
  opacity: 0.45,
  depthWrite: false,
  roughness: 0.6,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -4,
};
const ghostOk = themed(new THREE.MeshStandardMaterial(ghostLook), 'accent');
const ghostBad = themed(new THREE.MeshStandardMaterial(ghostLook), 'danger');

/** Turns an object into a translucent placement preview: accent if it fits, red if it doesn't. */
export function ghostify(obj: THREE.Object3D, valid: boolean): void {
  obj.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (m.userData.owned) m.dispose();
    o.material = valid ? ghostOk : ghostBad;
    o.castShadow = false;
    o.receiveShadow = false;
    o.renderOrder = 2;
  });
}
