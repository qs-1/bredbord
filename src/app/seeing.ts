// Seeing the electricity: while it's turned on and the circuit has power, every wire is in the colour of its voltage
// with marks going along it as the current does, and every logic pin of a chip has a small light. Off, none of it is
// worked out or drawn.

import * as THREE from 'three';
import type { Id } from '../engine/circuit';
import { logicPins, markSpeed, onScale, voltScale, type VoltScale } from '../engine/electricity';
import { PARTS } from '../engine/parts';
import { logicLevel } from '../engine/sim/chips';
import { pinLightSpots } from '../view/components';
import { PinLights, type PinLevel } from '../view/pin-lights';
import { electricSample } from '../view/sample';
import type { View } from '../view/view';
import { voltColor, WireLook } from '../view/wire-look';
import type { SceneSync } from './scene-sync';
import type { InWires, Simulation, Switching } from './simulation';
import type { Store } from './store';

/** How fast the marks go: what's asked for times how fast the current has them go. */
export const PACES = { slow: 0.4, normal: 1, fast: 2.5 } as const;
export type Pace = keyof typeof PACES;
export const isPace = (s: string | null): s is Pace => s !== null && Object.hasOwn(PACES, s);

/** What's in a wire: NaN volts on nothing, and NaN amps where that can't be told. */
export interface WireReading {
  volts: number;
  amps: number;
  /** It switches faster than can be seen, so that's what they are on average. */
  average?: boolean;
  /** Too fast for the circuit to be gone through as closely: how it switches is all that's known. */
  unseen?: Switching | null;
}

/** How long the highest and lowest voltages there have been count for the scale, ms: up to twice this. */
const KEPT_MS = 8000;
/** So many colours between the ends of the scale: a voltage that only trembles keeps its own. */
const SHADES = 200;

export class Seeing {
  /** What the colours stand for just now. */
  scale: VoltScale = { low: 0, high: 5 };
  private on = false;
  private compiled = false;
  /** Whether it's what's drawn: turned on, and with something to show. */
  private shown = false;
  private pace: Pace = 'normal';
  private readonly look = new WireLook();
  private readonly pins = new PinLights();
  private readonly listeners = new Set<() => void>();
  /** The net each wire and each pin light is on, and what they were found for. */
  private wireNets: { id: Id; net: number }[] = [];
  private pinNets: number[] = [];
  private foundFor = '';
  private rails = '';
  /** The least and the most volts there have been, in the time now and the one before it. */
  private range = [Infinity, -Infinity];
  private before = [Infinity, -Infinity];
  private rangeFrom = 0;
  private last = 0;
  private readonly color = new THREE.Color();

  constructor(
    private readonly store: Store,
    private readonly sync: SceneSync,
    private readonly view: View,
    private readonly sim: Simulation,
  ) {
    view.world.add(this.pins.group);
    sim.onChange(() => this.refresh());
    sim.onFrame(() => this.frame());
    // A chip picked up takes its lights with it.
    const told = sync.onHiddenChange;
    sync.onHiddenChange = () => {
      told?.();
      this.refresh();
    };
  }

  get isOn(): boolean {
    return this.on;
  }

  /** Whether there's anything to see: it's on, and so is the power. */
  get isShown(): boolean {
    return this.shown;
  }

