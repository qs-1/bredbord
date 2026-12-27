// Keeps the 3D scene in step with the document, and answers "what's under the cursor?".

import * as THREE from 'three';
import { BOARD_HEIGHT as H, boardSpec, holeOnDesk, isUno, specOf, type Hole } from '../engine/breadboard';
import {
  occupancy,
  type BoardDoc,
  type HoleRef,
  type Id,
  type Occupant,
  type GeneratorDoc,
  type SupplyDoc,
  type MeterDoc,
  type ScopeDoc,
} from '../engine/circuit';
import { breadboardsOf } from '../engine/desk-boards';
import { Connectivity } from '../engine/netlist';
import { PARTS, type PartDef } from '../engine/parts';
import { GENERATOR_HOLES, GENERATOR_SIZE, isGeneratorTerminal } from '../engine/generator';
import { isTerminal, SUPPLY_HOLES, SUPPLY_SIZE } from '../engine/supply';
import {
  isMeterTerminal,
  type MeterButton,
  METER_BODY,
  METER_FACE_Y,
  METER_HOLES,
  METER_SCALE,
  METER_TILT,
  meterTerminalPos,
  meterToDesk,
} from '../engine/meter';
import { holesOf, isScopeTerminal, SCOPE_SIZE, type ScopeControl } from '../engine/scope';
import { InstanceBatcher, piecesBounds, type Piece } from '../view/batcher';
import { boardPiece } from '../view/board';
import { partObstacles, partPieces } from '../view/components';
import type { View } from '../view/view';
import { SupplyLayer, supplyObstacles, type SupplyKnob } from '../view/supply';
import { MeterLayer, meterObstacles } from '../view/meter';
import { ScopeLayer, scopeObstacle } from '../view/scope';
import { GeneratorLayer, generatorObstacles, type GeneratorControl } from '../view/generator';
import { DressThread } from '../view/dress-thread';
import DressWorker from '../view/dress-worker?worker&inline';
import { WireLayer, type Obstacle } from '../view/wires';
import { obstaclesMeet } from '../view/routing';
import { coveredHoles } from '../view/covered';
import { facingOf } from '../view/facing';
import { calmGlass } from '../view/instrument';
import { shadowsOn } from '../view/pose';
import type { Store } from './store';

export interface HoleHit {
  ref: HoleRef;
  hole: Hole;
  /** The board it's on; for a bench supply's terminal, a stand-in at the supply's place. */
  board: BoardDoc;
  world: THREE.Vector3;
  /** A bench supply's terminal rather than a hole in a board. */
  terminal?: boolean;
}

export interface ItemRef {
  kind: 'wire' | 'part' | 'supply' | 'meter' | 'scope' | 'generator' | 'board';
  id: Id;
  /** Where the ray hit it. */
  point?: THREE.Vector3;
  /** A bench supply's knob, if that's what's under the ray. */
  knob?: SupplyKnob;
  /** A multimeter's rotary dial. */
  dial?: boolean;
  /** One of a multimeter's push buttons. */
  button?: MeterButton;
  /** An oscilloscope's knob or button, if that's what's under the ray. */
  control?: ScopeControl;
  /** On an oscilloscope's knob: which half of it (-1 left, 1 right). */
  side?: -1 | 1;
  /** A signal generator's knob or key, if that's what's under the ray. */
  setting?: GeneratorControl;
}

interface PartEntry {
  signature: string;
  pieces: Piece[];
  bounds: THREE.Box3;
  /** Its body without the legs, for the box drawn round it when it's pointed at or selected. */
  outline: THREE.Box3;
  /** The pieces left out of `outline` (its legs), hit-tested on their own so long legs don't make a huge box. */
  legs: Piece[];
  /** Its solid pieces, which wires go round and other parts keep out of. */
  solid: Obstacle[];
  /** What it stands on, which is where pointing at it stops: the breadboard, or the desk for one that lies there. */
  floor: number;
  /**
   * The boxes it's pointed at by, if one round all of it would take in too much that isn't it (an Uno's low middle), or
   * leave out what turns on it or lies by it: a knob, a card.
   */
  boxes?: THREE.Box3[];
}

