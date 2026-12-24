// What makes things sit on the desk rather than float over it: the soft light of the room that a part
// keeps off whatever is beside and under it, a shadow that's crisp at a part's foot and softens away
// from it, and the coloured light a lit LED throws on what's around it.
//
// None of it is worked out while drawing. A breadboard is flat and so is the desk, and nearly everything
// people look at stands on one or the other, so the light reaching those two levels is kept in one
// picture seen from above. It's painted by drawing the shadow map from many directions, a few a frame
// after the circuit changes: most from all over the sky, the rest from within the lamp's disc. Every
// material then looks its spot up, one lookup a pixel, whichever way the camera goes and whatever the
// circuit does.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../engine/breadboard';
import { LIGHT_DIRECTION, tinMaterial } from './materials';
import { ask, casters, wearing } from './warm';

/** Only the passes that draw the shadow map see lights on this layer (desk.ts has 30 and 31). */
const PROBE_LAYER = 29;
/** What stands in the way of an LED's light is put on this one while its height is drawn. */
const HEIGHT_LAYER = 28;
/** How much of the picture is kept for the desk past what's on it, on each side, mm of its middle. */
const MARGIN = 46;
/** How far past what's on the desk shade is kept, for each mm the tallest of it stands, whichever way it falls. */
const REACH = 1.2;
/** How far out of the margin the lamp's shadows are whole, and what's kept of the sky's light, as shares of it. */
const LAMP_WHOLE = 0.9;
const SKY_WHOLE = 0.3;
/** Just clear of a surface, so it isn't in its own shadow. */
const LIFT = 0.06;
/** Half the width of the lamp, as seen from the desk, in radians: how fast shadows soften. */
const LAMP_SPREAD = 0.05;

/** How far past everything on the desk its shade is kept, mm, with the tallest thing on it standing `tall` mm. */
export const shadeReach = (tall: number): number => Math.max(MARGIN, REACH * tall);

/**
 * How far past everything on the desk the lamp's shadows are drawn whole, mm, when shade is kept for `reach`: they're
 * eased to nothing from there to the edge.
 */
export const shadowReach = (reach: number): number => {
  const out = LAMP_WHOLE * MARGIN;
  return out * (1 + ((reach / MARGIN - 1) * out) / MARGIN);
};

export interface GroundingQuality {
  /** Directions the sky and the lamp are sampled from. */
  sky: number;
  sun: number;
  /** Pixels along each side of the picture, and of the shadow map each direction is drawn into. */
  size: number;
  probe: number;
  /** Directions drawn in each frame. */
  each: number;
  /** Pixels along each side of the picture of the LEDs' light, and looks along the way to each LED. */
  spill: number;
  steps: number;
}

export const GROUNDING: Record<'low' | 'high', GroundingQuality> = {
  low: { sky: 18, sun: 8, size: 1024, probe: 1024, each: 2, spill: 256, steps: 7 },
  high: { sky: 44, sun: 24, size: 2048, probe: 2048, each: 4, spill: 512, steps: 12 },
};

/** Shared by every material that looks the light up. */
export const groundUniforms = {
  /** r, g: how much of the sky reaches the boards' tops, and the desk. b, a: how much of the lamp does. */
  uGroundMap: { value: null as THREE.Texture | null },
  /** Where the picture starts (x, z) and one over its size, mm. */
  uGroundRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  /** What's on the desk, from (x, z) to (x, z), and how far past it shade is kept, mm. */
  uGroundBox: { value: new THREE.Vector4() },
  uGroundPast: { value: MARGIN },
  uGroundOn: { value: 0 },
  /** The picture before this one, while this one takes over from it, and how far it has, 0 to 1 (see `turnOver`). */
  uGroundWas: { value: null as THREE.Texture | null },
  uGroundWasRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  uGroundWasBox: { value: new THREE.Vector4() },
  uGroundWasPast: { value: MARGIN },
  uGroundFade: { value: 1 },
  /** How much of the lamp's shadows in each is drawn: less of one that's of things as they no longer are. */
  uGroundLamp: { value: 1 },
  uGroundWasLamp: { value: 1 },
  /** The LEDs' light, three pictures side by side: on the boards, on the tops of what's there, and on the desk. */
  uSpillMap: { value: null as THREE.Texture | null },
  /** How bright the LEDs' light looks: more with the room's lights down. */
  uSpill: { value: 1 },
  /** How dark the lamp's shadows are, 0 to 1: less seen flat (see View). */
  uShade: { value: 1 },
};

