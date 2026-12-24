// Reading a saved circuit: from this browser's autosave, a file, and later a shared link. Older
// versions are brought up to date; anything that doesn't make sense (a part this app doesn't know,
// a wire into a hole that isn't there) is left out with a note, rather than breaking the workbench.
//
// A circuit may come from a newer version of the app than this one (another device, another tab). A
// field this version doesn't know stays where it was, so saving writes it back. What can't be kept
// that way makes the result not `whole`: saving it over the original would lose something, so My
// circuits keeps changes to it as a copy (app/desk-keeper.ts).

import { isBoard } from './boards';
import { boardSpec, canTurn, isBoardType, type BoardType } from './breadboard';
import {
  NOTE_MAX,
  NOTE_REACH,
  NOTES_MAX,
  SOURCE_MAX,
  WIRE_COLORS,
  type BoardDoc,
  type CircuitDoc,
  type GeneratorDoc,
  type DeskPoint,
  type HoleRef,
  type MeterDoc,
  type NoteDoc,
  type PartDoc,
  type ProbeDoc,
  type ScopeDoc,
  type SupplyDoc,
  type WireDoc,
} from './circuit';
import { PARTS, pinCount } from './parts';
import { GENERATOR_HOLES, GENERATOR_USUAL, WAVES, withinReach } from './generator';
import { OWN_LENGTH } from './sounds';
import { SUPPLY_HOLES, SUPPLY_MAX_AMPS, SUPPLY_MAX_VOLTS, SUPPLY_MIN_AMPS } from './supply';
import { isMeterMode, METER_HOLES } from './meter';
import {
  isScopeTimebase,
  isScopeVoltsPerDiv,
  nearestStep,
  SCOPE_HOLES,
  SCOPE_TIMEBASES,
  SCOPE_VOLTS_PER_DIV,
  type ScopeTrigger,
} from './scope';

/** The version this app writes. */
export const DOC_VERSION = 1;

/**
 * Upgrades, by the version they upgrade from: each turns a document of that version into one of the
 * next, in place. A change to the format adds one here and bumps DOC_VERSION.
 */
const UPGRADES: Record<number, (doc: Record<string, unknown>) => void> = {};

/**
 * `notes` say what was left out. `whole` is false when the document here holds less than the one it was
 * read from (something in the notes, or a word this version doesn't know read as another).
 */
export type ReadResult = { doc: CircuitDoc; notes: string[]; whole: boolean } | { error: string };

const EDGES = ['rise', 'fall', 'any'] as const;

type Loose = Record<string, unknown>;
const isObject = (x: unknown): x is Loose => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isId = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64;
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** The longest a sound of your own can be as it's saved. */
const SOUND_MAX = 4 * Math.ceil(OWN_LENGTH / 3);
/**
 * The most of each thing a circuit can hold, far past anything built by hand (Ben's whole 8-bit
 * computer is 14 boards, ~300 parts and ~730 wires), so a broken or hostile file can't swamp the app.
 */
const MAX = { boards: 1000, parts: 10000, wires: 20000, probes: 100, instruments: 100, bends: 200 } as const;
/** A desk position, in mm from the middle: anything beyond 100 m is nonsense. */
const isPlace = (x: unknown): x is number => isNumber(x) && Math.abs(x) <= 100_000;
/** Base64 for at most 64 KB (the biggest EEPROM and the Nano's flash are 32 KB). */
const isImage = (x: unknown): x is string => typeof x === 'string' && x.length <= 90_000;
/** Ohms, farads and henries a part can have; outside these the solver would divide by nothing or overflow. */
const OHMS: readonly [number, number] = [0.001, 1e12];
const FARADS: readonly [number, number] = [1e-15, 100];
const HENRIES: readonly [number, number] = [1e-9, 1e4];
/** Hertz and baud: any more and there would be nothing but its ticks to work out. */
const SPEEDS: readonly [number, number] = [1, 1e8];
const plural = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;

