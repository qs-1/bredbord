// A signal generator on the desk: what it puts out in lit digits, a key that goes from one wave to the next and one
// that switches its output, and along the bottom a knob each for how fast, how big and how high up the wave is.

import * as THREE from 'three';
import type { GeneratorDoc, Id } from '../engine/circuit';
import {
  GENERATOR_RANGE,
  GENERATOR_SIZE as S,
  GENERATOR_TERMINALS,
  GENERATOR_USUAL,
  type GeneratorTerminalName,
  isRecorded,
  isSound,
  speedSays,
  WAVE_NAMES,
  type WaveShape,
} from '../engine/generator';
import { canvasFont } from '../fonts';
import { groundAll } from './grounding';
import {
  bindingPost,
  controlUnder,
  displayWindow,
  disposeWindow,
  fillPoly,
  instrumentCase,
  keyGeometry,
  KEYS,
  knobLine,
  knobMarkMaterial,
  knobMaterial,
  knobScale,
  KNOB_SWEEP,
  panelText,
  printedPanel,
  ribbedKnob,
  segments,
  SEGMENTS,
} from './instrument';
import { boxOf, lyingObstacle, pointOn, rayOn, setPose } from './pose';
import { boxObstacle, type Obstacle } from './routing';

const FRONT = S.z / 2;
// Front panel positions are x across from the centre and y up from the desk, mm.
const KNOBS = { hz: { x: -41, y: 17 }, volts: { x: -20, y: 17 }, offset: { x: 1, y: 17 } } as const;
const KNOB_NAMES = { hz: 'FREQUENCY', volts: 'AMPLITUDE', offset: 'OFFSET' } as const;
export type GeneratorKnob = keyof typeof KNOBS;
const BUTTONS = { wave: { x: 33.5, y: 40 }, output: { x: 45.5, y: 40 } } as const;
export type GeneratorControl = GeneratorKnob | keyof typeof BUTTONS;
export const isGeneratorKnob = (control: GeneratorControl): control is GeneratorKnob => control in KNOBS;

const KNOB = { r: 6.3, depth: 7 };
const KEY = { w: 8.6, h: 6, depth: 2.4 };
const DISPLAY = { x: -13, y: 40.5, w: 70, h: 13 };
const PX = 10;

/** What wires keep out of: the case, and what sticks out of its front. Its posts stay open, for leads to clip on to. */
export function generatorObstacles({ x, z }: { x: number; z: number }, lying = false): Obstacle[] {
  if (lying) return [lyingObstacle({ x, z }, S, KNOB.depth)];
  const r = KNOB.r + 0.4;
  return [
    boxObstacle(x - S.x / 2, x + S.x / 2, z - S.z / 2, z + S.z / 2, S.y + 6, 0),
    ...Object.values(KNOBS).map((k) =>
      boxObstacle(x + k.x - r, x + k.x + r, z + FRONT, z + FRONT + KNOB.depth + 1, k.y + r, k.y - r),
    ),
  ];
}

/**
 * Where a knob points for what it's set to, 0 to 1 round its travel: hertz go up tenfold at a time. For a sound the
 * first sets how fast it's played.
 */
function turnOf(doc: GeneratorDoc, knob: GeneratorKnob): number {
  const sets = knob === 'hz' && isRecorded(doc.wave) ? 'speed' : knob;
  const [least, most] = GENERATOR_RANGE[sets];
  const at = (v: number): number => (knob === 'hz' ? Math.log(v) : v);
  return (at(doc[sets] ?? 1) - at(least)) / (at(most) - at(least));
}

/** Its frequency as its display has it: four digits, and their unit. */
export function hertzShown(hz: number): { digits: string; unit: string } {
  const [per, unit] = hz >= 1e6 ? [1e6, 'MHz'] : hz >= 1000 ? [1000, 'kHz'] : [1, 'Hz'];
  return {
    digits: Math.max(hz / per, 0)
      .toPrecision(4)
      .slice(0, 5),
    unit,
  };
}