/**
 * A part's bounds without its legs: an LED's box hugs the lens, a resistor's its body. A chip keeps
 * its legs, which stick out of its sides; a part that's all legs keeps them all.
 */
function bodyPieces(pieces: readonly Piece[]): readonly Piece[] {
  const body = pieces.filter((p) => !/-(legs|leads)-/.test(`${p.key}-`) || p.key.startsWith('chip-legs'));
  return body.length ? body : pieces;
}

function outlineBounds(pieces: readonly Piece[]): THREE.Box3 {
  return piecesBounds(bodyPieces(pieces));
}

const boxOf = (o: Obstacle): THREE.Box3 =>
  new THREE.Box3(new THREE.Vector3(o.minX, o.bottom, o.minZ), new THREE.Vector3(o.maxX, o.top, o.maxZ));

/** How close (mm) the pointer has to come to a leg to point at its part. */
const LEG_REACH = 0.6;

/**
 * How far along the ray it passes within `LEG_REACH` of one of these pieces, or null if it doesn't.
 * Goes by the triangles' edges, so it's lenient enough to catch a thin leg.
 */
function nearPieces(ray: THREE.Ray, pieces: readonly Piece[]): number | null {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const onRay = new THREE.Vector3();
  const reach = LEG_REACH ** 2;
  let best: number | null = null;
  for (const p of pieces) {
    if (!p.geometry.boundingBox) p.geometry.computeBoundingBox();
    const box = p.geometry.boundingBox!.clone().applyMatrix4(p.matrix).expandByScalar(LEG_REACH);
    if (!ray.intersectsBox(box)) continue;
    const pos = p.geometry.getAttribute('position');
    const index = p.geometry.getIndex();
    const count = index ? index.count : pos.count;
    const at = (i: number, v: THREE.Vector3) =>
      v.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(p.matrix);
    for (let i = 0; i + 2 < count; i += 3) {
      at(i, a);
      at(i + 1, b);
      at(i + 2, c);
      for (const [u, v] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        if (ray.distanceSqToSegment(u, v, onRay) > reach) continue;
        const d = onRay.distanceTo(ray.origin);
        if (best === null || d < best) best = d;
      }
    }
  }
  return best;
}

export class SceneSync {
  readonly wires = new WireLayer();
  readonly supplies = new SupplyLayer();
  readonly meters = new MeterLayer();
  readonly scopes = new ScopeLayer();
  readonly generators = new GeneratorLayer();
  connectivity: Connectivity;
  occupancy: Map<string, Occupant>;
  obstacles: Obstacle[] = [];
  /** Holes under a part's body (by hole key), and the part over each: nothing can be plugged in there. */
  covered = new Map<string, Id>();
  /** Each part's solid pieces, to keep parts from being put inside each other. */
  private solids = new Map<Id, Obstacle[]>();
  /** Goes up whenever anything on the desk is drawn somewhere new. */
  layoutVersion = 0;

  private readonly batcher = new InstanceBatcher();
  private boards = new Map<Id, BoardDoc>();
  private supplyDocs = new Map<Id, SupplyDoc>();
  private meterDocs = new Map<Id, MeterDoc>();
  private scopeDocs = new Map<Id, ScopeDoc>();
  private generatorDocs = new Map<Id, GeneratorDoc>();
  private parts = new Map<Id, PartEntry>();
  private layoutSignature = '';
  /** Whether the shadows are painted for everything as it is now. */
  private shaded = false;
  /** What `covered` was last worked out from: the boards and every part where it is. */
  private coveredSignature = '';
  private pressed: ReadonlySet<Id> = new Set();
  private held: ReadonlySet<Id> = new Set();
  /** Picked up and being dragged: drawn as a preview instead. */
  private hidden: Id | null = null;
  /** Called when a part is hidden for dragging or shown again. */
  onHiddenChange: (() => void) | null = null;
  /** Called when wires have come to lie elsewhere some time after the edit that moved them. */
  onWiresSettled: (() => void) | null = null;
  private readonly surface = new THREE.Plane(new THREE.Vector3(0, 1, 0), -H);

