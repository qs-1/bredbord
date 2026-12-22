// A bench power supply on the desk: volts and amps in lit digits side by side, and along the bottom the
// binding posts, the output light and the two knobs.
// Labels sit above what they name: anything sticking out of the panel hides what's below it when
// the supply is seen from above.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasFont } from '../fonts';
import type { Id, SupplyDoc } from '../engine/circuit';
import { boxObstacle, type Obstacle } from './routing';
import {
  SUPPLY_MAX_AMPS,
  SUPPLY_MAX_VOLTS,
  SUPPLY_SIZE as S,
  SUPPLY_TERMINALS,
  type TerminalName,
} from '../engine/supply';
import { groundAll } from './grounding';
import {
  controlUnder,
  displayWindow,
  disposeWindow,
  fillPoly,
  instrumentCase,
  knobLine,
  knobMarkMaterial,
  knobMaterial,
  PANEL_INK,
  panelText,
  printedPanel,
  ribbedKnob,
  segments,
  SEGMENTS,
} from './instrument';

const FRONT = S.z / 2;
// Front panel positions are x across from the centre and y up from the desk, mm.
/** Knob centres on the front panel. */
export const SUPPLY_KNOBS = { volts: { x: 8, y: 18 }, limit: { x: 27, y: 18 } } as const;
export type SupplyKnob = keyof typeof SUPPLY_KNOBS;
const KNOB_R = 6.3;
const KNOB_DEPTH = 7;

/**
 * What wires keep out of: the case with room over its vents, and the knobs sticking out of the front.
 * The binding posts stay open, since leads clip on to them.
 */
export function supplyObstacles(doc: { x: number; z: number }): Obstacle[] {
  const { x, z } = doc;
  const knobs = Object.values(SUPPLY_KNOBS).map((k) =>
    boxObstacle(
      x + k.x - KNOB_R - 0.4,
      x + k.x + KNOB_R + 0.4,
      z + FRONT,
      z + FRONT + KNOB_DEPTH + 1,
      k.y + KNOB_R + 0.4,
      k.y - KNOB_R - 0.4,
    ),
  );
  return [boxObstacle(x - S.x / 2, x + S.x / 2, z - S.z / 2, z + S.z / 2, S.y + 6, 0), ...knobs];
}

/** Knob travel, either side of straight up. */
const SWEEP = (135 * Math.PI) / 180;
/** Scale ticks around each knob: where they start, and how far the long and short ones reach. */
const TICK = { from: KNOB_R + 1.1, major: KNOB_R + 2.6, minor: KNOB_R + 1.9 };
const DISPLAY = { x: 0, y: 41, w: 66, h: 12 };
const LED_AT = { x: -4.2, y: 18 };
const PX = 10;

/** What the display shows. */
export interface SupplyShown {
  /** Output on: actual readings. Off: the settings, dimmed. */
  on: boolean;
  volts: number;
  amps: number;
  /** Holding its current at the limit: the light turns red, and so does the current. */
  cc: boolean;
}

const postMetal = new THREE.MeshStandardMaterial({ color: 0xd6c48a, metalness: 1, roughness: 0.3 });
const postRed = new THREE.MeshStandardMaterial({ color: 0xd22a35, roughness: 0.4 });
const postBlack = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.4 });
/** Pale caps on coloured bases, as the knobs are. */
const postHole = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.9 });
const ledOff = new THREE.MeshStandardMaterial({ color: 0x2c3a2f, roughness: 0.3 });
const ledOn = new THREE.MeshBasicMaterial({ color: 0x4dff88, toneMapped: false });
const ledCc = new THREE.MeshBasicMaterial({ color: 0xff4a3d, toneMapped: false });

let shared: {
  body: THREE.Group;
  panel: THREE.Mesh;
  knob: THREE.BufferGeometry;
  mark: THREE.BufferGeometry;
  postBase: THREE.BufferGeometry;
  postCap: THREE.BufferGeometry;
  postMetal: THREE.BufferGeometry;
  postHole: THREE.BufferGeometry;
  led: THREE.BufferGeometry;
} | null = null;

/** The front panel's printing: knob scales and labels. */
function print(g: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, px: number): void {
  for (const [name, at] of Object.entries(SUPPLY_KNOBS)) {
    // A scale of ticks around each knob, its name above it.
    for (let k = 0; k <= 20; k++) {
      const a = -SWEEP + (2 * SWEEP * k) / 20;
      const r0 = TICK.from * px;
      const r1 = (k % 5 === 0 ? TICK.major : TICK.minor) * px;
      g.strokeStyle = k % 5 === 0 ? PANEL_INK.text : PANEL_INK.soft;
      g.lineWidth = k % 5 === 0 ? 4 : 2.5;
      g.beginPath();
      g.moveTo(X(at.x) + Math.sin(a) * r0, Y(at.y) - Math.cos(a) * r0);
      g.lineTo(X(at.x) + Math.sin(a) * r1, Y(at.y) - Math.cos(a) * r1);
      g.stroke();
    }
    panelText(g, name === 'volts' ? 'VOLTAGE' : 'CURRENT', X(at.x), Y(at.y + TICK.major + 1.8), 2.2);
  }
  // The binding posts share an outline, as on real ones.
  g.strokeStyle = PANEL_INK.soft;
  g.lineWidth = 0.3 * px;
  g.beginPath();
  g.roundRect(X(-37), Y(29), 28 * px, 21 * px, 1.6 * px);
  g.stroke();
  const plus = SUPPLY_TERMINALS['+'];
  const minus = SUPPLY_TERMINALS['-'];
  panelText(g, '+', X(plus.x), Y(plus.y + 7.2), 4, '#b5191f');
  panelText(g, '−', X(minus.x), Y(minus.y + 7.2), 4);
  panelText(g, 'CV/CC', X(LED_AT.x), Y(LED_AT.y + 4.2), 2);
}

