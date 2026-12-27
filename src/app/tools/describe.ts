// What the status bar says about what's under the pointer, and the labels drawn over the view:
// + and − on a polarised part's legs, and the names of a chip's pins.

import { logicLevel } from '../../engine/sim/chips';
import * as THREE from 'three';
import { BOARD_HEIGHT as H, describeHole, holeName, isRailStrip } from '../../engine/breadboard';
import { holeKey, type Id, type PartDoc } from '../../engine/circuit';
import { BUTTON_NAMES, MODE_NAMES } from '../../engine/meter';
import {
  formatFarads,
  formatHenries,
  formatOhms,
  type ModuleDef,
  type PartDef,
  PARTS,
  powerSideVolts,
  powerText,
  SEGMENT_NAMES,
  SEGMENT_PINS,
} from '../../engine/parts';
import { isRecorded, speedSays, waveSays, WAVE_NAMES } from '../../engine/generator';
import {
  channelOf,
  channelsOf,
  DEFAULT_TRIGGER,
  formatFrequency,
  formatTime,
  formatVolts,
  isScopeKnob,
  knobChannel,
  scopeName,
  type ScopeChannel,
} from '../../engine/scope';
import { breadboardsOf, partOfBoard } from '../../engine/desk-boards';
import { sketchOf } from '../../engine/sim/nano';
import { UNO_CORNER } from '../../engine/uno';
import type { ScreenTag } from '../../ui/tags';
import { MODULE_VIEWS } from '../../view/modules';
import type { HoleHit, ItemRef, SceneSync } from '../scene-sync';
import type { Simulation, Switching } from '../simulation';
import type { Store } from '../store';

const LEG_NAMES: Readonly<Record<string, string>> = { E: 'emitter', B: 'base', C: 'collector' };

/** What the descriptions read from. */
export interface Describing {
  readonly store: Store;
  readonly sync: SceneSync;
  readonly sim: Simulation;
  /** The trigger level a scope is using now (its own, or the middle of the signal). */
  scopeLevel(id: Id): number;
}

/** How a voltage reads to TTL logic. */
/** A pin switching faster than the screen shows: how often, and how much of the time it's high. */
export function describeSwitching(s: Switching): string {
  if (s.swing)
    return `${formatFrequency(s.hz)} wave, ${formatVolts(s.swing.low)} to ${formatVolts(s.swing.high)}`.replaceAll(
      '-',
      '−',
    );
  return `Switching, ${formatFrequency(s.hz)}, ${Math.round(s.duty * 100)} % high`;
}

export function describeVolts(v: number): string {
  if (!Number.isFinite(v)) return 'Floating';
  const level = logicLevel(v);
  return `${v.toFixed(2)} V ${level === 'between' ? 'invalid' : level}`;
}

const mA = (amps: number, digits = 1): string => `${(amps * 1000).toFixed(digits)} mA`;

