// Holes with depth. A board's holes are printed on its top, which is all there is to see from across the
// desk. Up close, each pixel over a hole works out where its line of sight ends up instead: on the
// chamfer round the opening, on a side wall, or on the metal clip further down. No extra triangles, and
// nothing at all is done for a hole only a few pixels wide.

import * as THREE from 'three';
import type { BoardSpec } from '../engine/breadboard';

/** Texels per mm in the map that says which hole a spot is nearest. */
const DENSITY = 2;
/** Further than this from a hole's middle there's only plain board, mm. */
const NEAR = 1.2;

/** Shared by every board: 1 to give holes depth, 0 to leave them printed (Low). */
const depth = { value: 1 };
export function setHoleDepth(on: boolean): void {
  depth.value = on ? 1 : 0;
}
/** How flat the camera is (see FlatCamera): lines of sight run straight down in the top view. */
export const holeFlat = { value: 0 };

/** For each spot of the top, the middle of the hole it's in or beside, in the print's own mm (x right, y up). */
function holeMap(spec: BoardSpec): THREE.DataTexture {
  const w = Math.ceil(spec.length * DENSITY);
  const h = Math.ceil(spec.width * DENSITY);
  const data = new Float32Array(w * h * 2).fill(1e4);
  for (const hole of spec.holes) {
    const cx = hole.x;
    const cy = -hole.z;
    const reach = Math.ceil(NEAR * DENSITY) + 1;
    const mx = Math.floor((cx + spec.length / 2) * DENSITY);
    const my = Math.floor((cy + spec.width / 2) * DENSITY);
    for (let y = my - reach; y <= my + reach; y++) {
      for (let x = mx - reach; x <= mx + reach; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const px = (x + 0.5) / DENSITY - spec.length / 2;
        const py = (y + 0.5) / DENSITY - spec.width / 2;
        if (Math.max(Math.abs(px - cx), Math.abs(py - cy)) > NEAR + 0.5 / DENSITY) continue;
        data[(y * w + x) * 2] = cx;
        data[(y * w + x) * 2 + 1] = cy;
      }
    }
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGFormat, THREE.FloatType);
  map.needsUpdate = true;
  return map;
}

const FRAGMENT = /* glsl */ `
uniform highp sampler2D uHoleMap;
uniform vec2 uHoleBoard;
uniform float uHoleDepth;
uniform float uHoleFlat;
varying vec2 vHole;
varying vec3 vHoleEye;
const float HOLE_TOP = 0.7;  // half the opening at the surface, over the chamfer
const float HOLE_IN = 0.5;    // and below it
const float HOLE_LIP = 0.24;  // how deep the chamfer goes
float holeBox(vec2 d, float half_, float r) {
  vec2 q = abs(d) - half_ + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
`;