function geometries(): NonNullable<typeof shared> {
  shared ??= {
    body: instrumentCase(S, false),
    panel: printedPanel(S, print),
    knob: ribbedKnob(KNOB_R, KNOB_DEPTH),
    mark: knobLine(KNOB_R, KNOB_DEPTH),
    postBase: new THREE.CylinderGeometry(4.9, 5.2, 1.6, 36).rotateX(Math.PI / 2).translate(0, 0, 0.8),
    // The cap screws down onto a wire on the stud, and a plug goes into the hole through it.
    postCap: ribbedKnob(3.5, 4.8).translate(0, 0, 3.3),
    postMetal: mergeGeometries(
      [
        new THREE.CylinderGeometry(1.7, 1.7, 3, 16).rotateX(Math.PI / 2).translate(0, 0, 2.6),
        new THREE.RingGeometry(1.35, 2.2, 24).translate(0, 0, 8.05).toNonIndexed(),
      ].map((g) => (g.index ? g.toNonIndexed() : g)),
    )!,
    postHole: new THREE.CircleGeometry(1.4, 20).translate(0, 0, 8),
    led: new THREE.SphereGeometry(1.2, 16, 10),
  };
  return shared;
}

/** One supply on the desk, with its live display. */
class SupplyModel {
  readonly group = new THREE.Group();
  private readonly canvas = document.createElement('canvas');
  private readonly screen: THREE.CanvasTexture;
  private readonly window: THREE.Group;
  private readonly knobs: Record<SupplyKnob, THREE.Group>;
  private readonly led: THREE.Mesh;
  private shownKey = '';
  key = '';

  constructor() {
    const g = geometries();
    const add = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      parent: THREE.Object3D = this.group,
    ): THREE.Mesh => {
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
    this.window = displayWindow({ ...DISPLAY, w: DISPLAY.w + 6, h: DISPLAY.h + 3 }, DISPLAY, this.screen, FRONT);
    this.group.add(this.window);

    const knob = (at: { x: number; y: number }): THREE.Group => {
      const k = new THREE.Group();
      add(g.knob, knobMaterial, k);
      add(g.mark, knobMarkMaterial, k);
      k.position.set(at.x, at.y, FRONT);
      this.group.add(k);
      return k;
    };
    this.knobs = { volts: knob(SUPPLY_KNOBS.volts), limit: knob(SUPPLY_KNOBS.limit) };
    for (const [name, group] of Object.entries(this.knobs)) group.userData.control = name;

    for (const name of ['+', '-'] as TerminalName[]) {
      const t = SUPPLY_TERMINALS[name];
      const post = new THREE.Group();
      add(g.postBase, name === '+' ? postRed : postBlack, post);
      add(g.postMetal, postMetal, post);
      add(g.postHole, postHole, post);
      add(g.postCap, knobMaterial, post);
      post.position.set(t.x, t.y, FRONT);
      this.group.add(post);
    }
    this.led = add(g.led, ledOff);
    this.led.position.set(LED_AT.x, LED_AT.y, FRONT + 0.4);
    groundAll(this.group);
  }

  place(doc: SupplyDoc): void {
    this.group.position.set(doc.x, 0, doc.z);
    this.knobs.volts.rotation.z = -(-SWEEP + (2 * SWEEP * doc.volts) / SUPPLY_MAX_VOLTS);
    this.knobs.limit.rotation.z = -(-SWEEP + (2 * SWEEP * doc.limit) / SUPPLY_MAX_AMPS);
  }