/** What a part's leg in a hole is. */
export function describePin(part: PartDoc, pin: number): string {
  const def = PARTS[part.def];
  if (!def) return '';
  switch (def.kind) {
    case 'dip':
      return `${def.id} pin ${pin + 1} (${def.pinNames[pin]})`;
    case 'led':
      return `${def.title} LED ${pin === 0 ? 'anode (+)' : 'cathode (−)'}`;
    case 'resistor':
      return `${formatOhms(part.value ?? 470)} resistor`;
    case 'capacitor': {
      const leg = def.style === 'electrolytic' ? (pin === 0 ? ' + leg' : ' − leg') : '';
      return `${formatFarads(part.value ?? 1e-6)} capacitor${leg}`;
    }
    case 'inductor':
      return `${formatHenries(part.value ?? 10e-3)} inductor`;
    case 'diode':
      return `${def.title} ${pin === 0 ? 'anode' : 'cathode (band)'}`;
    case 'pot':
      return `Potentiometer ${pin === 1 ? 'wiper' : `end ${pin === 0 ? 1 : 3}`}`;
    case 'slide':
      return `Slide switch ${pin === 1 ? 'common' : `pin ${pin + 1}`}`;
    case 'pushswitch':
      return `Push switch pin ${pin + 1}${pin === 1 || pin === 4 ? ' (common)' : ''}`;
    case 'transistor':
      return `${def.title} ${LEG_NAMES[def.legs[pin]]}`;
    case 'display': {
      const s = SEGMENT_PINS.indexOf(pin + 1);
      const what = s >= 0 ? `segment ${SEGMENT_NAMES[s]}` : def.common === 'cathode' ? 'common −' : 'common +';
      return `7-segment pin ${pin + 1} (${what})`;
    }
    case 'power': {
      if (pin % 2) return 'Power module ground';
      const volts = powerSideVolts(part.state, pin < 2 ? 0 : 1);
      return volts === null ? 'Power module + (jumper off)' : `Power module +${volts} V`;
    }
    case 'button':
      return 'Push button leg';
    case 'dipswitch':
      return `DIP switch ${(pin % def.positions) + 1}`;
    case 'nano':
      return `Nano pin ${pin + 1} (${def.pinNames[pin]})`;
    case 'uno':
      return `Uno ${def.pinNames[pin]}`;
    case 'bargraph':
      return pin < def.segments
        ? `Bar graph pin ${pin + 1} (bar ${pin + 1} +)`
        : `Bar graph pin ${pin + 1} (bar ${2 * def.segments - pin} −)`;
    case 'network':
      return pin === 0 ? 'Resistor network pin 1 (common)' : `Resistor network pin ${pin + 1}`;
    case 'lcd':
      return `LCD pin ${pin + 1} (${def.pinNames[pin]})`;
    case 'pico':
      return `Pico pin ${pin + 1} (${def.pinNames[pin]})`;
    case 'esp32':
      return `ESP32 pin ${pin + 1} (${def.pinNames[pin]})`;
    case 'tft':
      return `TFT pin ${pin + 1} (${def.pinNames[pin]})`;
    case 'amp':
      return `Amplifier pin ${pin + 1} (${def.pinNames[pin]})`;
    case 'module':
      return `${def.title} pin ${pin + 1} (${def.pinNames[pin]})`;
  }
}

/** The hole or bench terminal under the pointer: where it is, what's in it, and its voltage while running. */
export function describeHoleHit(d: Describing, h: HoleHit): string[] {
  const { store, sync, sim } = d;
  const live = sim.result.live;
  if (h.terminal) {
    const v = live ? sim.result.volts(h.ref) : null;
    const meter = sync.meter(h.ref.board);
    const scope = sync.scope(h.ref.board);
    const generator = sync.generator(h.ref.board);
    const label = h.ref.hole === '-' ? '−' : h.ref.hole;
    const name = meter ? 'Multimeter' : scope ? scopeName(scope) : generator ? 'Signal generator' : 'Bench supply';
    const sw = live ? sim.switching(h.ref) : null;
    return [name, `${label} terminal`, ...(sw ? [describeSwitching(sw)] : v !== null ? [describeVolts(v)] : [])];
  }
  const fields = [describeHole(h.hole)];
  const uno = partOfBoard(store.doc, h.ref.board);
  if (uno) fields.unshift(PARTS[uno.def].title);
  else if (breadboardsOf(store.doc).length > 1) fields.unshift(`Board ${sync.boardNumber(h.board.id)}`);
  fields.push(`${sync.connectivity.members(h.ref).length} connected`);
  const occ = sync.occupancy.get(holeKey(h.ref));
  if (occ) {
    const part = occ.kind === 'part' ? store.doc.parts.find((p) => p.id === occ.id) : undefined;
    fields.push(occ.kind === 'part' ? (part ? describePin(part, occ.pin) : '') : 'Wire end');
  }
  if (live) {
    const v = sim.result.volts(h.ref);
    const sw = sim.switching(h.ref);
    if (sw) fields.push(describeSwitching(sw));
    else if (v !== null) fields.push(describeVolts(v));
  }
  return fields;
}