// Leaves in: holeShown (0..1), holeColor, holeLight (what reaches it of the lamp), holeSky (of the sky).
const LOOK = /* glsl */ `
float holeShown = 0.0;
float holeLight = 1.0;
float holeSky = 1.0;
if (uHoleDepth > 0.5) {
  float holePx = max(length(dFdx(vHole)), length(dFdy(vHole)));
  float near = 1.0 - smoothstep(0.13, 0.3, holePx);
  ivec2 holeSize = textureSize(uHoleMap, 0);
  ivec2 holeAt = clamp(ivec2((vHole + uHoleBoard * 0.5) * ${DENSITY.toFixed(1)}), ivec2(0), holeSize - 1);
  vec2 d = vHole - texelFetch(uHoleMap, holeAt, 0).xy;
  if (near > 0.0 && max(abs(d.x), abs(d.y)) < 1.1) {
    float aa = max(holePx * 0.7, 0.004);
    float outer = holeBox(d, HOLE_TOP, 0.2);
    // The print has a soft ring and a dark square here: plain plastic goes over them first.
    vec3 plastic = vec3(0.807, 0.791, 0.752) * diffuse;
    vec3 c = plastic;
    float light = 1.0;
    float sky = 1.0;
    vec3 eye = mix(normalize(vHoleEye), vec3(0.0, 0.0, 1.0), uHoleFlat);
    vec2 slide = -eye.xy / max(eye.z, 0.12);
    // The chamfer: seen where the line of sight is still outside the opening at its foot.
    vec2 lip = d + slide * HOLE_LIP;
    float inner = holeBox(lip, HOLE_IN, 0.12);
    vec2 to = abs(d.x) > abs(d.y) ? vec2(sign(d.x), 0.0) : vec2(0.0, sign(d.y));
    vec3 lipNormal = normalize(vec3(-to * 0.75, 1.0));
    float lipLight = max(0.0, dot(lipNormal, HOLE_SUN)) / HOLE_SUN.z;
    float isLip = 1.0 - smoothstep(-aa, aa, outer);
    light = mix(light, lipLight, isLip);
    sky = mix(sky, 0.8, isLip);
    float isIn = isLip * (1.0 - smoothstep(-aa, aa, inner));
    if (isIn > 0.0) {
      // Down inside: which wall the line of sight meets, and how far down.
      vec2 s = vec2(slide.x < 0.0 ? -1.0 : 1.0, slide.y < 0.0 ? -1.0 : 1.0);
      vec2 along = (s * HOLE_IN - clamp(lip, -HOLE_IN, HOLE_IN)) / (slide + s * 1e-4);
      float down = min(along.x, along.y);
      // Ivory for the thickness of the top, then a sprung metal clip, then the dark.
      float ivory = exp(-down * 2.1) * 0.4;
      float clip = smoothstep(1.0, 1.25, down) * exp(-(down - 1.0) * 0.9) * 0.085;
      float metal = smoothstep(1.0, 1.25, down);
      vec3 wall = mix(plastic * ivory, vec3(0.62, 0.64, 0.68) * clip, metal);
      wall *= along.x < along.y ? 1.0 : 0.78;
      c = mix(c, wall + vec3(0.004), isIn);
      light = mix(light, 0.3, isIn);
      sky = mix(sky, 0.85, isIn);
    }
    float ring = 1.0 - smoothstep(0.82, 0.9, max(abs(d.x), abs(d.y)));
    holeShown = near * ring;
    diffuseColor.rgb = mix(diffuseColor.rgb, c, holeShown);
    holeLight = mix(1.0, light, holeShown);
    holeSky = mix(1.0, sky, holeShown);
  }
}
`;

/** Gives the holes of a board's top depth. `sun` is the way to the lamp. */
export function withHoles(material: THREE.MeshStandardMaterial, spec: BoardSpec, sun: THREE.Vector3): void {
  const uniforms = {
    uHoleMap: { value: holeMap(spec) },
    uHoleBoard: { value: new THREE.Vector2(spec.length, spec.width) },
    uHoleDepth: depth,
    uHoleFlat: holeFlat,
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vHole;
        varying vec3 vHoleEye;`,
      )
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
        // The cap's own coordinates are the board's millimetres, before they're scaled to fit the print.
        vHole = uv;
        {
          mat4 holeModel = modelMatrix;
          #ifdef USE_INSTANCING
            holeModel = modelMatrix * instanceMatrix;
          #endif
          // Left at its full length: that comes out right all over a long thin triangle, and one made a unit
          // long here wouldn't.
          vec3 eye = (cameraPosition - (holeModel * vec4(transformed, 1.0)).xyz) * mat3(holeModel);
          vHoleEye = vec3(eye.x, -eye.z, eye.y);
        }`,
      );
    const l = sun;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n#define HOLE_SUN vec3(${l.x.toFixed(4)}, ${(-l.z).toFixed(4)}, ${l.y.toFixed(4)})\n${FRAGMENT}`,
      )
      .replace('#include <map_fragment>', `#include <map_fragment>\n${LOOK}`)
      .replace(
        '#include <aomap_fragment>',
        `reflectedLight.directDiffuse *= holeLight;
        reflectedLight.indirectDiffuse *= holeSky;
        reflectedLight.directSpecular *= 1.0 - holeShown * step(holeLight, 0.35);
        reflectedLight.indirectSpecular *= mix(1.0, holeSky * 0.4, holeShown);
        #include <aomap_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'board-holes';
}