/** One cycle and a half of a wave, as a line across `w` by `h`. */
function drawWave(g: CanvasRenderingContext2D, wave: WaveShape, x: number, y: number, w: number, h: number): void {
  const mid = y + h / 2;
  g.beginPath();
  if (isSound(wave)) {
    // As a recording is drawn: how loud it is from one moment to the next.
    const loud =
      wave === 'drums' ? [1, 0.35, 0.12, 0.7, 0.25, 0.1, 0.9, 0.3, 0.1] : [1, 0.8, 0.55, 0.4, 0.95, 0.7, 0.5, 0.3, 0.2];
    loud.forEach((v, i) => {
      const at = x + (w * i) / (loud.length - 1);
      g.moveTo(at, mid - (h / 2) * v);
      g.lineTo(at, mid + (h / 2) * v);
    });
    return g.stroke();
  }
  if (wave === 'sine')
    for (let i = 0; i <= 48; i++) g.lineTo(x + (w * i) / 48, mid - (h / 2) * Math.sin((i / 48) * 3 * Math.PI));
  else if (wave === 'triangle')
    [mid, y, y + h, y, mid].forEach((at, i) => g.lineTo(x + w * [0, 1 / 6, 1 / 2, 5 / 6, 1][i], at));
  else
    for (let i = 0; i < 3; i++) {
      const at = i % 2 ? y + h : y;
      g.lineTo(x + (w * i) / 3, at);
      g.lineTo(x + (w * (i + 1)) / 3, at);
    }
  g.stroke();
}

let shared: { body: THREE.Group; panel: THREE.Mesh; knob: THREE.BufferGeometry; mark: THREE.BufferGeometry } | null =
  null;
const parts = (): NonNullable<typeof shared> =>
  (shared ??= {
    body: instrumentCase(S, false),
    panel: printedPanel(S, (g, X, Y, px) => {
      for (const [name, at] of Object.entries(KNOBS) as [GeneratorKnob, { x: number; y: number }][]) {
        const top = knobScale(g, X(at.x), Y(at.y), px, KNOB.r);
        panelText(g, KNOB_NAMES[name], X(at.x), Y(at.y + top + 1.8), 2);
      }
      panelText(g, 'WAVE', X(BUTTONS.wave.x), Y(BUTTONS.wave.y + 5.2), 2);
      panelText(g, 'OUTPUT', X(BUTTONS.output.x), Y(BUTTONS.output.y + 5.2), 2);
      const { OUT, GND } = GENERATOR_TERMINALS;
      panelText(g, 'OUT', X(OUT.x), Y(OUT.y + 7.4), 2.4, '#b5191f');
      panelText(g, 'GND', X(GND.x), Y(GND.y + 7.4), 2.4);
    }),
    knob: ribbedKnob(KNOB.r, KNOB.depth),
    mark: knobLine(KNOB.r, KNOB.depth),
  });

class GeneratorModel {
  readonly group = new THREE.Group();
  private readonly canvas = document.createElement('canvas');
  private readonly screen: THREE.CanvasTexture;
  private readonly window: THREE.Group;
  private readonly knobs = {} as Record<GeneratorKnob, THREE.Group>;
  private readonly output: THREE.Mesh;
  private shown = '';

  constructor() {
    const g = parts();
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    this.group.add(g.body.clone(), g.panel.clone());
    this.canvas.width = DISPLAY.w * PX;
    this.canvas.height = DISPLAY.h * PX;
    this.screen = new THREE.CanvasTexture(this.canvas);
    this.screen.colorSpace = THREE.SRGBColorSpace;
    this.screen.anisotropy = 8;
    this.window = displayWindow({ ...DISPLAY, w: DISPLAY.w + 4, h: DISPLAY.h + 2.4 }, DISPLAY, this.screen, FRONT);
    this.group.add(this.window);
    for (const [name, at] of Object.entries(KNOBS) as [GeneratorKnob, { x: number; y: number }][]) {
      const knob = new THREE.Group();
      add(g.knob, knobMaterial, knob);
      add(g.mark, knobMarkMaterial, knob);
      knob.position.set(at.x, at.y, FRONT);
      knob.userData.control = name;
      this.group.add(knob);
      this.knobs[name] = knob;
    }
    const key = (name: keyof typeof BUTTONS): THREE.Mesh => {
      const mesh = add(keyGeometry(KEY.w, KEY.h, KEY.depth), KEYS.plain, this.group);
      mesh.position.set(BUTTONS[name].x, BUTTONS[name].y, FRONT);
      mesh.userData.control = name;
      return mesh;
    };
    key('wave');
    this.output = key('output');
    for (const name of ['OUT', 'GND'] as const) {
      const post = bindingPost(name === 'OUT');
      post.position.set(GENERATOR_TERMINALS[name].x, GENERATOR_TERMINALS[name].y, FRONT);
      this.group.add(post);
    }
    groundAll(this.group);
  }