  show(shown: SupplyShown): void {
    const key = `${shown.on}|${shown.volts.toFixed(2)}|${shown.amps.toFixed(3)}|${shown.cc}`;
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.led.material = !shown.on ? ledOff : shown.cc ? ledCc : ledOn;
    const g = this.canvas.getContext('2d')!;
    const w = this.canvas.width;
    const h = this.canvas.height;
    g.fillStyle = '#08090a';
    g.fillRect(0, 0, w, h);
    // Each reading ends at the same place in its half, its unit after it.
    const digitW = 5.2 * PX;
    const digitH = 9 * PX;
    const pitch = 6.7 * PX;
    const top = (h - digitH) / 2;
    const dim = shown.on ? 1 : 0.5;
    const reading = (text: string, unit: string, end: number, color: string): void => {
      const digits = [...text.replace('.', '')];
      const point = text.indexOf('.') - 1;
      digits.forEach((ch, i) => {
        const x = end - 5.4 * PX - (digits.length - i) * pitch;
        g.save();
        // Digits lean a little, as real ones do.
        g.transform(1, 0, -0.08, 1, 0.08 * (top + digitH), 0);
        g.fillStyle = color;
        for (const [name, shape] of Object.entries(segments(x, top, digitW, digitH, 1.15 * PX))) {
          g.globalAlpha = SEGMENTS[ch]?.includes(name) ? dim : 0.09;
          fillPoly(g, shape);
        }
        g.globalAlpha = i === point ? dim : 0.09;
        g.beginPath();
        g.arc(x + digitW + 0.75 * PX, top + digitH - 0.6 * PX, 0.62 * PX, 0, 2 * Math.PI);
        g.fill();
        g.restore();
      });
      g.globalAlpha = dim;
      g.fillStyle = color;
      g.font = canvasFont('label', 700, 4 * PX);
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.fillText(unit, end - 4.4 * PX, top + digitH);
      g.globalAlpha = 1;
    };
    const volts = shown.volts < 10 ? `${shown.volts.toFixed(2)}` : shown.volts.toFixed(1);
    reading(volts, 'V', w / 2 - 1.5 * PX, '#8dff4a');
    reading(shown.amps.toFixed(3), 'A', w - 0.5 * PX, '#ff3b30');
    this.screen.needsUpdate = true;
  }

  dispose(): void {
    disposeWindow(this.window);
  }
}

export interface SupplyHit {
  id: Id;
  /** What was hit: a knob, or the case. */
  on: SupplyKnob | 'case';
  point: THREE.Vector3;
  distance: number;
}

/** Every supply on the desk. */
export class SupplyLayer {
  readonly group = new THREE.Group();
  private models = new Map<Id, SupplyModel>();
  private docs: SupplyDoc[] = [];
  private readonly raycaster = new THREE.Raycaster();

  update(supplies: readonly SupplyDoc[]): void {
    this.docs = supplies.slice();
    const next = new Map<Id, SupplyModel>();
    for (const doc of supplies) {
      let model = this.models.get(doc.id);
      if (!model) {
        model = new SupplyModel();
        model.show({ on: false, volts: doc.volts, amps: doc.limit, cc: false });
        this.group.add(model.group);
      }
      model.place(doc);
      next.set(doc.id, model);
    }
    for (const [id, model] of this.models) {
      if (next.has(id)) continue;
      this.group.remove(model.group);
      model.dispose();
    }
    this.models = next;
  }

  show(id: Id, shown: SupplyShown): void {
    this.models.get(id)?.show(shown);
  }

  /** The supply under the ray, and which knob if it's on one. */
  pick(ray: THREE.Ray): SupplyHit | null {
    let best: SupplyHit | null = null;
    const hit = new THREE.Vector3();
    for (const doc of this.docs) {
      const box = new THREE.Box3(
        new THREE.Vector3(doc.x - S.x / 2, 0, doc.z - S.z / 2),
        new THREE.Vector3(doc.x + S.x / 2, S.y + 2, doc.z + FRONT + KNOB_DEPTH),
      );
      if (!ray.intersectBox(box, hit)) continue;
      const distance = hit.distanceTo(ray.origin);
      if (best && distance >= best.distance) continue;
      // What's really under the ray first, then a little room round each knob, for the front as seen from the
      // front.
      const model = this.models.get(doc.id);
      let on: SupplyHit['on'] = (model && controlUnder<SupplyKnob>(this.raycaster, ray, model.group)) ?? 'case';
      const face =
        on === 'case' && ray.direction.z < 0
          ? ray.intersectPlane(
              new THREE.Plane(new THREE.Vector3(0, 0, 1), -(doc.z + FRONT + KNOB_DEPTH * 0.6)),
              new THREE.Vector3(),
            )
          : null;
      if (face)
        for (const [name, at] of Object.entries(SUPPLY_KNOBS) as [SupplyKnob, { x: number; y: number }][])
          if (Math.hypot(face.x - (doc.x + at.x), face.y - at.y) < KNOB_R + 1) on = name;
      best = { id: doc.id, on, point: hit.clone(), distance };
    }
    return best;
  }

  /** Grows `box` to take in every supply, or just `only`. */
  expand(box: THREE.Box3, only?: SupplyDoc): void {
    for (const doc of only ? [only] : this.docs) {
      box.expandByPoint(new THREE.Vector3(doc.x - S.x / 2, 0, doc.z - S.z / 2));
      box.expandByPoint(new THREE.Vector3(doc.x + S.x / 2, S.y, doc.z + FRONT + 10));
    }
  }
}

/** A supply on its own, for the parts panel picture. */
export function supplyPreview(): THREE.Group {
  const model = new SupplyModel();
  model.place({ id: '', x: 0, z: 0, volts: 5, limit: 1 });
  model.show({ on: true, volts: 5, amps: 0.25, cc: false });
  return model.group;
}