  /** Which circuit is on the desk: the store counts them. */
  private opened = -1;
  /** In 2D the instruments that stand up lie on their backs (see pose.ts). */
  private lying = false;
  /** How far over they are, 0 to 1. */
  tipped = 0;

  constructor(
    private readonly view: View,
    private readonly store: Store,
  ) {
    this.wires.dressWith(new DressThread(() => new DressWorker()), () => {
      view.invalidateShadows();
      this.onWiresSettled?.();
    });
    view.world.add(this.batcher.group, this.wires.group);
    view.world.add(this.supplies.group, this.meters, this.scopes, this.generators.group);
    this.connectivity = new Connectivity(store.doc);
    this.occupancy = occupancy(store.doc);
    store.subscribe(() => this.sync());
    this.lying = view.is2D;
    this.tipped = this.lying ? 1 : 0;
    view.onMode((is2D) => this.lay(is2D));
    view.onTurn((tipped, done) => this.tip(tipped, done));
    this.sync();
  }

  sync(): void {
    const doc = this.store.doc;
    if (this.opened !== this.store.opened) {
      this.opened = this.store.opened;
      this.view.newCircuit();
    }
    this.boards = new Map(doc.boards.map((b) => [b.id, b]));
    this.supplyDocs = new Map((doc.supplies ?? []).map((s) => [s.id, s]));
    this.meterDocs = new Map((doc.meters ?? []).map((m) => [m.id, m]));
    this.scopeDocs = new Map((doc.scopes ?? []).map((s) => [s.id, s]));
    this.supplies.update(doc.supplies ?? []);
    if (this.meters.update(doc.meters ?? [])) this.shaded = false;
    this.scopes.update(doc.scopes ?? []);
    this.generatorDocs = new Map((doc.generators ?? []).map((g) => [g.id, g]));
    this.generators.update(doc.generators ?? []);

    const parts = new Map<Id, PartEntry>();
    const obstacles: Obstacle[] = [];
    const solids = new Map<Id, Obstacle[]>();
    // Where each part is and what it is, but not whether a button's pressed: what decides the holes it covers.
    const covering = doc.boards.map((b) => `${b.type}@${b.x},${b.z}${b.turned ? ' turned' : ''}`);
    for (const p of doc.parts) {
      const def = PARTS[p.def];
      const pins = p.pins.map((r) => this.holeWorld(r));
      if (!def || pins.some((v) => !v)) continue;
      const world = pins as THREE.Vector3[];
      const options = {
        value: p.value,
        state: p.state,
        pressed: this.pressed.has(p.id),
        held: this.held.has(p.id),
        facing: facingOf(def, p.pins, world, doc.boards),
      };
      const place = `${p.def}|${p.value ?? ''}|${p.state ?? ''}|${world.map((v) => `${v.x.toFixed(2)},${v.z.toFixed(2)}`).join(';')}`;
      covering.push(place);
      const signature = `${place}|${options.pressed}|${options.held}|${options.facing ?? ''}`;
      const old = this.parts.get(p.id);
      const entry =
        old?.signature === signature
          ? old
          : (() => {
              const pieces = partPieces(def, world, options);
              const body = bodyPieces(pieces);
              const solid = partObstacles(def, world, options);
              const bounds = piecesBounds(pieces);
              const beside = def.kind === 'module' && !!def.beside;
              const alone = def.kind === 'uno';
              // Room for what turns on it too, which isn't among its pieces.
              if (beside)
                for (const o of solid)
                  bounds
                    .expandByPoint(new THREE.Vector3(o.minX, o.bottom, o.minZ))
                    .expandByPoint(new THREE.Vector3(o.maxX, o.top, o.maxZ));
              const outline = outlineBounds(pieces);
              const boxes = solid.map(boxOf);
              return {
                signature,
                pieces,
                bounds,
                outline,
                legs: pieces.filter((p) => !body.includes(p)),
                solid,
                floor: beside || alone ? 0 : H,
                ...(alone ? { boxes } : beside ? { boxes: [outline, ...boxes] } : {}),
              };
            })();
      parts.set(p.id, entry);
      solids.set(p.id, entry.solid);
      obstacles.push(...entry.solid);
    }
    this.parts = parts;
    this.solids = solids;

    // Desk instruments are solid too. This makes a jumper or a hanging lead rise above their
    // cases instead of visually passing through them.
    for (const meter of doc.meters ?? []) {
      const box = this.meterBounds(meter.id);
      if (box) obstacles.push(...meterObstacles(box, meter.z));
    }
    // The wires on the boards are the same in 2D and 3D, laid out for the instruments standing, so there's nothing to work
    // out again (half a second for the 8-bit computer) and none of them moves. The leads go by how they really are.
    const instruments = (lying: boolean): Obstacle[] => [
      ...(doc.supplies ?? []).flatMap((s) => supplyObstacles(s, lying)),
      ...(doc.generators ?? []).flatMap((g) => generatorObstacles(g, lying)),
      ...(doc.scopes ?? []).map((s) => scopeObstacle(s, lying)),
    ];
    const inTheWay = this.lying ? [...obstacles, ...instruments(true)] : null;
    obstacles.push(...instruments(false));

    // Rebuild the instanced meshes only when a board or part actually changed.
    const shown = [...parts].filter(([id]) => id !== this.hidden).map(([, e]) => e);
    const layout = [
      ...doc.boards.map((b) => `${b.type}@${b.x},${b.z}${b.turned ? ' turned' : ''}`),
      ...(doc.supplies ?? []).map((s) => `supply@${s.x},${s.z}`),
      ...(doc.meters ?? []).map((m) => `meter@${m.x},${m.z}`),
      ...(doc.scopes ?? []).map((s) => `scope@${s.x},${s.z}`),
      ...(doc.generators ?? []).map((g) => `generator@${g.x},${g.z}`),
      ...shown.map((e) => e.signature),
    ].join('/');
    if (layout !== this.layoutSignature) {
      this.layoutSignature = layout;
      this.shaded = false;
      this.layoutVersion++;
      // An Uno is drawn as the part it is.
      const boardPieces = breadboardsOf(doc).map((b) => boardPiece(b.type, b.x, b.z, b.turned));
      this.batcher.rebuild([...boardPieces, ...shown.flatMap((e) => e.pieces)]);
    }

    this.obstacles = obstacles;
    const relaid = this.wires.update(
      doc.wires.filter((w) => w.id !== this.hidden),
      (r) => this.holeWorld(r),
      obstacles,
      doc.boards.flatMap((b) => {
        const box = this.boardBounds(b.id);
        return box ? [{ minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z }] : [];
      }),
      inTheWay ?? obstacles,
    );
    this.connectivity = new Connectivity(doc);
    this.occupancy = occupancy(doc);
    const coveredSignature = covering.join('/');
    if (coveredSignature !== this.coveredSignature) {
      this.coveredSignature = coveredSignature;
      this.covered = coveredHoles(doc, solids);
    }
    // Most edits move nothing: a name, a value, a program's own saving.
    if (this.shaded && !relaid) return this.view.invalidate();
    this.shaded = true;
    this.view.setShadowBounds(this.boardsBox());
    this.view.invalidateShadows();
  }