/** A part, wire, board or instrument under the pointer (or one of an instrument's knobs or buttons). */
export function describeItem(d: Describing, item: ItemRef): string[] {
  const { store, sync, sim } = d;
  const doc = store.doc;
  switch (item.kind) {
    case 'wire': {
      const w = doc.wires.find((x) => x.id === item.id);
      return w
        ? [`${w.color[0].toUpperCase()}${w.color.slice(1)} wire`, `${holeName(w.a.hole)} → ${holeName(w.b.hole)}`]
        : [];
    }
    case 'board': {
      const type = doc.boards.find((b) => b.id === item.id)?.type ?? 'bb830';
      const name = isRailStrip(type) ? 'Power rail' : 'Breadboard';
      return [breadboardsOf(doc).length > 1 ? `${name} ${sync.boardNumber(item.id)}` : name];
    }
    case 'supply': {
      const s = sync.supply(item.id);
      if (!s) return [];
      if (item.knob === 'volts') return ['Voltage', `${s.volts.toFixed(2)} V`];
      if (item.knob === 'limit') return ['Current limit', `${s.limit.toFixed(2)} A`];
      return ['Bench supply', `${s.volts.toFixed(2)} V`, `${s.limit.toFixed(2)} A limit`];
    }
    case 'meter': {
      const m = sync.meter(item.id);
      if (!m) return [];
      if (item.button) return [BUTTON_NAMES[item.button]];
      return [item.dial ? 'Dial' : 'Multimeter', MODE_NAMES[m.mode]];
    }
    case 'scope':
      return describeScope(d, item);
    case 'generator': {
      const g = sync.generator(item.id);
      if (!g) return [];
      const height = `${g.volts.toFixed(2)} V peak to peak`;
      switch (item.setting) {
        case 'wave':
          return ['Wave', WAVE_NAMES[g.wave]];
        case 'output':
          return ['Output', g.off ? 'Off' : 'On'];
        case 'hz':
          if (g.wave === 'live') return ['Frequency', 'Nothing to live input'];
          return isRecorded(g.wave) ? ['Speed', speedSays(g.speed)] : ['Frequency', formatFrequency(g.hz)];
        case 'volts':
          return ['Amplitude', height];
        case 'offset':
          return ['Offset', `${g.offset.toFixed(2).replace('-', '−')} V`];
      }
      return ['Signal generator', waveSays(g), g.off ? 'Off' : height];
    }
    case 'part': {
      const p = doc.parts.find((x) => x.id === item.id);
      return p ? describePart(sim, p) : [];
    }
  }
}

function describeScope(d: Describing, item: ItemRef): string[] {
  const s = d.sync.scope(item.id);
  if (!s) return [];
  const { control } = item;
  const { trigger = DEFAULT_TRIGGER, fft } = s;
  if (control && isScopeKnob(control)) {
    const name = knobChannel(s, control);
    if (name && control.startsWith('volts'))
      return [`${name} volts per division`, formatVolts(channelOf(s, name).voltsPerDiv)];
    if (name) return [`${name} position`, `${channelOf(s, name).offset} div`];
    if (control === 'time')
      return fft ? ['Frequencies up to', formatFrequency(fft.top)] : ['Time per division', formatTime(s.timebase / 10)];
    const set = trigger.level === undefined ? 'Middle of the signal' : 'Set by hand';
    return ['Trigger level', formatVolts(d.scopeLevel(item.id)), set];
  }
  // A key for one channel says which in its name.
  const [, what, n] = /^(channel|coupling|flip)(\d)$/.exec(control ?? '') ?? [];
  if (what) {
    const name = `CH${n}` as ScopeChannel;
    const { on, ac, flipped } = channelOf(s, name);
    if (what === 'channel') return [`Channel ${n}`, on ? 'On' : 'Off'];
    if (what === 'coupling') return [`${name} coupling`, ac ? 'AC' : 'DC'];
    return [`${name} upside down`, flipped ? 'Yes' : 'No'];
  }
  switch (control) {
    case 'run':
      return ['Run / stop', d.sync.scopes.runState(item.id) === 'stop' ? 'Stopped' : 'Running'];
    case 'single':
      return ['Single', 'Catch one trigger, then stop'];
    case 'auto':
      return ['Auto', 'Set up for what’s on the inputs'];
    case 'source':
      return ['Trigger on', trigger.source];
    case 'slope':
      return ['Slope', trigger.edge === 'fall' ? 'Falling' : 'Rising'];
    case 'mode':
      return ['Mode', trigger.mode === 'normal' ? 'Normal: wait for a trigger' : 'Auto: keep drawing'];
    case 'modeAuto':
      return ['Auto', 'Keep drawing without a trigger', ...(trigger.mode === 'normal' ? [] : ['On'])];
    case 'modeNormal':
      return ['Normal', 'Wait for a trigger', ...(trigger.mode === 'normal' ? ['On'] : [])];
    case 'hold':
      return trigger.level === undefined
        ? ['Trigger level', 'Middle of the signal', 'Press to hold it where it is']
        : ['Trigger level', formatVolts(trigger.level), 'Press for the middle of the signal'];
    case 'fft':
      return ['Frequencies', fft ? 'On' : 'Off', 'What a signal is made of (FFT)'];
    case 'fftSource':
      return ['Signal from', fft?.source ?? trigger.source];
    case 'fftAxis':
      return ['Across', fft?.log ? 'Logarithmic' : 'Linear'];
    case 'fftScale':
      return ['Height', fft?.volts ? 'Volts RMS' : 'dBV: 20 less is a tenth as strong'];
  }
  return [
    scopeName(s),
    fft ? `Up to ${formatFrequency(fft.top)}` : `${formatTime(s.timebase / 10)}/div`,
    ...channelsOf(s).flatMap((name) => {
      const { on, voltsPerDiv } = channelOf(s, name);
      return on ? [`${name} ${formatVolts(voltsPerDiv)}/div`] : [];
    }),
  ];
}