  place(doc: GeneratorDoc, tipped = 0): void {
    setPose(this.group, doc, S, tipped);
    for (const name of Object.keys(this.knobs) as GeneratorKnob[])
      this.knobs[name].rotation.z = KNOB_SWEEP * (1 - 2 * turnOf(doc, name));
    this.output.material = doc.off ? KEYS.off : KEYS.green;
    const key = [doc.wave, doc.hz, doc.volts, doc.offset, doc.speed, doc.soundName, !!doc.off].join('|');
    if (key === this.shown) return;
    this.shown = key;
    this.draw(doc);
  }

  private draw(doc: GeneratorDoc): void {
    const g = this.canvas.getContext('2d')!;
    const { width: w, height: h } = this.canvas;
    const dim = doc.off ? 0.5 : 1;
    g.globalAlpha = 1;
    g.fillStyle = '#08090a';
    g.fillRect(0, 0, w, h);
    g.lineWidth = 0.55 * PX;
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = '#ffc53d';
    g.globalAlpha = dim;
    drawWave(g, doc.wave, 1.5 * PX, 3.4 * PX, 11 * PX, 6.2 * PX);
    if (isSound(doc.wave)) this.drawName(g, doc, dim);
    else this.drawHertz(g, doc.hz, dim);
    g.globalAlpha = dim;
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#7fc8ff';
    g.textAlign = 'right';
    g.font = canvasFont('label', 600, 3.7 * PX);
    g.fillText(`${doc.volts.toFixed(2)} Vpp`, w - 1.4 * PX, 5.6 * PX);
    g.fillText(`${doc.offset < 0 ? '−' : '+'}${Math.abs(doc.offset).toFixed(2)} V`, w - 1.4 * PX, 10.5 * PX);
    this.screen.needsUpdate = true;
  }

  /** What a sound is, and how fast it's played if that's not as it was. */
  private drawName(g: CanvasRenderingContext2D, { wave, speed: set, soundName }: GeneratorDoc, dim: number): void {
    const speed = isRecorded(wave) ? set : undefined;
    const [x, room] = [15.5 * PX, 31 * PX];
    g.globalAlpha = dim;
    g.fillStyle = '#8dff4a';
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    const name = (wave === 'file' && soundName?.replace(/\.\w+$/, '')) || WAVE_NAMES[wave];
    let shown = name;
    g.font = canvasFont('label', 700, 5.4 * PX);
    while (g.measureText(shown).width > room) shown = `${shown.replace(/…$/, '').slice(0, -1)}…`;
    g.fillText(shown, x, (speed ? 7 : 8.4) * PX);
    if (!speed) return;
    g.font = canvasFont('label', 600, 3.4 * PX);
    g.fillText(`${speedSays(speed)} speed`, x, 11.4 * PX);
  }