  /** Whether there's anything on the desk that lies down in 2D. */
  private get tips(): boolean {
    return this.supplyDocs.size + this.scopeDocs.size + this.generatorDocs.size > 0;
  }

  /** The view is off to 2D, where the instruments that stand up lie on their backs, or back to 3D. */
  private lay(lying: boolean): void {
    this.lying = lying;
    for (const layer of [this.supplies, this.scopes, this.generators]) layer.lay(lying, this.tipped);
    if (!this.tips) return this.view.turnShadows(null);
    this.shaded = false;
    // From here on everything is where it's going, but for how it's drawn.
    this.wires.startSwing();
    this.view.turnShadows(() => this.sync());
    this.shadeInstruments(false);
  }

  /** Draws the instruments this far over, with the leads to them. */
  private tip(tipped: number, done: boolean): void {
    this.tipped = tipped;
    for (const layer of [this.supplies, this.scopes, this.generators]) layer.lay(this.lying, tipped);
    calmGlass(tipped);
    if (done) {
      // Even if the last instrument has been taken away since: a swing never ended would take wires out of sight.
      this.wires.endSwing();
      this.shadeInstruments(true);
      if (this.tips) this.view.redrawLamp();
      return;
    }
    if (!this.tips) return;
    this.wires.swing(this.lying ? tipped : 1 - tipped, (r) => this.holeWorld(r, tipped));
  }