// The fields this version knows, by what they're on. Written as records so the compiler asks for a new
// field here too: one missing would be taken for a newer version's and pass unchecked.
type Fields<T> = Record<keyof Required<T>, true>;
const KNOWN = {
  doc: {
    version: true,
    name: true,
    boards: true,
    wires: true,
    parts: true,
    probes: true,
    notes: true,
    supplies: true,
    meters: true,
    scopes: true,
    generators: true,
    nextId: true,
  } satisfies Fields<CircuitDoc>,
  board: { id: true, type: true, x: true, z: true, on: true, turned: true } satisfies Fields<BoardDoc>,
  wire: { id: true, a: true, b: true, color: true, points: true } satisfies Fields<WireDoc>,
  part: {
    id: true,
    def: true,
    pins: true,
    value: true,
    state: true,
    data: true,
    initialMemory: true,
    firmware: true,
    eeprom: true,
    firmwareName: true,
    source: true,
    around: true,
    unplugged: true,
  } satisfies Fields<PartDoc>,
  supply: { id: true, x: true, z: true, volts: true, limit: true, off: true } satisfies Fields<SupplyDoc>,
  meter: { id: true, x: true, z: true, mode: true } satisfies Fields<MeterDoc>,
  scope: {
    id: true,
    x: true,
    z: true,
    timebase: true,
    voltsPerDiv: true,
    voltsPerDiv2: true,
    offset1: true,
    offset2: true,
    off1: true,
    off2: true,
    ac1: true,
    ac2: true,
    trigger: true,
  } satisfies Fields<ScopeDoc>,
  generator: {
    id: true,
    x: true,
    z: true,
    wave: true,
    hz: true,
    volts: true,
    offset: true,
    off: true,
    speed: true,
    sound: true,
    soundName: true,
  } satisfies Fields<GeneratorDoc>,
  probe: { id: true, at: true, break: true } satisfies Fields<ProbeDoc>,
  note: { id: true, at: true, text: true, off: true } satisfies Fields<NoteDoc>,
};

/** Copies onto `to` the fields of `from` this version doesn't know: a newer one put them there. */
function carryOver<T extends object>(to: T, from: Loose, known: object): T {
  for (const k of Object.keys(from)) if (!Object.hasOwn(known, k) && k !== '__proto__') (to as Loose)[k] = from[k];
  return to;
}

/** A saved scope's settings, each put back on one of its knob's steps; anything unreadable is left at its default. */
function readScope(s: Loose, id: string, x: number, z: number): ScopeDoc {
  const out: ScopeDoc = {
    id,
    x,
    z,
    timebase: isScopeTimebase(s.timebase) ? nearestStep(SCOPE_TIMEBASES, s.timebase) : 0.1,
    voltsPerDiv: isScopeVoltsPerDiv(s.voltsPerDiv) ? nearestStep(SCOPE_VOLTS_PER_DIV, s.voltsPerDiv) : 2,
  };
  if (isScopeVoltsPerDiv(s.voltsPerDiv2)) out.voltsPerDiv2 = nearestStep(SCOPE_VOLTS_PER_DIV, s.voltsPerDiv2);
  for (const k of ['offset1', 'offset2'] as const)
    if (isNumber(s[k]) && s[k] !== 0) out[k] = Math.max(-4, Math.min(4, s[k]));
  for (const k of ['off1', 'off2', 'ac1', 'ac2'] as const) if (s[k] === true) out[k] = true;
  const t = s.trigger;
  if (isObject(t)) {
    const trigger: ScopeTrigger = {
      source: t.source === 'CH2' ? 'CH2' : 'CH1',
      edge: t.edge === 'fall' ? 'fall' : 'rise',
      mode: t.mode === 'normal' || t.mode === 'single' ? t.mode : 'auto',
    };
    if (isNumber(t.level)) trigger.level = clamp(t.level, -100, 100);
    out.trigger = trigger;
  }
  return out;
}