  /** Its frequency in big digits, with their unit small beside them. */
  private drawHertz(g: CanvasRenderingContext2D, hz: number, dim: number): void {
    const { digits, unit } = hertzShown(hz);
    const [digitW, digitH, pitch, top] = [4.3 * PX, 8 * PX, 5.7 * PX, 2.5 * PX];
    const from = 15.5 * PX;
    const point = digits.indexOf('.') - 1;
    [...digits.replace('.', '')].forEach((ch, i) => {
      const x = from + i * pitch;
      g.save();
      g.transform(1, 0, -0.08, 1, 0.08 * (top + digitH), 0);
      g.fillStyle = '#8dff4a';
      for (const [name, shape] of Object.entries(segments(x, top, digitW, digitH, PX))) {
        g.globalAlpha = SEGMENTS[ch]?.includes(name) ? dim : 0.09;
        fillPoly(g, shape);
      }
      g.globalAlpha = i === point ? dim : 0.09;
      g.beginPath();
      g.arc(x + digitW + 0.65 * PX, top + digitH - 0.5 * PX, 0.55 * PX, 0, 2 * Math.PI);
      g.fill();
      g.restore();
    });
    g.globalAlpha = dim;
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = '#8dff4a';
    g.font = canvasFont('label', 700, 3.6 * PX);
    g.fillText(unit, from + 4 * pitch + 0.2 * PX, top + digitH);
  }

  dispose(): void {
    disposeWindow(this.window);
  }
}

export interface GeneratorHit {
  id: Id;
  /** The knob or key that was hit, if it wasn't the case. */
  control?: GeneratorControl;
  point: THREE.Vector3;
  distance: number;
}

/** What of the desk a generator answers for under the pointer, as its own model has it. */
const ROOM = new THREE.Box3(new THREE.Vector3(-S.x / 2, 0, -S.z / 2), new THREE.Vector3(S.x / 2, S.y + 2, FRONT + 10));

/** Every signal generator on the desk. */
export class GeneratorLayer {
  readonly group = new THREE.Group();
  private models = new Map<Id, GeneratorModel>();
  private docs: readonly GeneratorDoc[] = [];
  private readonly raycaster = new THREE.Raycaster();
  /** Whether they lie on their backs (see pose.ts), and how far they've got: 0 standing, 1 lying. */
  private lying = false;
  private tipped = 0;

  update(generators: readonly GeneratorDoc[]): void {
    this.docs = generators.slice();
    const next = new Map<Id, GeneratorModel>();
    for (const doc of generators) {
      let model = this.models.get(doc.id);
      if (!model) this.group.add((model = new GeneratorModel()).group);
      model.place(doc, this.tipped);
      next.set(doc.id, model);
    }
    for (const [id, model] of this.models) {
      if (next.has(id)) continue;
      this.group.remove(model.group);
      model.dispose();
    }
    this.models = next;
  }

  lay(lying: boolean, tipped = lying ? 1 : 0): void {
    this.lying = lying;
    this.tipped = tipped;
    for (const doc of this.docs) this.models.get(doc.id)?.place(doc, tipped);
  }

  /** The generator under the ray, and which knob or key if it's on one. */
  pick(ray: THREE.Ray): GeneratorHit | null {
    let best: GeneratorHit | null = null;
    const hit = new THREE.Vector3();
    for (const [id, model] of this.models) {
      const own = rayOn(model.group, ray);
      if (!own.intersectBox(ROOM, hit)) continue;
      const distance = hit.distanceTo(own.origin);
      if (best && distance >= best.distance) continue;
      const control = controlUnder<GeneratorControl>(this.raycaster, ray, model.group);
      best = { id, point: ray.at(distance, new THREE.Vector3()), distance, ...(control ? { control } : {}) };
    }
    return best;
  }

  /** Grows `box` to take in every generator, or just `only`: once they have settled, or tipped this far. */
  expand(box: THREE.Box3, only?: GeneratorDoc, tipped = this.lying ? 1 : 0): void {
    for (const doc of only ? [only] : this.docs) box.union(boxOf(doc, S, tipped, 2, 10));
  }

  /** Where one of its posts is: once it has settled, or tipped this far. */
  post(at: { x: number; z: number }, name: GeneratorTerminalName, tipped = this.lying ? 1 : 0): THREE.Vector3 {
    return pointOn(at, S, GENERATOR_TERMINALS[name], tipped);
  }
}

/** One on its own, for the parts panel's picture. */
export function generatorPreview(): THREE.Group {
  const model = new GeneratorModel();
  model.place({ id: '', x: 0, z: 0, ...GENERATOR_USUAL });
  return model.group;
}