function describePart(sim: Simulation, p: PartDoc): string[] {
  const def = PARTS[p.def];
  if (!def) return [];
  const live = sim.result.live;
  switch (def.kind) {
    case 'dip':
      return [def.id, def.subtitle];
    case 'led': {
      const reading = sim.result.leds.get(p.id);
      return [
        `${def.title} LED`,
        `+ ${p.pins[0].hole}`,
        `− ${p.pins[1].hole}`,
        ...(live && reading ? [mA(reading.current)] : []),
      ];
    }
    case 'resistor':
      return [`${formatOhms(p.value ?? 470)} resistor`, `${p.pins[0].hole} → ${p.pins[1].hole}`];
    case 'capacitor': {
      const v = live ? sim.result.capacitors.get(p.id) : undefined;
      return [
        `${formatFarads(p.value ?? 1e-6)} ${def.style} capacitor`,
        ...(v !== undefined ? [`${v.toFixed(2)} V`] : []),
      ];
    }
    case 'inductor': {
      const amps = live ? sim.result.inductors.get(p.id) : undefined;
      return [
        `${formatHenries(p.value ?? 10e-3)} inductor`,
        `${p.pins[0].hole} → ${p.pins[1].hole}`,
        ...(amps !== undefined ? [mA(Math.abs(amps))] : []),
      ];
    }
    case 'diode':
      return [def.title, def.subtitle, `Cathode ${p.pins[1].hole}`];
    case 'pot':
      return [`${formatOhms(p.value ?? 1e6)} potentiometer`, `${Math.round((p.state ?? 500) / 10)}%`];
    case 'slide':
      return ['Slide switch', `Common to pin ${(p.state ?? 0) & 1 ? 3 : 1}`];
    case 'pushswitch':
      return ['Push switch', (p.state ?? 0) & 1 ? 'In: 2 to 3, 5 to 4' : 'Out: 2 to 1, 5 to 6'];
    case 'transistor': {
      const reading = live ? sim.result.transistors.get(p.id) : undefined;
      return [
        def.title,
        def.subtitle,
        [...def.legs].join(' '),
        ...(reading ? [`Ic ${mA(reading.collector)}`, `Ib ${mA(reading.base, 2)}`] : []),
      ];
    }
    case 'display':
      return ['7-segment display', def.subtitle];
    case 'power':
      return ['Power module', powerText(p.state)];
    case 'button':
      return ['Push button', ...(live && sim.isHeld(p.id) ? ['Held'] : [])];
    case 'dipswitch':
      return ['DIP switch', `${def.positions} positions`];
    case 'nano':
    case 'uno':
      return [def.title, p.firmware ? (p.firmwareName ?? 'Own sketch') : sketchOf(p).title];
    case 'bargraph':
      return ['LED bar graph', `${def.segments} segments`];
    case 'network':
      return [`${formatOhms(p.value ?? 1000)} resistor network`, 'Pin 1 common'];
    case 'lcd':
      return ['LCD', `${def.cols} × ${def.rows} characters`];
    case 'pico':
    case 'esp32':
      return [def.title, ...(live && sim.boardStatus(p.id) ? [sim.boardStatus(p.id)] : [])];
    case 'tft':
    case 'amp':
      return [def.title, def.subtitle, ...(live ? sim.moduleFaults(p.id).slice(0, 1) : [])];
    case 'module': {
      const says = sim.moduleSays(p.id);
      return [def.title, ...(says ? [says] : [def.subtitle])];
    }
  }
}