/** Reads a document from parsed JSON: upgraded, checked and tidied, or why it can't be used. */
export function readDoc(raw: unknown): ReadResult {
  if (!isObject(raw) || !isNumber(raw.version) || !Array.isArray(raw.boards))
    return { error: 'That isn’t a saved circuit' };
  if (raw.version > DOC_VERSION) return { error: 'Saved by a newer version. Reload the page to update' };
  const doc = structuredClone(raw);
  for (let v = doc.version as number; v < DOC_VERSION; v++) {
    const upgrade = UPGRADES[v];
    if (!upgrade) return { error: `Circuits saved by version ${v} can’t be opened any more` };
    upgrade(doc);
    doc.version = v + 1;
  }

  const dropped = { parts: 0, wires: 0, other: 0 };
  let cutCode = false;
  /** Something was read as other than what it said, without being left out. */
  let misread = false;
  /** A word from a list this version knows, or not: one it doesn't is a newer version's. */
  const knows = (x: unknown, words: readonly string[]): boolean => {
    const known = words.includes(x as string);
    if (!known && typeof x === 'string') misread = true;
    return known;
  };
  const ids = new Set<string>();
  /** The first `max` items of a list; any past that are counted under `what` and left out. */
  const upTo = (x: unknown, max: number, what: keyof typeof dropped): unknown[] => {
    const all = list(x);
    dropped[what] += Math.max(0, all.length - max);
    return all.slice(0, max);
  };
  const fresh = (id: unknown): id is string => isId(id) && !ids.has(id) && !!ids.add(id);

  const boards: BoardDoc[] = [];
  for (const b of upTo(doc.boards, MAX.boards, 'other')) {
    // The old separate no-rails board is now a BB830's body: same holes, same places.
    if (isObject(b) && b.type === 'bb830-bare') b.type = 'core-bb830';
    // So is the old power rail on its own, full length or half: a BB830's or BB400's rail, hole 1 where it was.
    if (isObject(b) && (b.type === 'rail' || b.type === 'rail-25') && isNumber(b.x) && isNumber(b.z)) {
      const to = b.type === 'rail' ? 'strip-bb830-top' : 'strip-bb400-top';
      const was = boardSpec(b.type).hole('T+1')!;
      const now = boardSpec(to).hole('T+1')!;
      b.x = b.x + was.x - now.x;
      b.z = b.z + was.z - now.z;
      b.type = to;
    }
    if (isObject(b) && fresh(b.id) && typeof b.type === 'string' && isBoardType(b.type) && isPlace(b.x) && isPlace(b.z))
      boards.push(
        carryOver<BoardDoc>(
          {
            id: b.id,
            type: b.type as BoardType,
            x: b.x,
            z: b.z,
            ...(isId(b.on) ? { on: b.on } : {}),
            ...(b.turned === true && canTurn(b.type) ? { turned: true } : {}),
          },
          b,
          KNOWN.board,
        ),
      );
    else dropped.other++;
  }
  // A rail clipped to a board that isn't there is just a rail.
  for (const b of boards) if (b.on && !boards.some((o) => o.id === b.on && o.id !== b.id)) delete b.on;
  const supplies: SupplyDoc[] = [];
  for (const s of upTo(doc.supplies, MAX.instruments, 'other')) {
    if (isObject(s) && fresh(s.id) && isPlace(s.x) && isPlace(s.z)) {
      supplies.push(
        carryOver<SupplyDoc>(
          {
            id: s.id,
            x: s.x,
            z: s.z,
            volts: clamp(isNumber(s.volts) ? s.volts : 5, 0, SUPPLY_MAX_VOLTS),
            limit: clamp(isNumber(s.limit) ? s.limit : 1, SUPPLY_MIN_AMPS, SUPPLY_MAX_AMPS),
            ...(s.off === true ? { off: true } : {}),
          },
          s,
          KNOWN.supply,
        ),
      );
    } else dropped.other++;
  }
  const meters: MeterDoc[] = [];
  for (const m of upTo(doc.meters, MAX.instruments, 'other')) {
    if (isObject(m) && fresh(m.id) && isPlace(m.x) && isPlace(m.z)) {
      const mode = isMeterMode(m.mode) ? m.mode : 'dcv';
      if (typeof m.mode === 'string' && m.mode !== mode) misread = true;
      meters.push(carryOver<MeterDoc>({ id: m.id, x: m.x, z: m.z, mode }, m, KNOWN.meter));
    } else dropped.other++;
  }
  const scopes: ScopeDoc[] = [];
  for (const s of upTo(doc.scopes, MAX.instruments, 'other')) {
    if (isObject(s) && fresh(s.id) && isPlace(s.x) && isPlace(s.z)) {
      scopes.push(carryOver(readScope(s, s.id, s.x, s.z), s, KNOWN.scope));
      const t = isObject(s.trigger) ? s.trigger : {};
      knows(t.source, ['CH1', 'CH2']);
      knows(t.edge, ['rise', 'fall']);
      knows(t.mode, ['auto', 'normal', 'single']);
    } else dropped.other++;
  }
  const generators: GeneratorDoc[] = [];
  for (const g of upTo(doc.generators, MAX.instruments, 'other')) {
    if (isObject(g) && fresh(g.id) && isPlace(g.x) && isPlace(g.z)) {
      const { wave: usual, ...set } = GENERATOR_USUAL;
      const wave = WAVES.find((w) => w === g.wave) ?? usual;
      knows(g.wave, WAVES);
      const number = (key: 'hz' | 'volts' | 'offset'): number => {
        const v = g[key];
        return isNumber(v) ? v : set[key];
      };
      const read = {
        id: g.id,
        x: g.x,
        z: g.z,
        wave,
        hz: number('hz'),
        volts: number('volts'),
        offset: number('offset'),
        ...(isNumber(g.speed) ? { speed: g.speed } : {}),
        ...(typeof g.sound === 'string' && g.sound.length <= SOUND_MAX ? { sound: g.sound } : {}),
        ...(typeof g.soundName === 'string' ? { soundName: g.soundName.slice(0, 200) } : {}),
      };
      generators.push(
        carryOver<GeneratorDoc>(withinReach({ ...read, ...(g.off === true ? { off: true } : {}) }), g, KNOWN.generator),
      );
    } else dropped.other++;
  }

  // A hole is real if its board (or bench supply) is here and has a hole by that name.
  const boardTypes = new Map(boards.map((b) => [b.id, b.type]));
  const supplyIds = new Set(supplies.map((s) => s.id));
  const meterIds = new Set(meters.map((m) => m.id));
  const scopeIds = new Set(scopes.map((s) => s.id));
  const generatorIds = new Set(generators.map((g) => g.id));
  const hole = (r: unknown): HoleRef | null => {
    if (!isObject(r) || typeof r.board !== 'string' || typeof r.hole !== 'string') return null;
    const type = boardTypes.get(r.board);
    const real = type
      ? !!boardSpec(type).hole(r.hole)
      : supplyIds.has(r.board)
        ? !!SUPPLY_HOLES.hole(r.hole)
        : meterIds.has(r.board)
          ? !!METER_HOLES.hole(r.hole)
          : scopeIds.has(r.board)
            ? !!SCOPE_HOLES.hole(r.hole)
            : generatorIds.has(r.board) && !!GENERATOR_HOLES.hole(r.hole);
    return real ? { board: r.board, hole: r.hole } : null;
  };
  const holes = (refs: unknown): HoleRef[] | null => {
    const out = list(refs).map(hole);
    return out.every((r): r is HoleRef => r !== null) ? out : null;
  };

  const parts: PartDoc[] = [];
  for (const p of upTo(doc.parts, MAX.parts, 'parts')) {
    const def = isObject(p) && typeof p.def === 'string' ? PARTS[p.def] : undefined;
    const pins = isObject(p) ? holes(p.pins) : null;
    if (!isObject(p) || !def || !pins || pins.length !== pinCount(def) || !fresh(p.id)) {
      dropped.parts++;
      continue;
    }
    const part: PartDoc = { id: p.id, def: def.id, pins };
    if (isNumber(p.value)) {
      // A resistance, capacitance, inductance or speed of nothing (or less) would break the solver: such a part gets its default.
      const range =
        def.kind === 'resistor' || def.kind === 'pot' || def.kind === 'network'
          ? OHMS
          : def.kind === 'capacitor'
            ? FARADS
            : def.kind === 'inductor'
              ? HENRIES
              : def.kind === 'module' && def.speed
                ? SPEEDS
                : null;
      if (!range) part.value = p.value;
      else if (p.value > 0) part.value = clamp(p.value, range[0], range[1]);
    }
    if (isNumber(p.state)) part.state = p.state;
    for (const field of ['data', 'initialMemory', 'firmware', 'eeprom'] as const) {
      const image = p[field];
      if (isImage(image)) part[field] = image;
      else if (typeof image === 'string') misread = true;
    }
    if (typeof p.firmwareName === 'string') part.firmwareName = p.firmwareName.slice(0, 200);
    if (typeof p.source === 'string') {
      part.source = p.source.slice(0, SOURCE_MAX);
      cutCode ||= p.source.length > SOURCE_MAX;
    }
    if (isObject(p.around)) {
      const around: Record<string, number> = {};
      // One this version doesn't know is a newer one's: kept as it is.
      const senses = def.kind === 'module' ? (def.senses ?? []) : [];
      for (const [name, value] of Object.entries(p.around).slice(0, 32)) {
        const sense = senses.find((s) => s.key === name);
        if (isNumber(value) && name !== '__proto__') around[name] = sense ? clamp(value, sense.min, sense.max) : value;
      }
      if (Object.keys(around).length) part.around = around;
    }
    if (p.unplugged === true && isBoard(def.kind)) part.unplugged = true;
    parts.push(carryOver(part, p, KNOWN.part));
  }

  const wires: WireDoc[] = [];
  for (const w of upTo(doc.wires, MAX.wires, 'wires')) {
    const ends = isObject(w) ? [hole(w.a), hole(w.b)] : [];
    if (!isObject(w) || !ends[0] || !ends[1] || !fresh(w.id)) {
      dropped.wires++;
      continue;
    }
    const wire: WireDoc = {
      id: w.id,
      a: ends[0],
      b: ends[1],
      color: knows(w.color, WIRE_COLORS) ? (w.color as WireDoc['color']) : 'red',
    };
    const points = list(w.points)
      .slice(0, MAX.bends)
      .filter((p): p is DeskPoint => isObject(p) && isPlace(p.x) && isPlace(p.z));
    if (points.length) wire.points = points.map((p) => ({ x: p.x, z: p.z }));
    wires.push(carryOver(wire, w, KNOWN.wire));
  }

  const probes: ProbeDoc[] = [];
  for (const p of upTo(doc.probes, MAX.probes, 'other')) {
    const at = isObject(p) ? hole(p.at) : null;
    if (!isObject(p) || !at || !fresh(p.id)) {
      dropped.other++;
      continue;
    }
    const probe: ProbeDoc = { id: p.id, at };
    if (knows(p.break, EDGES)) probe.break = p.break as ProbeDoc['break'];
    probes.push(carryOver(probe, p, KNOWN.probe));
  }

  const labels: NoteDoc[] = [];
  for (const n of upTo(doc.notes, NOTES_MAX, 'other')) {
    const at = isObject(n) ? hole(n.at) : null;
    if (!isObject(n) || !at || typeof n.text !== 'string' || !fresh(n.id)) {
      dropped.other++;
      continue;
    }
    const text = n.text.trim().slice(0, NOTE_MAX);
    if (!text) continue;
    const note: NoteDoc = { id: n.id, at, text };
    const off = n.off;
    if (Array.isArray(off) && off.length === 2 && off.every((v) => isNumber(v) && Math.abs(v) <= NOTE_REACH))
      note.off = [off[0], off[1]];
    labels.push(carryOver(note, n, KNOWN.note));
  }

  // New ids carry on past every id in use, whatever the saved counter says. A number too big to count on from
  // would give everything new the same one.
  const counts = (n: number): boolean => n < 2 ** 52;
  let next = isNumber(doc.nextId) && counts(doc.nextId) ? Math.floor(doc.nextId) : 1;
  for (const id of ids) {
    const n = Number(/\d+$/.exec(id)?.[0]);
    if (n >= next && counts(n)) next = n + 1;
  }

  const out: CircuitDoc = { version: DOC_VERSION, boards, wires, parts, nextId: Math.max(1, next) };
  if (typeof doc.name === 'string') out.name = doc.name.slice(0, 200);
  if (probes.length) out.probes = probes;
  if (labels.length) out.notes = labels;
  if (supplies.length) out.supplies = supplies;
  if (meters.length) out.meters = meters;
  if (scopes.length) out.scopes = scopes;
  if (generators.length) out.generators = generators;
  carryOver(out, doc, KNOWN.doc);

  const notes: string[] = [];
  if (dropped.parts) notes.push(`Skipped ${plural(dropped.parts, 'unknown or misplaced part')}`);
  if (dropped.wires) notes.push(`Skipped ${plural(dropped.wires, 'wire')} to missing holes`);
  if (dropped.other) notes.push(`Skipped ${plural(dropped.other, 'invalid item')}`);
  if (cutCode) notes.push(`Cut code longer than ${SOURCE_MAX.toLocaleString('en')} characters`);
  return { doc: out, notes, whole: !notes.length && !misread };
}