  private shadeInstruments(on: boolean): void {
    for (const models of [this.supplies.group, this.scopes, this.generators.group]) shadowsOn(models, on);
  }

  /** Where a hole or a post is: once an instrument has settled, or tipped this far. */
  holeWorld(ref: HoleRef, tipped?: number): THREE.Vector3 | null {
    const supply = this.supplyDocs.get(ref.board);
    if (supply) {
      return isTerminal(ref.hole) ? this.supplies.post(supply, ref.hole, tipped) : null;
    }
    const meter = this.meterDocs.get(ref.board);
    if (meter) {
      if (!isMeterTerminal(ref.hole)) return null;
      const p = meterTerminalPos(meter, ref.hole);
      return new THREE.Vector3(p.x, p.y, p.z);
    }
    const scope = this.scopeDocs.get(ref.board);
    if (scope) {
      return isScopeTerminal(ref.hole) ? this.scopes.post(scope, ref.hole, tipped) : null;
    }
    const generator = this.generatorDocs.get(ref.board);
    if (generator) {
      return isGeneratorTerminal(ref.hole) ? this.generators.post(generator, ref.hole, tipped) : null;
    }
    const board = this.boards.get(ref.board);
    const at = board && holeOnDesk(board, ref.hole);
    return at ? new THREE.Vector3(at.x, boardSpec(board.type).height, at.z) : null;
  }

  /** Redraws push buttons that are pressed, and marks the ones held down. */
  setPressed(pressed: ReadonlySet<Id>, held: ReadonlySet<Id> = new Set()): void {
    this.pressed = new Set(pressed);
    this.held = new Set(held);
    this.sync();
  }

  /** Whether a spot on the desk is over a breadboard. */
  overBoard(x: number, z: number): boolean {
    return breadboardsOf(this.store.doc).some((b) => {
      const s = boardSpec(b.type);
      return Math.abs(x - b.x) <= s.length / 2 && Math.abs(z - b.z) <= s.width / 2;
    });
  }

  /** Leaves a part or wire out of the scene while it's being dragged somewhere else. */
  setHidden(id: Id | null): void {
    if (id === this.hidden) return;
    this.hidden = id;
    this.sync();
    this.onHiddenChange?.();
  }

  /** The part or wire left out of the scene, if any. */
  get hiddenId(): Id | null {
    return this.hidden;
  }

  /** Whether a part or wire is left out of the scene (see setHidden). */
  isHidden(id: Id): boolean {
    return id === this.hidden;
  }

  /** The hole nearest to a point on the desk, within `reach` mm, on whichever board it's over. */
  holeNear(x: number, z: number, reach = 0.5): HoleRef | null {
    for (const board of this.store.doc.boards) {
      const hole = specOf(board).nearestHole(x - board.x, z - board.z, reach);
      if (hole) return { board: board.id, hole: hole.name };
    }
    return null;
  }

  /** The point on the board surface a ray meets. */
  surfacePoint(ray: THREE.Ray): THREE.Vector3 | null {
    return ray.intersectPlane(this.surface, new THREE.Vector3());
  }

  hole(ref: HoleRef): Hole | undefined {
    if (this.supplyDocs.has(ref.board)) return SUPPLY_HOLES.hole(ref.hole);
    if (this.meterDocs.has(ref.board)) return METER_HOLES.hole(ref.hole);
    if (this.generatorDocs.has(ref.board)) return GENERATOR_HOLES.hole(ref.hole);
    const board = this.boards.get(ref.board);
    return board && specOf(board).hole(ref.hole);
  }