/** Parts whose legs have a + and a − (diodes: anode and cathode). */
export const polarised = (def: PartDef): boolean =>
  def.kind === 'led' || def.kind === 'diode' || (def.kind === 'capacitor' && def.style === 'electrolytic');

/** Short names for each pin, where a part has them. */
function pinNamesOf(def: PartDef): readonly string[] | null {
  if ('pinNames' in def) return def.pinNames;
  if (def.kind === 'transistor') return [...def.legs];
  if (def.kind === 'display') {
    return Array.from({ length: 10 }, (_, i) => {
      const s = SEGMENT_PINS.indexOf(i + 1);
      return s >= 0 ? SEGMENT_NAMES[s] : 'COM';
    });
  }
  return null;
}

/** + and − beside a polarised part's two legs, just outside them. */
export function polarityTags(def: PartDef, legs: readonly THREE.Vector3[]): ScreenTag[] {
  if (!polarised(def) || legs.length !== 2) return [];
  const [a, b] = legs;
  const out = a.clone().sub(b).setY(0);
  if (out.lengthSq() < 1e-6) out.set(-1, 0, 0);
  out.normalize().multiplyScalar(1.9);
  return [
    {
      world: a
        .clone()
        .add(out)
        .setY(H + 0.4),
      text: '+',
      kind: 'plus',
    },
    {
      world: b
        .clone()
        .sub(out)
        .setY(H + 0.4),
      text: '−',
      kind: 'minus',
    },
  ];
}

/**
 * How far out from its row of pins a module's tags go, mm, more than 0 for the front: just past the body, on the side
 * it leaves free. It reaches out over the other, or stands up at it.
 */
function clearOf(def: ModuleDef): number {
  const { rooms } = MODULE_VIEWS[def.id];
  const [back, front] = [-Math.min(...rooms.map((r) => r.z0)), Math.max(...rooms.map((r) => r.z1))];
  return front < back ? front + 2.5 : -back - 2.5;
}

/**
 * A tag on every pin of a chip (or Nano, Uno, display, transistor, LCD), running out away from its body. `facing` as from
 * `facingOf`.
 */
export function pinTags(def: PartDef, at: readonly THREE.Vector3[], facing?: number): ScreenTag[] {
  const names = pinNamesOf(def);
  if (!names) return [];
  const centre = at.reduce((c, w) => c.add(w), new THREE.Vector3()).divideScalar(at.length);
  // Two rows of pins (DIPs, the Nano, displays): out from the middle, across the rows. One row
  // (transistors): out to the near side of the desk.
  const last = def.kind === 'uno' ? UNO_CORNER : at.length > 3 ? Math.floor(at.length / 2) - 1 : at.length - 1;
  const along = at[last].clone().sub(at[0]).setY(0).normalize();
  const across = new THREE.Vector3(-along.z, 0, along.x);
  const far = def.kind === 'module' && !def.across && facing === undefined ? clearOf(def) : 1.5;
  return at.map((w, i) => {
    const out = across.clone();
    // An LCD's one row of pins: away from the screen, which reaches out over the other side.
    if (facing !== undefined && def.kind === 'module') out.set(0, 0, -Math.sign(facing));
    else if (def.kind === 'lcd' || def.kind === 'tft' || (def.kind === 'amp' && def.toward)) out.negate();
    else if (def.kind === 'amp') out.normalize();
    else if (def.kind === 'module' && !def.across) out.normalize();
    else if (at.length > 3) out.multiplyScalar(Math.sign(w.clone().sub(centre).dot(across)) || 1);
    else if (out.z < 0) out.negate();
    out.multiplyScalar(far);
    return {
      world: w
        .clone()
        .add(out)
        .setY(w.y + 0.2),
      text: names[i] ?? `${i + 1}`,
      kind: 'pin' as const,
      out,
    };
  });
}
