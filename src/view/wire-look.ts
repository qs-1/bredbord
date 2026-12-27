// Wires with their electricity showing: each in the colour of its voltage, with marks that move along it the way the
// current goes. They're one mesh and one draw call however many there are. What each looks like is a dot in a small
// picture that the shader reads by the wire's number, so nothing is made again as the voltages change and the marks
// go on: only the picture is sent again.

import * as THREE from 'three';
import type { Id } from '../engine/circuit';
import { distancesAlong } from './geometry';
import { grounded } from './grounding';
import { newWireMaterial } from './materials';

/** Colours from the lowest voltage to the highest: black to red, as − and + are wired. Each is lighter than the one before. */
export const VOLT_COLORS = ['#262422', '#552a24', '#842e26', '#b33228', '#e2362a'] as const;
/** A wire that nothing gives a voltage to. */
export const NOTHING_COLOR = '#c9c5bc';

/** From one mark to the next, how long one is and how far its point stands out before its edges, mm. */
const SPACING = 6;
const LONG = 1.7;
const POINT = 0.7;
/** The furthest a mark goes in a frame, mm: less than half way to the next, or it'd seem to go back. */
const MOST = SPACING * 0.4;
/** How many wires there's a dot for in a row of the picture. */
const ROW = 128;

const stops = VOLT_COLORS.map((hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255].map((v) => v / 255);
});

/** The colour `t` of the way up the scale, 0 to 1, as a page's gradient has it. */
export function voltColor(t: number, out: THREE.Color): THREE.Color {
  const at = t * (stops.length - 1);
  const k = Math.min(stops.length - 2, Math.floor(at));
  const [r, g, b] = stops[k].map((v, c) => v + (stops[k + 1][c] - v) * (at - k));
  return out.setRGB(r, g, b, THREE.SRGBColorSpace);
}

const nothing = new THREE.Color(NOTHING_COLOR);

interface Tone {
  r: number;
  g: number;
  b: number;
  /** How fast its marks go, mm a second towards its second end; 0 for none. */
  speed: number;
  /** How far they've gone, up to one mark's worth. */
  gone: number;
}

const HEAD = /* glsl */ `
varying highp vec4 vWireLook;
varying highp float vWireAt;
`;

export class WireLook {
  private data = new Float32Array(4 * ROW);
  /** Red, green and blue, and for marks 1 and how far on they are, less than 0 if they go the other way. */
  private readonly picture = { value: this.newPicture() };
  private readonly slots = new Map<Id, number>();
  private readonly tones = new Map<Id, Tone>();
  private readonly made = new Map<boolean, THREE.MeshStandardMaterial>();

  /** Gives every wire there is its place; those that are gone lose theirs. */
  place(ids: Iterable<Id>): void {
    this.slots.clear();
    for (const id of ids) this.slots.set(id, this.slots.size);
    for (const id of this.tones.keys()) if (!this.slots.has(id)) this.tones.delete(id);
    const rows = Math.max(1, Math.ceil(this.slots.size / ROW));
    if (rows * ROW * 4 > this.data.length) {
      this.data = new Float32Array(rows * ROW * 4);
      this.picture.value.dispose();
      this.picture.value = this.newPicture();
      for (const m of this.made.values()) m.userData.sent = this.picture.value;
    }
    for (const [id, slot] of this.slots) this.write(slot, this.toneOf(id));
    this.picture.value.needsUpdate = true;
  }

  /** Shows a wire at a colour, or as on nothing without one, with its marks going at `speed`. True if it looks another way. */
  paint(id: Id, color: THREE.Color | null, speed: number): boolean {
    const { r, g, b } = color ?? nothing;
    const tone = this.toneOf(id);
    // Marks that only go faster or slower are seen to by `move`.
    const same = tone.r === r && tone.g === g && tone.b === b && Math.sign(tone.speed) === Math.sign(speed);
    // They come back the way they went from where they had got to.
    if (tone.speed * speed < 0) tone.gone = (SPACING - tone.gone) % SPACING;
    Object.assign(tone, { r, g, b, speed });
    const slot = this.slots.get(id);
    if (slot === undefined || same) return false;
    this.write(slot, tone);
    this.picture.value.needsUpdate = true;
    return true;
  }