  /** The row a hole is in as the board lies on the desk, counted from the back: on a turned board, a is where j was. */
  rowSeen(ref: HoleRef): number | undefined {
    const board = this.boards.get(ref.board);
    return board ? holeOnDesk(board, ref.hole)?.row : this.hole(ref)?.row;
  }

  /** A part's placement in the world (its pieces share it). */
  partMatrix(id: Id): THREE.Matrix4 | undefined {
    return this.parts.get(id)?.pieces[0]?.matrix;
  }

  supply(id: Id): SupplyDoc | undefined {
    return this.supplyDocs.get(id);
  }

  supplyBounds(id: Id): THREE.Box3 | undefined {
    const supply = this.supplyDocs.get(id);
    if (!supply) return undefined;
    const box = new THREE.Box3();
    this.supplies.expand(box, supply, this.tipped);
    return box;
  }

  meter(id: Id): MeterDoc | undefined {
    return this.meterDocs.get(id);
  }

  scope(id: Id): ScopeDoc | undefined {
    return this.scopeDocs.get(id);
  }

  meterBounds(id: Id): THREE.Box3 | undefined {
    const meter = this.meterDocs.get(id);
    if (!meter) return undefined;
    const box = new THREE.Box3();
    this.meters.expand(box, id);
    return box;
  }

  generator(id: Id): GeneratorDoc | undefined {
    return this.generatorDocs.get(id);
  }

  generatorBounds(id: Id): THREE.Box3 | undefined {
    const generator = this.generatorDocs.get(id);
    if (!generator) return undefined;
    const box = new THREE.Box3();
    this.generators.expand(box, generator, this.tipped);
    return box;
  }

  scopeBounds(id: Id): THREE.Box3 | undefined {
    const scope = this.scopeDocs.get(id);
    if (!scope) return undefined;
    const box = new THREE.Box3();
    this.scopes.expand(box, id, this.tipped);
    return box;
  }

  /**
   * The front of a bench instrument, for looking straight at it: where its face is, which way it
   * looks, and how big it is. Those that stand up are seen from a little above their fronts;
   * the meter, propped up on the desk, from square on to its tilted face.
   */
  instrumentFace(id: Id): { center: THREE.Vector3; normal: THREE.Vector3; width: number; height: number } | undefined {
    const box = this.supplyDocs.get(id) ?? this.scopeDocs.get(id) ?? this.generatorDocs.get(id);
    if (box) {
      const size = this.supplyDocs.has(id) ? SUPPLY_SIZE : this.scopeDocs.has(id) ? SCOPE_SIZE : GENERATOR_SIZE;
      const up = THREE.MathUtils.degToRad(12);
      return {
        center: new THREE.Vector3(box.x, size.y / 2, box.z + size.z / 2),
        normal: new THREE.Vector3(0, Math.sin(up), Math.cos(up)),
        width: size.x,
        height: size.y,
      };
    }
    const meter = this.meterDocs.get(id);
    if (!meter) return undefined;
    const face = meterToDesk(0, METER_FACE_Y, 0);
    return {
      center: new THREE.Vector3(meter.x + face.x * METER_SCALE, face.y * METER_SCALE, meter.z + face.z * METER_SCALE),
      normal: new THREE.Vector3(0, Math.cos(METER_TILT), Math.sin(METER_TILT)),
      width: METER_BODY.x * METER_SCALE,
      height: METER_BODY.z * METER_SCALE,
    };
  }