/** The GLSL every reader needs: the picture, and how to look a spot up in it. */
export const GROUND_GLSL = /* glsl */ `
uniform sampler2D uGroundMap;
uniform sampler2D uSpillMap;
uniform vec4 uGroundRect;
uniform vec4 uGroundBox;
uniform float uGroundPast;
uniform float uGroundOn;
uniform sampler2D uGroundWas;
uniform vec4 uGroundWasRect;
uniform vec4 uGroundWasBox;
uniform float uGroundWasPast;
uniform float uGroundFade;
uniform float uGroundLamp;
uniform float uGroundWasLamp;
uniform float uSpill;
uniform float uShade;
vec2 groundUv(vec3 p) { return (p.xz - uGroundRect.xy) * uGroundRect.zw; }
// 1 well inside the picture, 0 at its edge and past it, where nothing is in the way of the light.
float groundWithin(vec2 uv) {
  vec2 e = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
  return e.x * e.y * uGroundOn;
}
// How far out a spot past what's on the desk is in the picture: the other way round from FAR_GLSL.
vec2 groundFar(vec2 far, float past) {
  float more = past / ${MARGIN.toFixed(1)} - 1.0;
  return 2.0 * far / (1.0 + sqrt(1.0 + 4.0 * more * far / ${MARGIN.toFixed(1)}));
}
vec4 groundIn(sampler2D map, vec4 rect, vec4 box, float past, float shade, vec3 p) {
  vec2 before = groundFar(max(box.xy - p.xz, 0.0), past);
  vec2 after = groundFar(max(p.xz - box.zw, 0.0), past);
  vec2 at = clamp(p.xz, box.xy, box.zw) - before + after;
  // Eased to nothing before the picture ends on every side, the sky's shade long before: it has no edge of its own.
  vec2 far = (before + after) / ${MARGIN.toFixed(1)};
  vec2 sky = 1.0 - smoothstep(vec2(${SKY_WHOLE}), vec2(1.0), far);
  vec2 lamp = 1.0 - smoothstep(vec2(${LAMP_WHOLE}), vec2(1.0), far);
  vec4 there = texture2D(map, (at - rect.xy) * rect.zw);
  return mix(vec4(1.0), there, vec4(vec2(sky.x * sky.y), vec2(lamp.x * lamp.y) * shade) * uGroundOn);
}
vec4 groundAt(vec3 p) {
  vec4 here = groundIn(uGroundMap, uGroundRect, uGroundBox, uGroundPast, uShade * uGroundLamp, p);
  if (uGroundFade >= 1.0) return here;
  vec4 was = groundIn(uGroundWas, uGroundWasRect, uGroundWasBox, uGroundWasPast, uShade * uGroundWasLamp, p);
  return mix(was, here, uGroundFade);
}
// The LEDs' light on the boards (0), on the top of whatever is there (1) or on the desk (2).
vec3 spillAt(vec2 uv, float level) {
  return texture2D(uSpillMap, vec2((clamp(uv.x, 0.003, 0.997) + level) / 3.0, uv.y)).rgb * (uSpill * groundWithin(uv));
}
`;

/**
 * What a material is on. `board`: a board's top, which reads its shadows from the picture outright.
 * `part`: something standing on a board. `foot`: something standing on the desk, a board's sides included.
 */
export type GroundMode = 'board' | 'part' | 'foot';

const READ: Record<GroundMode, string> = {
  board: /* glsl */ `
    float groundOpen = ground.r;
    vec3 spill = spillAt(groundSpot, 0.0);`,
  // The nearer a side is to the board, the more of the sky the part itself and its neighbours hide.
  // What faces up sees the sky whatever is below it.
  // An LED's light on a side is what falls just outside it, so the far side of a part is dark.
  part: /* glsl */ `
    vec3 groundOut = (vec4(normal, 0.0) * viewMatrix).xyz;
    float groundUp = groundOut.y;
    float groundHigh = max(0.0, vGround.y - ${H.toFixed(2)});
    float groundOpen = 1.0 - (1.0 - ground.r) * 0.82 * exp(-groundHigh / 3.4) * (1.0 - smoothstep(0.45, 0.95, groundUp));
    vec3 spill = mix(
      spillAt(groundUv(vGround + groundOut * 1.3), 0.0) * mix(0.4, 1.0, smoothstep(-0.8, -0.1, groundUp)),
      spillAt(groundSpot, 1.0),
      smoothstep(0.35, 0.85, groundUp)
    ) * exp(-groundHigh / 13.0);`,
  foot: /* glsl */ `
    vec3 groundOut = (vec4(normal, 0.0) * viewMatrix).xyz;
    float groundUp = groundOut.y;
    float groundOpen = 1.0 - (1.0 - ground.g) * 0.8 * exp(-max(0.0, vGround.y) / 4.5) * (1.0 - smoothstep(0.45, 0.95, groundUp));
    vec3 spill = mix(spillAt(groundUv(vGround + groundOut * 1.3), 2.0), spillAt(groundSpot, 1.0), smoothstep(0.35, 0.85, groundUp)) * 0.35;`,
};

/** Every lit material in something standing on the desk: shade where it stands, and the LEDs' light on it. */
export function groundAll(root: THREE.Object3D, mode: GroundMode = 'foot'): void {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) for (const m of [o.material].flat() as THREE.Material[]) grounded(m, mode);
  });
}