  /** Has the marks go on for `seconds`. False if none of them move. */
  move(seconds: number): boolean {
    let moving = false;
    for (const [id, slot] of this.slots) {
      const tone = this.tones.get(id)!;
      if (!tone.speed) continue;
      moving = true;
      tone.gone = (tone.gone + Math.min(MOST, Math.abs(tone.speed) * seconds)) % SPACING;
      this.write(slot, tone);
    }
    if (moving) this.picture.value.needsUpdate = true;
    return moving;
  }

  /** Says of each corner of a wire's geometry whose it is and how far along the wire: `sides` round it, for a tube. */
  mark(geometry: THREE.BufferGeometry, line: readonly THREE.Vector3[], sides: number, id: Id): void {
    if (!geometry.attributes.position) return;
    const { count } = geometry.attributes.position;
    const along = distancesAlong(line, count, geometry.hasAttribute('aSide') ? 2 : sides);
    const slot = this.slots.get(id) ?? 0;
    const values = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      values[i * 2] = slot;
      values[i * 2 + 1] = along[i];
    }
    geometry.setAttribute('aWire', new THREE.BufferAttribute(values, 2));
  }

  material(ribbon: boolean): THREE.MeshStandardMaterial {
    let m = this.made.get(ribbon);
    if (!m) {
      this.made.set(ribbon, (m = grounded(this.newMaterial(ribbon))));
      // Sent to the graphics card ahead of each frame it has changed for (see View.uploadScreens).
      m.userData.sent = this.picture.value;
    }
    return m;
  }

  /** What a wire looks like just now, for tests: its colour, and how fast its marks go. */
  toneOf(id: Id): Tone {
    let tone = this.tones.get(id);
    if (!tone) this.tones.set(id, (tone = { r: nothing.r, g: nothing.g, b: nothing.b, speed: 0, gone: 0 }));
    return tone;
  }

  private write(slot: number, { r, g, b, speed, gone }: Tone): void {
    const i = slot * 4;
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = speed ? Math.sign(speed) * (1 + gone) : 0;
  }

  private newPicture(): THREE.DataTexture {
    const rows = this.data.length / 4 / ROW;
    const t = new THREE.DataTexture(this.data, ROW, rows, THREE.RGBAFormat, THREE.FloatType);
    t.needsUpdate = true;
    return t;
  }

  private newMaterial(ribbon: boolean): THREE.MeshStandardMaterial {
    const m = newWireMaterial(0xffffff, ribbon);
    const before = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    m.onBeforeCompile = (shader, renderer) => {
      before.call(m, shader, renderer);
      shader.uniforms.uWireLook = this.picture;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>\nattribute vec2 aWire;\nuniform highp sampler2D uWireLook;${HEAD}`,
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          int wireNumber = int(aWire.x + 0.5);
          vWireLook = texelFetch(uWireLook, ivec2(wireNumber % ${ROW}, wireNumber / ${ROW}), 0);
          vWireAt = aWire.y;`,
        );
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${HEAD}`).replace(
        '#include <lights_physical_fragment>',
        `{
            float wirePixel = max(fwidth(vWireAt), 1e-4);
            vec3 wireColor = vWireLook.rgb;
            if (vWireLook.a != 0.0) {
              // 0 down the middle of the wire as it's seen, 1 at its edges.
              float facing = dot(normal, normalize(vViewPosition));
              float edge = sqrt(max(0.0, 1.0 - facing * facing));
              float gone = abs(vWireLook.a) - 1.0;
              float u = mod(sign(vWireLook.a) * vWireAt - gone, ${SPACING.toFixed(1)}) - ${(SPACING / 2).toFixed(1)};
              u += edge * ${POINT.toFixed(2)};
              float marked = clamp((${(LONG / 2).toFixed(2)} - abs(u)) / wirePixel + 0.5, 0.0, 1.0);
              // From too far off to tell one from the next they'd only shimmer.
              marked *= 1.0 - smoothstep(0.9, 1.8, wirePixel);
              float light = dot(wireColor, vec3(0.2126, 0.7152, 0.0722));
              wireColor = mix(wireColor, light > 0.18 ? vec3(0.018, 0.016, 0.013) : vec3(1.0), marked * 0.9);
            }
            diffuseColor.rgb = wireColor;
            // With the lamp off they can still be told apart.
            totalEmissiveRadiance += wireColor * 0.12;
          }
          #include <lights_physical_fragment>`,
      );
    };
    m.customProgramCacheKey = () => `${key}|look`;
    return m;
  }
}