  /** A bench supply's terminal near the ray, if any. */
  pickTerminal(ray: THREE.Ray): HoleHit | null {
    // Put the mutable candidate behind an object. TypeScript's control-flow analysis
    // does not follow assignments made from the nested `consider` callback.
    const candidate: { value: { hit: HoleHit; distance: number } | null } = { value: null };
    const consider = (id: Id, x: number, z: number, holes: readonly Hole[]) => {
      for (const hole of holes) {
        const ref = { board: id, hole: hole.name };
        const world = this.holeWorld(ref)!;
        if (ray.distanceSqToPoint(world) > 5.5 ** 2) continue;
        const distance = ray.origin.distanceTo(world);
        if (candidate.value && distance >= candidate.value.distance) continue;
        candidate.value = { hit: { ref, hole, board: { id, type: 'bb830', x, z }, world, terminal: true }, distance };
      }
    };
    for (const supply of this.supplyDocs.values()) consider(supply.id, supply.x, supply.z, SUPPLY_HOLES.holes);
    for (const meter of this.meterDocs.values()) consider(meter.id, meter.x, meter.z, METER_HOLES.holes);
    for (const scope of this.scopeDocs.values()) consider(scope.id, scope.x, scope.z, holesOf(scope).holes);
    for (const g of this.generatorDocs.values()) consider(g.id, g.x, g.z, GENERATOR_HOLES.holes);
    return candidate.value?.hit ?? null;
  }

  boardNumber(id: Id): number {
    return breadboardsOf(this.store.doc).findIndex((b) => b.id === id) + 1;
  }

  /** The part (other than those in `ignore`) that a part `def` with its legs at `world` would sit inside of, if any. */
  bodyClash(
    def: PartDef,
    world: readonly THREE.Vector3[],
    options: { value?: number; facing?: number },
    ignore: ReadonlySet<Id>,
  ): Id | null {
    const mine = partObstacles(def, world as THREE.Vector3[], options);
    for (const [id, solid] of this.solids) {
      if (ignore.has(id)) continue;
      if (mine.some((a) => solid.some((b) => obstaclesMeet(a, b)))) return id;
    }
    return null;
  }

  partBounds(id: Id): THREE.Box3 | undefined {
    return this.parts.get(id)?.bounds.clone();
  }

  /** A part's body, legs left out (they show where it plugs in well enough), for the box drawn round it. */
  partOutline(id: Id): THREE.Box3 | undefined {
    return this.parts.get(id)?.outline.clone();
  }

  /** How high what a part stands on is: the breadboard's surface, or the desk's for one lying there. */
  partFloor(id: Id): number {
    return this.parts.get(id)?.floor ?? H;
  }

  /** The hole nearest to where the ray meets the board surface, or the tops of an Uno's sockets. */
  pickHole(ray: THREE.Ray, reach = 1.4): HoleHit | null {
    const p = ray.intersectPlane(this.surface, new THREE.Vector3());
    for (const board of this.store.doc.boards) {
      if (!isUno(board.type)) continue;
      const spec = specOf(board);
      const at = ray.intersectPlane(new THREE.Plane(this.surface.normal, -spec.height), new THREE.Vector3());
      const hole = at && spec.nearestHole(at.x - board.x, at.z - board.z, reach);
      if (hole)
        return {
          ref: { board: board.id, hole: hole.name },
          hole,
          board,
          world: new THREE.Vector3(board.x + hole.x, spec.height, board.z + hole.z),
        };
    }
    if (!p) return null;
    for (const board of this.store.doc.boards) {
      if (isUno(board.type)) continue;
      const spec = specOf(board);
      const lx = p.x - board.x;
      const lz = p.z - board.z;
      if (Math.abs(lx) > spec.length / 2 || Math.abs(lz) > spec.width / 2) continue;
      const hole = spec.nearestHole(lx, lz, reach);
      if (!hole) return null;
      return {
        ref: { board: board.id, hole: hole.name },
        hole,
        board,
        world: new THREE.Vector3(board.x + hole.x, H, board.z + hole.z),
      };
    }
    return null;
  }