/** Makes a lit material read the light that reaches the spot it's drawn at. Once per material. */
export function grounded<M extends THREE.Material>(material: M, mode: GroundMode = 'part'): M {
  if (!(material instanceof THREE.MeshStandardMaterial) || material.userData.grounded) return material;
  material.userData.grounded = mode;
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, groundUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGround;')
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
        {
          vec4 groundWorld = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            groundWorld = instanceMatrix * groundWorld;
          #endif
          vGround = (modelMatrix * groundWorld).xyz;
        }`,
      );
    let lights = '#include <lights_fragment_begin>';
    if (mode === 'board') {
      // The lamp's soft shadow is in the picture already: no need of the shadow map too.
      lights = THREE.ShaderChunk.lights_fragment_begin.replace(
        /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap)/,
        'directLight.color *= uGroundOn > 0.5 ? ground.b : ( directLight.visible && receiveShadow ) ? $1',
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vGround;\n${GROUND_GLSL}`)
      .replace(
        '#include <lights_fragment_begin>',
        `vec2 groundSpot = groundUv(vGround);\nvec4 ground = groundAt(vGround);\n${lights}`,
      )
      .replace(
        '#include <aomap_fragment>',
        `{
          ${READ[mode]}
          reflectedLight.indirectDiffuse *= groundOpen;
          reflectedLight.indirectSpecular *= mix(1.0, groundOpen, 0.75);
          // Metal is all reflection: it needs more of the room than plastic does to look like metal.
          reflectedLight.indirectSpecular *= 1.0 + 0.6 * metalnessFactor;
          reflectedLight.indirectDiffuse += spill * material.diffuseColor;
          // Shiny black plastic shows a light beside it too, though it has hardly any colour of its own.
          reflectedLight.indirectSpecular += spill * (0.05 * (1.0 - material.roughness));
        }
        #include <aomap_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `${key}|ground-${mode}`;
  material.needsUpdate = true;
  return material;
}

// ---- the LEDs' light ----

/** A light near the boards: where it is, how bright and what colour (scaled by how bright), and how far it reaches, mm. */
export interface SpillLight {
  at: THREE.Vector3;
  color: THREE.Color;
  reach: number;
  /** How far round it there's nothing but the light itself, mm: what it's in doesn't stand in its way. */
  clear?: number;
}

let spillLights: readonly SpillLight[] = [];
let spillVersion = 0;
/** What's lit, by what kind of thing it is: each kind is brought up to date on its own. */
const spillSources = new Map<string, readonly SpillLight[]>();

/** What's lit now among the LEDs or the screens. The picture of it all is painted just before the next frame. */
export function setSpillLights(lights: readonly SpillLight[], from: 'leds' | 'lcd' | 'tft' | 'modules' = 'leds'): void {
  if (!lights.length && !spillSources.get(from)?.length) return;
  spillSources.set(from, lights);
  spillLights = [...spillSources.values()].flat();
  spillVersion++;
}

/** The light of a screen lying at `matrix`: a row of soft lights along it, since it's far longer than it's wide. */
export function screenLights(
  matrix: THREE.Matrix4,
  center: THREE.Vector3,
  along: THREE.Vector3,
  color: THREE.Color,
  reach: number,
): SpillLight[] {
  return [-1, 0, 1].map((k) => {
    // From a little over the glass, as it shines out all over: its frame is no wall round one point.
    const at = center.clone().addScaledVector(along, k).applyMatrix4(matrix);
    at.y += 5;
    return { at, color, reach };
  });
}

/** Whether materials read the LEDs' light, so nothing else has to draw it on the board. */
export const spillsRead = (): boolean => groundUniforms.uGroundOn.value > 0.5;

// ---- painting it ----

const QUAD_VERTEX = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/**
 * Over what's on the desk the picture is as the desk is. Past it, it takes in more and more the further out it goes, so
 * a tall thing's long shadow is all there and the shadows on the boards are no coarser for it.
 */
const FAR_GLSL = /* glsl */ `
vec2 farOut(vec2 o) { return o * (1.0 + (uPast / ${MARGIN.toFixed(1)} - 1.0) * o / ${MARGIN.toFixed(1)}); }
`;

/** One direction's worth: whether light from there reaches each spot of the boards' level and of the desk. */
const GATHER_FRAGMENT = /* glsl */ `
uniform highp sampler2DShadow uProbe;
uniform mat4 uProbeMatrix;
uniform vec4 uRect; // x, z, width, depth
uniform vec2 uSize;
uniform vec2 uBlur; // on the boards, and on the desk
uniform float uGrows; // how much more on the desk, for each mm past what's on it
uniform vec4 uAdd;
uniform vec4 uBox; // what's on the desk: from (x, z) to (x, z)
uniform float uPast;
${FAR_GLSL}float reaches(float x, float y, float z, float blur) {
  vec3 at = (uProbeMatrix * vec4(x, y, z, 1.0)).xyz;
  if (at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0) return 1.0;
  float sum = 0.0;
  sum += texture(uProbe, vec3(at.xy + vec2(-0.75, -0.25) * blur, at.z));
  sum += texture(uProbe, vec3(at.xy + vec2(0.25, -0.75) * blur, at.z));
  sum += texture(uProbe, vec3(at.xy + vec2(0.75, 0.25) * blur, at.z));
  sum += texture(uProbe, vec3(at.xy + vec2(-0.25, 0.75) * blur, at.z));
  return sum * 0.25;
}
void main() {
  vec2 at = uRect.xy + gl_FragCoord.xy / uSize * uRect.zw;
  vec2 past = farOut(max(at - uBox.zw, 0.0)) - farOut(max(uBox.xy - at, 0.0));
  vec2 p = clamp(at, uBox.xy, uBox.zw) + past;
  float board = reaches(p.x, ${(H + LIFT).toFixed(2)}, p.y, uBlur.x);
  float desk = reaches(p.x, ${LIFT.toFixed(2)}, p.y, max(uBlur.y, uGrows * length(past)));
  gl_FragColor = vec4(board, desk, board, desk) * uAdd;
}
`;

/** How high things stand, seen from straight above. */
const HEIGHT_VERTEX = /* glsl */ `
uniform vec4 uRect;
varying float vHeight;
void main() {
  vec4 p = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
  #endif
  p = modelMatrix * p;
  vHeight = p.y;
  gl_Position = vec4((p.xz - uRect.xy) / uRect.zw * 2.0 - 1.0, 1.0 - clamp(p.y, 0.0, 200.0) / 100.0, 1.0);
}
`;
const HEIGHT_FRAGMENT = /* glsl */ `
varying float vHeight;
void main() { gl_FragColor = vec4(vHeight, 0.0, 0.0, 1.0); }
`;

const SPILL_VERTEX = /* glsl */ `
uniform vec4 uRect;
varying vec2 vAt;
varying vec3 vColor;
varying float vReach;
varying vec2 vSpot;
varying vec4 vLight; // x, z, height, and how far round it is clear
void main() {
  vAt = position.xy * 2.0;
  vColor = instanceColor;
  vReach = instanceMatrix[0].x;
  vec2 p = (instanceMatrix * vec4(position, 1.0)).xy;
  vSpot = p;
  // The quad is flat, so the third column is free to say more about its light.
  vLight = vec4(instanceMatrix[3].xy, instanceMatrix[2].xy);
  gl_Position = vec4((p - uRect.xy) / uRect.zw * 2.0 - 1.0, 0.0, 1.0);
}
`;
/** Light falling on a flat surface from a small lamp a little way above it, eased to nothing at its reach. */
const SPILL_FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying vec3 vColor;
varying float vReach;
varying vec2 vSpot;
varying vec4 vLight;
uniform sampler2D uHeights;
uniform vec4 uRect;
uniform float uLevel; // 0 the boards, 1 the top of whatever is there, 2 the desk
float heightAt(vec2 p) { return texture2D(uHeights, (p - uRect.xy) / uRect.zw).r; }
// How much of the light gets here past what stands between: a walk along the line to it, over the heights.
float reaches() {
  float here = heightAt(vSpot);
  float from = uLevel < 0.5 ? ${H.toFixed(2)} : uLevel < 1.5 ? here : 0.0;
  // Something lies right over this spot (a module's board over the desk).
  float open = 1.0 - smoothstep(0.6, 2.0, here - from);
  vec2 way = vLight.xy - vSpot;
  float far = max(length(way), 0.001);
  for (int i = 0; i < STEPS; i++) {
    float t = (float(i) + 0.6) / float(STEPS);
    if (far * (1.0 - t) < vLight.w) break;
    float over = heightAt(vSpot + way * t) - mix(from + 0.4, vLight.z, t);
    open *= 1.0 - smoothstep(0.0, 1.4, over);
  }
  return open;
}
void main() {
  float d = length(vAt);
  if (d >= 1.0) discard;
  float r = d * vReach * 0.5 / 6.5;
  float light = pow(1.0 + r * r, -1.5) * (1.0 - d * d) * (1.0 - d * d);
  gl_FragColor = vec4(vColor * light * reaches(), 1.0);
}
`;

function target(size: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

/** A picture of the shade, and what it's of. */
interface Picture {
  target: THREE.WebGLRenderTarget;
  /** The area it covers: x, z, width, depth. */
  rect: THREE.Vector4;
  /** What was on the desk: from (x, z) to (x, z), and how far past that it keeps shade. */
  box: THREE.Vector4;
  past: number;
  /** Which version of the circuit, and whether the instruments lay on their backs (see pose.ts). */
  version: number;
  lying: boolean;
}

const picture = (size: number): Picture => ({
  target: target(size),
  rect: new THREE.Vector4(0, 0, 1, 1),
  box: new THREE.Vector4(),
  past: MARGIN,
  version: -1,
  lying: false,
});

const ADDING = {
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneFactor,
  depthTest: false,
  depthWrite: false,
  transparent: true,
} as const;

/** Points spread evenly over a disc, the first ones already spread out. */
function disc(i: number, n: number): [number, number] {
  const r = Math.sqrt((i + 0.5) / n);
  const a = i * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(a), r * Math.sin(a)];
}

/**
 * Frames this far apart, ms, while the picture is being painted mean the graphics card has too much to do,
 * or room for more. What a direction costs can't be timed from here, since the card does it later.
 */
const LATE_MS = 24;
const EASY_MS = 18.5;
/** How long a new picture takes to take over from the one before, where that's asked for, ms. */
const FADE_MS = 220;

export class Grounding {
  /** Lights the shadow map is drawn from, one direction at a time; it lights nothing. */
  private readonly probe = new THREE.DirectionalLight(0xffffff, 0);
  private readonly probeCamera = new THREE.PerspectiveCamera();
  private readonly quadCamera = new THREE.Camera();
  private readonly nothing = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly gather = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERTEX,
    fragmentShader: GATHER_FRAGMENT,
    uniforms: {
      uProbe: { value: null },
      uProbeMatrix: { value: new THREE.Matrix4() },
      uRect: { value: new THREE.Vector4() },
      uSize: { value: new THREE.Vector2() },
      uBlur: { value: new THREE.Vector2() },
      uGrows: { value: 0 },
      uAdd: { value: new THREE.Vector4() },
      uBox: { value: new THREE.Vector4() },
      uPast: { value: MARGIN },
    },
    ...ADDING,
  });
  private readonly gatherScene = new THREE.Scene();
  private readonly spillMaterial = new THREE.ShaderMaterial({
    vertexShader: SPILL_VERTEX,
    fragmentShader: SPILL_FRAGMENT,
    uniforms: { uRect: { value: new THREE.Vector4() }, uHeights: { value: null }, uLevel: { value: 0 } },
    defines: { STEPS: 10 },
    ...ADDING,
  });
  private readonly heightMaterial = new THREE.ShaderMaterial({
    vertexShader: HEIGHT_VERTEX,
    fragmentShader: HEIGHT_FRAGMENT,
    uniforms: { uRect: { value: new THREE.Vector4() } },
    side: THREE.DoubleSide,
  });
  /** Sees everything, wherever it is: the shader places things itself. */
  private readonly heightCamera = new THREE.OrthographicCamera(-1e4, 1e4, 1e4, -1e4, -1e4, 1e4);
  private readonly heights = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RedFormat,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  private readonly spillScene = new THREE.Scene();
  private readonly spillQuad = new THREE.PlaneGeometry(1, 1);
  private spillMesh: THREE.InstancedMesh | null = null;
  private spillDrawn = -1;
  private spillTarget: THREE.WebGLRenderTarget;
  /** The finished picture, the one being painted, and the one from before the instruments last tipped over. */
  private shown: Picture;
  private next: Picture;
  private kept: Picture;
  private quality: GroundingQuality;
  /**
   * `blur` softens a direction's shadows by that many of the shadow map's own dots. On the desk they're
   * softened by `apart` mm too: as far as the next direction puts the shadow of a board's edge (further, the
   * lower the light comes in), which is long and straight enough for the shadows to show one by one. The lamp's are
   * softer by `grows` mm for each mm they fall past everything: a tall thing's are further apart than a board's there.
   */
  private readonly directions: {
    dir: THREE.Vector3;
    add: THREE.Vector4;
    blur: number;
    apart: number;
    grows: number;
  }[] = [];
  private bounds = new THREE.Box3();
  /** Goes up with every change to the circuit. */
  private version = 0;
  private lying = false;
  private readonly sphere = new THREE.Sphere();
  /** The next direction to draw; past the last when the picture is finished. */
  private at = 0;
  /** Directions drawn a frame just now, found out by how the frames go, and when the last ones were. */
  private share = 1;
  private lastStep = 0;
  /** The circuit changed after the picture being painted was started. */
  private stale = false;
  private ready = false;
  /** The next picture is to take over bit by bit, and since when this one has been. */
  private fades = false;
  private fading: number | null = null;
  /** What changes in step with the instruments tipping over: a uniform, from what it was `since` that far through. */
  private tied: { what: { value: number }; from: number; to: number; since: number }[] = [];
  private tipping = false;
  /** How high everything stands is to be drawn again. */
  private heightsStale = false;

  /** False where the graphics card can't add up light in a picture: the desk's plain shadows stay. */
  readonly works: boolean;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    quality: GroundingQuality,
  ) {
    const ext = renderer.extensions;
    this.works = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    this.quality = quality;
    this.shown = picture(quality.size);
    this.next = picture(quality.size);
    this.kept = picture(quality.size);
    this.spillTarget = target(quality.spill);
    this.heightCamera.layers.set(HEIGHT_LAYER);
    this.probe.castShadow = true;
    this.probe.layers.set(PROBE_LAYER);
    // It lights nothing there, but three.js would make its shadow maps' shaders once more for a pass with no light at all.
    this.probe.layers.enable(HEIGHT_LAYER);
    this.probeCamera.layers.set(PROBE_LAYER);
    this.probe.shadow.camera.layers.enable(PROBE_LAYER);
    scene.add(this.probe, this.probe.target);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.gather);
    quad.frustumCulled = false;
    this.gatherScene.add(quad);
    this.setQuality(quality);
  }

  setQuality(q: GroundingQuality): void {
    this.quality = q;
    for (const p of [this.shown, this.next, this.kept]) p.target.setSize(q.size, q.size);
    this.shown.version = this.kept.version = -1;
    this.spillTarget.setSize(q.spill * 3, q.spill);
    this.heights.setSize(q.size / 2, q.size / 2);
    this.spillMaterial.defines.STEPS = q.steps;
    this.spillMaterial.needsUpdate = true;
    this.probe.shadow.mapSize.set(q.probe, q.probe);
    this.directions.length = 0;
    for (let i = 0; i < q.sky; i++) {
      // Even over a disc and lifted onto the dome over it: as much from each direction as a flat surface gets.
      const [x, z] = disc(i, q.sky);
      const y = Math.sqrt(Math.max(0.02, 1 - x * x - z * z));
      this.directions.push({
        dir: new THREE.Vector3(x, y, z).normalize(),
        add: new THREE.Vector4(1 / q.sky, 1 / q.sky, 0, 0),
        blur: 2.2,
        apart: Math.min(7, (H * Math.sqrt(Math.PI / q.sky)) / y ** 3),
        grows: 0,
      });
    }
    const side = new THREE.Vector3(0, 1, 0).cross(LIGHT_DIRECTION).normalize();
    const over = LIGHT_DIRECTION.clone().cross(side).normalize();
    for (let i = 0; i < q.sun; i++) {
      const [x, y] = disc(i, q.sun);
      this.directions.push({
        dir: LIGHT_DIRECTION.clone()
          .addScaledVector(side, x * LAMP_SPREAD)
          .addScaledVector(over, y * LAMP_SPREAD)
          .normalize(),
        add: new THREE.Vector4(0, 0, 1 / q.sun, 1 / q.sun),
        blur: 1.1,
        apart: (H * LAMP_SPREAD * Math.sqrt(Math.PI / q.sun)) / LIGHT_DIRECTION.y ** 2,
        grows:
          (LAMP_SPREAD * Math.sqrt(Math.PI / q.sun)) /
          (LIGHT_DIRECTION.y * Math.hypot(LIGHT_DIRECTION.x, LIGHT_DIRECTION.z)),
      });
    }
    // The pictures it may be fading between are gone, too.
    this.tied = [];
    this.fading = null;
    this.fades = false;
    groundUniforms.uGroundFade.value = groundUniforms.uGroundLamp.value = 1;
    this.ready = false;
    this.restart();
  }

  /** What's on the desk: the picture covers this and a margin round it. */
  setBounds(box: THREE.Box3): void {
    if (box.isEmpty()) return;
    this.bounds.copy(box);
    this.invalidate();
  }

  /** The circuit changed. A picture half painted is finished first, so one that keeps changing still gets its shadows. */
  invalidate(): void {
    if (this.tipping) return;
    this.version++;
    if (this.at === 0 || this.at >= this.directions.length) this.restart();
    else this.stale = true;
  }

  /**
   * The instruments are about to tip over, on to their backs or up again: `lay` puts everything where it's going (null
   * if there are none). Nothing else about the circuit changes, so the picture from the last time they were that way
   * may still be right: then it takes over from this one as they tip. If not, the lamp's shadows melt away as they tip,
   * and come back with the new picture. (Any other change shows at once, as what made it does.) `since`: how far they
   * are that way already, 0 to 1, if they turn back halfway.
   */
  turnOver(lying: boolean, since: number, lay: (() => void) | null): void {
    this.lying = lying;
    if (!lay) {
      // The shade is the same either way.
      this.shown.lying = this.next.lying = lying;
      this.kept.version = -1;
      return;
    }
    this.tipping = true;
    lay();
    this.tipping = false;
    const u = groundUniforms;
    if (!this.ready) return this.restart();
    const right = (p: Picture): boolean => p.version === this.version && p.lying === lying;
    this.tied = [];
    const tie = (what: { value: number }, from: number, to: number): void => {
      what.value = from;
      this.tied.push({ what, from, to, since });
    };
    if (right(this.shown) || right(this.kept)) {
      this.at = this.directions.length;
      this.stale = this.fades = false;
    }
    // They turn back before the other picture was painted.
    if (right(this.shown)) return tie(u.uGroundLamp, u.uGroundLamp.value, 1);
    if (right(this.kept)) {
      // If it's still seen under this one, it goes on from there, its lamp's shadows as far gone as they were.
      const seen = u.uGroundWas.value === this.kept.target.texture;
      const [faded, lamp] = seen ? [1 - u.uGroundFade.value, u.uGroundWasLamp.value] : [0, 1];
      [this.shown, this.kept] = [this.kept, this.shown];
      this.fading = null;
      this.show(true);
      // The LEDs' light goes by the picture's area, and by what stands in its way.
      this.heightsStale = true;
      tie(u.uGroundLamp, lamp, 1);
      return tie(u.uGroundFade, faded, 1);
    }
    this.fades = true;
    this.restart();
    tie(u.uGroundLamp, u.uGroundLamp.value, 0);
  }

  /** They've tipped this far, 0 to 1. */
  tip(k: number): void {
    if (!this.tied.length) return;
    for (const { what, from, to, since } of this.tied)
      what.value = k >= 1 ? to : THREE.MathUtils.clamp(from + ((to - from) * (k - since)) / (1 - since), 0, 1);
    if (k < 1) return;
    this.tied = [];
    this.heightsStale = true;
  }

  /** Draws with the finished picture from now on, over the one from before if it's to take over bit by bit. */
  private show(over: boolean): void {
    const u = groundUniforms;
    if (over) {
      u.uGroundWas.value = u.uGroundMap.value;
      u.uGroundWasRect.value.copy(u.uGroundRect.value);
      u.uGroundWasBox.value.copy(u.uGroundBox.value);
      u.uGroundWasPast.value = u.uGroundPast.value;
      u.uGroundWasLamp.value = u.uGroundLamp.value;
    }
    const { target: painted, rect, box, past } = this.shown;
    u.uGroundMap.value = painted.texture;
    u.uGroundRect.value.set(rect.x, rect.y, 1 / rect.z, 1 / rect.w);
    u.uGroundBox.value.copy(box);
    u.uGroundPast.value = past;
    u.uGroundOn.value = 1;
    u.uGroundLamp.value = 1;
    u.uGroundFade.value = over ? 0 : 1;
  }

  /** A different circuit: nothing of the old one's picture holds, so the new one is painted all at once. */
  forget(): void {
    this.ready = false;
    this.tied = [];
    this.restart();
  }

  /** Everything drawn on the graphics card is gone: start again. */
  lost(): void {
    this.ready = false;
    this.tied = [];
    this.shown.version = this.kept.version = -1;
    this.spillDrawn = -1;
    this.restart();
  }

  private restart(): void {
    this.at = 0;
    this.stale = false;
  }

  /** Asks for the shaders the picture is painted with, and those of the shadow maps. */
  warmUp(scene: THREE.Scene, view: THREE.Camera): Promise<unknown> {
    const r = this.renderer;
    const spot = new THREE.InstancedMesh(this.spillQuad, this.spillMaterial, 1);
    spot.setColorAt(0, new THREE.Color());
    const heights = ask(r, wearing(scene, this.heightMaterial), this.heightCamera, scene, this.heights);
    // three.js draws shadow maps without the fog, and with the lights of whatever it drew before: the view's or the probe.
    const { fog } = scene;
    scene.fog = null;
    const shadows = [this.probeCamera, view].map((c) => ask(r, casters(scene), c, scene, this.nothing));
    scene.fog = fog;
    return Promise.all([
      heights,
      ...shadows,
      ask(r, spot, this.quadCamera, this.spillScene, this.spillTarget),
      ask(r, this.gatherScene, this.quadCamera, this.gatherScene, this.next.target),
    ]);
  }

  /** Whether there's more of the picture to paint. */
  get busy(): boolean {
    return this.works && !this.bounds.isEmpty() && this.at < this.directions.length;
  }

  /**
   * Paints a frame's share of the picture. The first picture is painted all at once, so nothing is ever
   * seen without its shadows. `all`: the whole of it now. `moving`: the view is, so less a frame. `wait`: things on the
   * desk are, so nothing is painted till they're still. True when there's something new to be drawn with.
   */
  step(scene: THREE.Scene, { all = false, moving = false, wait = false } = {}): boolean {
    const now = performance.now();
    const faded = this.fading !== null;
    if (this.heightsStale && this.ready) {
      this.heightsStale = false;
      this.drawHeights(scene);
      this.spillDrawn = -1;
    }
    if (this.fading !== null) {
      const k = all || !this.ready ? 1 : Math.min(1, (now - this.fading) / FADE_MS);
      groundUniforms.uGroundFade.value = k;
      // Till then both pictures are being drawn with, so the next one can't be painted.
      if (k < 1) return true;
      this.fading = null;
    }
    if (!this.busy || (wait && this.ready)) return faded;
    const gap = now - this.lastStep;
    this.lastStep = now;
    // A longer gap than this was a pause, which says nothing about the card.
    if (gap < 250) {
      if (gap > LATE_MS) this.share = Math.max(1, this.share - 1);
      else if (gap < EASY_MS) this.share = Math.min(this.quality.each, this.share + 1);
    }
    // Moving about comes first: the picture can take a little longer.
    const n = all || !this.ready ? this.directions.length : moving ? 1 : this.share;
    const r = this.renderer;
    const previous = r.getRenderTarget();
    const autoClear = r.autoClear;
    // The lamp's own shadow map may still be waiting to be drawn: leave that as it was.
    const waiting = r.shadowMap.needsUpdate;
    if (this.at === 0) this.begin();
    for (let k = 0; k < n && this.at < this.directions.length; k++) this.draw(scene, this.at++);
    r.shadowMap.needsUpdate = waiting;
    r.autoClear = autoClear;
    r.setRenderTarget(previous);
    if (this.at < this.directions.length) return faded;
    [this.shown, this.next] = [this.next, this.shown];
    // The one before is kept if it'll be right again once the instruments tip back.
    if (this.next.version === this.shown.version && this.next.lying !== this.shown.lying)
      [this.kept, this.next] = [this.next, this.kept];
    const over = this.fades && this.ready && !all;
    this.show(over);
    if (over) this.fading = now;
    this.fades = false;
    this.ready = true;
    this.heightsStale = false;
    // Painted all the same with things halfway over, as there was nothing to draw with: again, once they're still.
    if (wait) {
      this.shown.version = -1;
      this.stale = true;
    }
    this.drawHeights(scene);
    this.spillDrawn = -1;
    if (this.stale) this.restart();
    return true;
  }

  private begin(): void {
    const b = this.bounds;
    // Square pixels: as wide as it is deep.
    const size = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) + 2 * MARGIN;
    const { rect, box, target: into } = this.next;
    rect.set((b.min.x + b.max.x - size) / 2, (b.min.z + b.max.z - size) / 2, size, size);
    box.set(b.min.x, b.min.z, b.max.x, b.max.z);
    this.next.past = shadeReach(b.max.y);
    this.next.version = this.version;
    this.next.lying = this.lying;
    b.getBoundingSphere(this.sphere);
    const cam = this.probe.shadow.camera;
    const reach = this.sphere.radius + 12;
    cam.left = cam.bottom = -reach;
    cam.right = cam.top = reach;
    cam.near = 1;
    cam.far = 2 * reach + 40;
    cam.updateProjectionMatrix();
    const r = this.renderer;
    // Open desk outside what's on it and its margin, which is most of the picture for a long board: only the
    // rest is added up.
    const [w, h] = [into.width, into.height];
    const px = (v: number, from: number, span: number, n: number): number =>
      Math.min(n, Math.max(0, Math.round(((v - from) / span) * n)));
    const x0 = px(b.min.x - MARGIN, rect.x, size, w);
    const x1 = px(b.max.x + MARGIN, rect.x, size, w);
    const y0 = px(b.min.z - MARGIN, rect.y, size, h);
    const y1 = px(b.max.z + MARGIN, rect.y, size, h);
    into.scissorTest = false;
    r.setRenderTarget(into);
    const color = r.getClearColor(new THREE.Color());
    const alpha = r.getClearAlpha();
    r.setClearColor(0xffffff, 1);
    r.clear(true, false, false);
    into.scissor.set(x0, y0, x1 - x0, y1 - y0);
    into.scissorTest = true;
    r.setRenderTarget(into);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    r.setClearColor(color, alpha);
  }

  private draw(scene: THREE.Scene, i: number): void {
    const { dir, add, blur, apart, grows } = this.directions[i];
    const r = this.renderer;
    const { probe } = this;
    const reach = this.sphere.radius + 12;
    probe.target.position.copy(this.sphere.center);
    probe.position.copy(this.sphere.center).addScaledVector(dir, reach + 20);
    r.autoClear = true;
    r.shadowMap.needsUpdate = true;
    // Draws the shadow map and nothing else: only the probe is on the camera's layer.
    r.setRenderTarget(this.nothing);
    r.render(scene, this.probeCamera);
    const depth = probe.shadow.map?.depthTexture;
    if (!depth) return;
    const u = this.gather.uniforms;
    u.uProbe.value = depth;
    u.uProbeMatrix.value.copy(probe.shadow.matrix);
    const { target: into, rect, box, past } = this.next;
    u.uRect.value.copy(rect);
    u.uBox.value.copy(box);
    u.uPast.value = past;
    u.uSize.value.set(into.width, into.height);
    const across = probe.shadow.camera.right - probe.shadow.camera.left;
    const onBoards = blur / probe.shadow.mapSize.x;
    u.uBlur.value.set(onBoards, Math.max(onBoards, apart / across));
    u.uGrows.value = grows / across;
    u.uAdd.value.copy(add);
    r.autoClear = false;
    r.setRenderTarget(into);
    r.render(this.gatherScene, this.quadCamera);
  }

  /** How high everything stands that an LED's light can't go through: not clear plastic, nor wires and bare legs, which it gets round. */
  private drawHeights(scene: THREE.Scene): void {
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const solid =
        o.castShadow &&
        !o.userData.thin &&
        ![o.material].flat().some((m: THREE.Material) => m.transparent || m === tinMaterial);
      if (solid) o.layers.enable(HEIGHT_LAYER);
      else o.layers.disable(HEIGHT_LAYER);
    });
    const r = this.renderer;
    const previous = r.getRenderTarget();
    const color = r.getClearColor(new THREE.Color());
    const alpha = r.getClearAlpha();
    const { autoClear } = r;
    const { background, overrideMaterial } = scene;
    const waiting = r.shadowMap.needsUpdate;
    this.heightMaterial.uniforms.uRect.value.copy(this.shown.rect);
    scene.background = null;
    scene.overrideMaterial = this.heightMaterial;
    r.shadowMap.needsUpdate = false;
    r.autoClear = true;
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.heights);
    r.render(scene, this.heightCamera);
    scene.background = background;
    scene.overrideMaterial = overrideMaterial;
    r.shadowMap.needsUpdate = waiting;
    r.setClearColor(color, alpha);
    r.autoClear = autoClear;
    r.setRenderTarget(previous);
  }

  /** Brings the LEDs' light up to date. */
  paintSpill(): void {
    if (!this.ready || this.spillDrawn === spillVersion) return;
    this.spillDrawn = spillVersion;
    const list = spillLights;
    if (!this.spillMesh || this.spillMesh.instanceMatrix.count < list.length) {
      if (this.spillMesh) {
        this.spillScene.remove(this.spillMesh);
        this.spillMesh.dispose();
      }
      this.spillMesh = new THREE.InstancedMesh(this.spillQuad, this.spillMaterial, Math.max(16, list.length * 2));
      this.spillMesh.frustumCulled = false;
      this.spillScene.add(this.spillMesh);
      this.spillMesh.setColorAt(0, new THREE.Color());
    }
    const mesh = this.spillMesh;
    const m = new THREE.Matrix4();
    list.forEach((l, i) => {
      m.makeScale(l.reach, l.reach, 1).setPosition(l.at.x, l.at.z, 0);
      m.elements[8] = l.at.y;
      m.elements[9] = l.clear ?? 0;
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, l.color);
    });
    mesh.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    const g = groundUniforms.uGroundRect.value;
    const u = this.spillMaterial.uniforms;
    u.uRect.value.set(g.x, g.y, 1 / g.z, 1 / g.w);
    u.uHeights.value = this.heights.texture;
    const r = this.renderer;
    const previous = r.getRenderTarget();
    const color = r.getClearColor(new THREE.Color());
    const alpha = r.getClearAlpha();
    const autoClear = r.autoClear;
    r.autoClear = false;
    const size = this.quality.spill;
    this.spillTarget.viewport.set(0, 0, size * 3, size);
    r.setRenderTarget(this.spillTarget);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    for (let level = 0; list.length && level < 3; level++) {
      u.uLevel.value = level;
      this.spillTarget.viewport.set(size * level, 0, size, size);
      r.setRenderTarget(this.spillTarget);
      r.render(this.spillScene, this.quadCamera);
    }
    r.setClearColor(color, alpha);
    r.autoClear = autoClear;
    r.setRenderTarget(previous);
    groundUniforms.uSpillMap.value = this.spillTarget.texture;
  }
}