  /** Told whenever it's turned on or off, comes to show or stops, or its scale changes. */
  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.sim.followWires(on);
    if (on && !this.compiled) {
      // Off the page's own thread, so the desk doesn't stand still the first time.
      void Promise.resolve(this.view.precompile(electricSample())).then(() => {
        this.compiled = true;
        this.refresh();
      });
    }
    this.refresh();
    this.tell();
  }

  get markPace(): Pace {
    return this.pace;
  }

  setPace(pace: Pace): void {
    this.pace = pace;
  }

  /** What's in a wire, or null unless it's showing. */
  reading(id: Id): WireReading | null {
    const now = this.shown ? this.sim.inWires() : null;
    const wire = now && this.wireNets.find((w) => w.id === id);
    if (!wire) return null;
    const { net } = wire;
    return { volts: now.volts(net), amps: now.amps(id), average: now.switches(net), unseen: now.unseen(net) };
  }

  /** Does something with the desk as it is without this: draws a picture of a circuit to keep. */
  aside<T>(draw: () => T): T {
    if (!this.shown) return draw();
    this.draw(false);
    try {
      return draw();
    } finally {
      this.draw(true);
    }
  }

  private draw(on: boolean): void {
    this.sync.wires.see(on ? this.look : null);
    this.pins.group.visible = on;
    this.view.invalidate();
  }

  private tell(): void {
    for (const fn of this.listeners) fn();
  }

  /** Brings it up to date with the circuit, which may have been changed or switched off. */
  private refresh(): void {
    const now = this.on && this.compiled ? this.sim.inWires() : null;
    if (!!now !== this.shown) {
      this.shown = !!now;
      if (now) this.last = performance.now();
      else {
        this.pins.place([]);
        this.foundFor = this.rails = '';
      }
      this.draw(this.shown);
      if (now) this.show(now);
      this.tell();
    } else if (now) this.show(now);
  }

  /** The circuit has run on by a frame. */
  private frame(): void {
    const time = performance.now();
    const seconds = Math.min(0.1, (time - this.last) / 1000);
    this.last = time;
    if (!this.shown) return;
    if (this.sim.running) {
      const now = this.sim.inWires();
      if (now) this.show(now);
    }
    if (!this.sync.wires.hidden && this.look.move(seconds * PACES[this.pace])) this.view.invalidate();
  }

  private show(now: InWires): void {
    this.find(now);
    const wires = this.wireNets.map(({ net }) => now.volts(net));
    this.fit(
      [...now.rails],
      this.wireNets.map(({ net }) => now.voltsNow(net)),
    );
    let changed = false;
    this.wireNets.forEach(({ id, net }, k) => {
      const v = wires[k];
      const unseen = now.unseen(net);
      // As far up the scale as the share of the time it's high.
      const up = unseen ? unseen.duty : onScale(v, this.scale);
      const color = Number.isFinite(v) ? voltColor(Math.round(up * SHADES) / SHADES, this.color) : null;
      if (this.look.paint(id, color, unseen ? 0 : markSpeed(now.amps(id) || 0))) changed = true;
    });
    this.pinNets.forEach((net, i) => {
      if (this.pins.show(i, levelOf(now, net))) changed = true;
    });
    if (changed) this.view.invalidate();
  }

  /** Finds the net of every wire and logic pin again, once the circuit or where its parts are has changed. */
  private find(now: InWires): void {
    const { sync, store } = this;
    const { wires, parts } = store.doc;
    const key = [now.generation, sync.layoutVersion, sync.hiddenId, wires.length].join();
    if (key === this.foundFor) return;
    this.foundFor = key;
    this.wireNets = wires.map((w) => ({ id: w.id, net: now.netOf(w.a) }));
    this.pinNets = [];
    const spots: THREE.Vector3[] = [];
    for (const part of parts) {
      const pins = part.id === sync.hiddenId ? [] : logicPins(part);
      if (!pins.length) continue;
      const at = part.pins.map((ref) => sync.holeWorld(ref));
      if (at.some((p) => !p)) continue;
      const all = pinLightSpots(PARTS[part.def], at as THREE.Vector3[]);
      for (const n of pins) {
        this.pinNets.push(now.netOf(part.pins[n - 1]));
        spots.push(all[n - 1]);
      }
    }
    this.pins.place(spots);
    this.view.invalidate();
  }

  /** Fits the scale to what the circuit runs on, and to anything in it that has gone past that lately. */
  private fit(rails: readonly number[], wires: readonly number[]): void {
    const time = performance.now();
    // An edit can put them in another order, or make two of one, and that's no reason to start again.
    const key = [...new Set(rails)].sort().join();
    if (key !== this.rails) {
      this.rails = key;
      this.range = [Infinity, -Infinity];
      this.before = [Infinity, -Infinity];
      this.rangeFrom = time;
    } else if (time - this.rangeFrom > KEPT_MS) {
      this.before = this.range;
      this.range = [Infinity, -Infinity];
      this.rangeFrom = time;
    }
    for (const v of wires)
      if (Number.isFinite(v)) {
        if (v < this.range[0]) this.range[0] = v;
        if (v > this.range[1]) this.range[1] = v;
      }
    const scale = voltScale(
      Math.min(0, ...rails, this.range[0], this.before[0]),
      Math.max(0, ...rails, this.range[1], this.before[1]),
    );
    if (scale.low === this.scale.low && scale.high === this.scale.high) return;
    this.scale = scale;
    this.tell();
  }
}

/** What a pin's light shows of the net it's on. */
function levelOf(now: InWires, net: number): PinLevel {
  if (now.switches(net)) return 'half';
  const level = logicLevel(now.volts(net));
  return level === 'between' ? 'half' : level === 'floating' ? 'nothing' : level;
}