  /** The wire or part under the ray, nearest first. Parts are hit-tested by their bounding boxes. */
  pickItem(ray: THREE.Ray): ItemRef | null {
    let best: { item: ItemRef; distance: number } | null = null;
    const hit = new THREE.Vector3();
    for (const [id, e] of this.parts) {
      if (id === this.hidden) continue;
      const box = e.bounds.clone().expandByScalar(LEG_REACH);
      box.min.y = Math.max(box.min.y, e.floor);
      if (!ray.intersectsBox(box)) continue;
      // The whole box, legs and all, can be far bigger than the part (long legs run off at an angle):
      // only its body's box or the legs themselves count.
      const body = e.outline.clone();
      body.min.y = Math.max(body.min.y, e.floor);
      let distance: number | null = null;
      for (const box of e.boxes ?? [body]) {
        const far = ray.intersectBox(box, hit) ? hit.distanceTo(ray.origin) : Infinity;
        if (far < (distance ?? Infinity)) distance = far;
      }
      const leg = nearPieces(ray, e.legs);
      if (leg !== null && (distance === null || leg < distance)) distance = leg;
      if (distance === null) continue;
      if (!best || distance < best.distance)
        best = { item: { kind: 'part', id, point: ray.at(distance, new THREE.Vector3()) }, distance };
    }
    const supply = this.supplies.pick(ray);
    if (supply && (!best || supply.distance < best.distance)) {
      best = {
        item: {
          kind: 'supply',
          id: supply.id,
          point: supply.point,
          knob: supply.on === 'case' ? undefined : supply.on,
        },
        distance: supply.distance,
      };
    }
    const meter = this.meters.pick(ray);
    if (meter && (!best || meter.distance < best.distance)) {
      best = {
        item: {
          kind: 'meter',
          id: meter.id,
          point: meter.point,
          dial: meter.dial,
          ...(meter.button ? { button: meter.button } : {}),
        },
        distance: meter.distance,
      };
    }
    const scope = this.scopes.pick(ray);
    if (scope && (!best || scope.distance < best.distance)) {
      best = {
        item: {
          kind: 'scope',
          id: scope.id,
          point: scope.point,
          ...(scope.control ? { control: scope.control } : {}),
          ...(scope.side ? { side: scope.side } : {}),
        },
        distance: scope.distance,
      };
    }
    const generator = this.generators.pick(ray);
    if (generator && (!best || generator.distance < best.distance)) {
      const { id, point, control } = generator;
      best = { item: { kind: 'generator', id, point, setting: control }, distance: generator.distance };
    }
    const wire = this.wires.pick(ray);
    if (wire && (!best || wire.distance < best.distance))
      return { kind: 'wire', id: wire.id, point: ray.at(wire.distance, new THREE.Vector3()) };
    if (best) return best.item;
    // Nothing on it: the board itself.
    for (const b of breadboardsOf(this.store.doc)) {
      const box = this.boardBounds(b.id);
      if (box && ray.intersectBox(box, hit)) return { kind: 'board', id: b.id, point: hit.clone() };
    }
    return null;
  }

  boardBounds(id: Id): THREE.Box3 | undefined {
    const b = this.store.doc.boards.find((x) => x.id === id);
    if (!b) return undefined;
    const s = boardSpec(b.type);
    return new THREE.Box3(
      new THREE.Vector3(b.x - s.length / 2, 0, b.z - s.width / 2),
      new THREE.Vector3(b.x + s.length / 2, s.height, b.z + s.width / 2),
    );
  }

  /**
   * Everything on the desk: boards, plus parts that hang off them (like a power module), as tall as
   * they stand, so that framing keeps a power jack or a tall capacitor in view.
   */
  boardsBox(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const b of this.store.doc.boards) {
      const s = boardSpec(b.type);
      box.expandByPoint(new THREE.Vector3(b.x - s.length / 2, 0, b.z - s.width / 2));
      box.expandByPoint(new THREE.Vector3(b.x + s.length / 2, s.height, b.z + s.width / 2));
    }
    this.supplies.expand(box);
    this.meters.expand(box);
    this.scopes.expand(box);
    this.generators.expand(box);
    for (const e of this.parts.values()) {
      box.expandByPoint(new THREE.Vector3(e.bounds.min.x, 0, e.bounds.min.z));
      box.expandByPoint(new THREE.Vector3(e.bounds.max.x, Math.max(H, e.bounds.max.y), e.bounds.max.z));
    }
    return box;
  }
}
