// Keeps the circuit running: rebuilds it whenever the board, the power, a button, a switch or a knob
// changes, runs it in real time while anything in it moves by itself (a 555 ticking, a capacitor
// charging), and lights up LEDs and displays to match.

import * as THREE from 'three';
import type { Edge, HoleRef, Id, MeterDoc, PartDoc, ProbeDoc, WireDoc } from '../engine/circuit';
import { aroundOf, PARTS, withPowerJumper, type PowerSide } from '../engine/parts';
import type { ModuleState } from '../engine/sim/modules';
import { setWallClock } from '../engine/sim/modules/ds3231';
import { setRun } from '../engine/sim/open-pin';
import type { Cpu65 } from '../engine/sim/cpu65';
import { soundSince, type Sounding } from '../engine/sim/sound';
import { ownUf2, PICO_GPIO_PIN, setOwnUf2, setPicoLead } from '../engine/sim/pico/chip';
import type { PicoProgram } from '../engine/sim/pico/program';
import { wiringFaults, type PicoWiring } from '../engine/sim/pico/wiring';
import { Checker, Hints } from '../engine/check';
import { LOGIC_HIGH, LOGIC_LOW } from '../engine/sim/chips';
import { electricalKey, memoryField, Simulator, type Problem, type SimResult } from '../engine/sim/simulator';
import { tftPicture } from '../engine/sim/tft';
import {
  BAR_CENTER,
  barMatrix,
  DISPLAY_CENTER,
  ledDome,
  NANO_LED_COLORS,
  NANO_LEDS,
  nanoLedMatrix,
  partPieces,
  POWER_LED,
  type NanoLed,
} from '../view/components';
import { Glow, type GlowItem } from '../view/glow';
import { LcdScreens, type ScreenItem } from '../view/lcd-screen';
import { facingOf } from '../view/facing';
import { ModuleViews, type ModuleItem } from '../view/modules';
import { TftScreens, type TftItem } from '../view/tft-screen';
import { AmpSound, keyBytes, onPicoProgram, picoProgramOf } from './pico/host';
import { LED_HEX } from '../view/materials';
import type { View } from '../view/view';
import type { WireLevel } from '../view/wires';
import type { SceneSync } from './scene-sync';
import type { Store } from './store';
import type { BusRecord } from '../engine/sim/chips';
import { addSample, measure, readingsBetween, type Samples } from '../engine/scope';
import { AC_WINDOW, isOhmsMode, MODE_JACK, SHUNT_A, SHUNT_MA, testSource, type MeterInputs } from '../engine/meter';
import { ohmmeterVolts } from '../engine/sim/simulator';

/**
 * The share of a frame the circuit may take, ms: it starts at what a slow laptop can spare and goes up while
 * frames keep coming on time, down when one is late, so the circuit gets what drawing leaves.
 */
const BUDGET = { start: 9, least: 3, step: 0.25, back: 0.8, share: 0.8, resting: 0.95 };
/** Readouts around the 3D view update this often while the circuit runs. */
const READOUT_MS = 120;
/** A net that goes high at least this often in one readout counts as switching faster than the screen shows. */
const SWITCHING_RISES = 2;
/** Circuit time probe traces are kept for, seconds; a little more than the widest view. */
const TRACE_SECONDS = 12;
/** Most points a trace keeps; older ones go first. */
const TRACE_POINTS = 200_000;

/** Circuit time a step covers when nothing is due to switch by itself, seconds. */
const STEP_FALLBACK = 0.001;

/** What one probe has seen: times and voltages of each change, oldest first. */
export interface Trace extends Samples {
  t: number[];
  v: number[];
}

/** The differential traces shown by one physical two-channel scope. */
export interface ScopeTrace {
  ch1: Trace;
  ch2: Trace;
}

/** A breakpoint that stopped the circuit: which probe, which way it went, and when. */
export interface BreakHit {
  probe: Id;
  edge: 'rise' | 'fall';
  time: number;
}

/** A probe's net, its trace, and the last logic level it read (null until it reads a clear one). */
interface Watch {
  id: Id;
  trace: Trace;
  net: number;
  level: 'H' | 'L' | null;
  /** Its breakpoint, if it has one. */
  edge?: Edge;
}

/** A meter on AC volts or frequency: what it records of V minus COM. */
interface MeterWatch {
  id: Id;
  trace: Trace;
  v: number;
  com: number;
}

interface ScopeWatch {
  id: Id;
  trace: ScopeTrace;
  ground: number;
  ch1: number;
  ch2: number;
}

/** A net switching faster than the screen can show: how often it goes high, and the share of the time it's high. */
export interface Switching {
  hz: number;
  duty: number;
}

/** Each net's edge count where the current readout began, to tell how it switched over the readout. */
interface EdgeBase {
  generation: number;
  /** performance.now() and circuit time when it was taken. */
  at: number;
  time: number;
  rises: Float64Array;
  lastRise: Float64Array;
  high: Float64Array;
}

export class Simulation {
  result: SimResult;
  /** How much of real time the circuit keeps up with (1 = all of it). */
  speed = 1;
  /** Slow motion: 1 is real time. */
  timeScale = 1;
  /** Wires show the level they carry (instead of their own colours) while the circuit runs. */
  wireLevels = false;
  private readonly sim = new Simulator();
  /** Per net, how it switched over the last readout: null if it went high fewer than SWITCHING_RISES times. */
  private switchingNets: (Switching | null)[] = [];
  private edgeBase: EdgeBase | null = null;
  private readonly glow = new Glow();
  private readonly screens = new LcdScreens();
  private readonly tftScreens = new TftScreens();
  private readonly moduleViews = new ModuleViews();
  /**
   * What each amplifier and buzzer is playing, how much of its sound has gone to the speakers, and whether it's kept
   * quiet because the circuit is too slow for it.
   */
  private readonly sounds = new Map<Id, { sound: AmpSound; heard: number; quiet: boolean }>();
  /** Each screen's last picture, and the state of its controller it was drawn at. */
  private readonly pictures = new Map<Id, { rgba: Uint8Array; seq: number; at: number }>();
  /** Keys held down for each Pico, so a key held repeating is only sent once. */
  private readonly keysDown = new Map<Id, Set<string>>();
  private readonly pressed = new Set<Id>();
  /** Push buttons kept down without the mouse (their Hold popup, or Shift-click). */
  private readonly held = new Set<Id>();
  private readonly frameListeners = new Set<() => void>();
  private started = false;
  /** Probe traces, by probe id. */
  readonly traces = new Map<Id, Trace>();
  /** Physical scope traces, by scope id. */
  readonly scopeTraces = new Map<Id, ScopeTrace>();
  private probeNets: Watch[] = [];
  private scopeNets: ScopeWatch[] = [];
  /** Meters on AC volts or frequency record V minus COM, like a scope channel. */
  private readonly meterTraces = new Map<Id, Trace>();
  private meterNets: MeterWatch[] = [];
  /** Volts across the leads of each meter on resistance, diode test or continuity, from its own test current. */
  private readonly testVolts = new Map<Id, number>();
  private hit: BreakHit | null = null;
  private readonly breakListeners = new Set<(hit: BreakHit) => void>();
  private paused = false;
  private readonly listeners = new Set<() => void>();
  private frame = 0;
  private last = 0;
  private budget = BUDGET.start;
  /** The screen's frame interval, ms: the shortest seen lately. */
  private interval = 1000 / 60;
  /** Held for a moment by the app (a card moving over the desk): time stands still till it's let go. */
  private stillHeld = false;
  private lastReadout = 0;
  private glowKey = '';
  private saveTimer = 0;
  /** What the simulator had to go on when it last put the circuit together (see electricalKey). */
  private built = '';
  /** Why the circuit might be doing nothing (see check.ts): made when it's next needed, afresh for each change. */
  private checker: Checker | null = null;
  private readonly hints = new Hints();
  /** A knob or a switch is being moved, which is nothing to `checker`: it goes by the wiring. */
  private turning = false;
  /** The hints showing, listed after the simulator's own problems. */
  private tips: Problem[] = [];
  private hintTimer = 0;
  /** A part or a wire is picked up, so what's on the board isn't what's meant. */
  private carrying = false;
  /** Live world pin positions of a part being dragged, so its glow tracks the ghost. */
  private dragGlow: { id: Id; world: THREE.Vector3[] } | null = null;

  constructor(
    private readonly store: Store,
    private readonly sync: SceneSync,
    private readonly view: View,
  ) {
    view.world.add(this.glow.group);
    view.world.add(this.screens.group);
    view.world.add(this.tftScreens.group);
    view.world.add(this.moduleViews.group);
    setWallClock(() => new Date());
    this.sim.watcher = () => this.sample();
    this.sim.update(store.doc, sync.connectivity, undefined, false);
    this.result = this.sim.snapshot();
    store.subscribe(() => this.changed());
    // The live screens are drawn apart from the parts, so they follow a part picked up to be moved. No hints
    // while it's in the air.
    sync.onHiddenChange = () => {
      const { parts, wires } = store.doc;
      this.carrying = [...parts, ...wires].some((x) => sync.isHidden(x.id));
      this.result = { ...this.result, problems: this.listed(this.result.problems.filter((p) => !p.hint)) };
      this.updateScreens();
    };
    onPicoProgram(() => {
      for (const fn of this.listeners) fn();
    });
    this.rebuild();
  }

  /** Called after every change, and a few times a second while the circuit runs. */
  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  /** Called on every frame the circuit runs, for things that scroll with it. */
  onFrame(fn: () => void): void {
    this.frameListeners.add(fn);
  }

  /** Called when a breakpoint pauses the circuit. */
  onBreak(fn: (hit: BreakHit) => void): void {
    this.breakListeners.add(fn);
  }

  /**
   * The 3D desk isn't being drawn, as the user asked when the circuit couldn't keep up, so the circuit has more
   * of each frame. Lasts until they resume it or the power goes off.
   */
  get deskResting(): boolean {
    return this.resting && this.started;
  }

  setDeskResting(on: boolean): void {
    if (this.resting === on) return;
    this.resting = on;
    this.refresh(true);
  }

  private resting = false;

  /** Something covers the whole screen, so the desk behind it isn't drawn: there's nothing of it to see. */
  get deskCovered(): boolean {
    return this.covered;
  }

  setDeskCovered(on: boolean): void {
    if (this.covered === on) return;
    this.covered = on;
    this.refresh(true);
  }

  private covered = false;

  /** Whether circuit time is stopped (the simulation is still on: lights stay lit, probes read). */
  get isPaused(): boolean {
    return this.started && this.paused;
  }

  setPaused(paused: boolean): void {
    if (!this.started || paused === this.paused) return;
    this.paused = paused;
    this.speed = 1;
    this.refresh(true);
    if (!paused && !this.frame && this.clockRuns) {
      this.last = performance.now();
      this.frame = requestAnimationFrame((now) => this.tick(now));
    }
  }

  /**
   * Holds time still while the app moves a card over the desk, and lets it go on from where it was
   * after, as a hidden tab does: working out a running circuit frame by frame left the phone too little
   * to move the card smoothly. Unlike a pause, nothing about it shows.
   */
  setHeld(held: boolean): void {
    this.stillHeld = held;
    if (!held && !this.frame && this.clockRuns) {
      this.last = performance.now();
      this.frame = requestAnimationFrame((now) => this.tick(now));
    }
  }

  /** Pauses, and runs the circuit on to the next moment anything in it switches. */
  step(): void {
    if (!this.started) return;
    this.paused = true;
    this.sim.stepToNext(STEP_FALLBACK);
    // Stepping onto a breakpoint's edge is the point of stepping, not a reason to stop.
    this.hit = null;
    this.sim.frame();
    this.saveWrites();
    this.sample();
    this.refresh(true);
    for (const fn of this.frameListeners) fn();
  }

  setWireLevels(on: boolean): void {
    this.wireLevels = on;
    this.refresh(true);
  }

  /** Sets or clears (null) the breakpoint on a probe. It's saved with the circuit, but isn't an edit to undo. */
  setBreak(probe: Id, edge: Edge | null): void {
    this.store.update(
      (doc) => {
        const p = doc.probes?.find((x) => x.id === probe);
        if (!p) return;
        if (edge) p.break = edge;
        else delete p.break;
      },
      { history: false },
    );
  }

  /** Circuit time, seconds. */
  get time(): number {
    return this.sim.time;
  }

  /** Circuit time since the power last went on, seconds: the clock by the Power button. */
  get sincePowerOn(): number {
    return this.sim.time - this.poweredAt;
  }
  private poweredAt = 0;
  /** Circuit time the power last came on, when the traces start afresh. */
  get since(): number {
    return this.poweredAt;
  }

  get probes(): ProbeDoc[] {
    return this.store.doc.probes ?? [];
  }

  get powerModules(): PartDoc[] {
    return this.store.doc.parts.filter((p) => PARTS[p.def]?.kind === 'power');
  }

  /** Arduino Nanos, which power the board over USB. */
  get nanos(): PartDoc[] {
    return this.store.doc.parts.filter((p) => PARTS[p.def]?.kind === 'nano');
  }

  /** Raspberry Pi Picos, which power the board over USB like a Nano. */
  get picoParts(): PartDoc[] {
    return this.store.doc.parts.filter((p) => PARTS[p.def]?.kind === 'pico');
  }

  /** What Pico `id` is doing, while the simulation runs. */
  picoStatus(id: Id): string {
    if (!this.started || !this.result.live) return '';
    const mcu = this.result.mcus.get(id);
    if (!mcu) return 'Starting';
    if (mcu.fault) return mcu.fault;
    if (mcu.progress !== undefined) return 'Saving main.py';
    if (mcu.error) return `Stopped: ${mcu.error.text}, line ${mcu.error.line}`;
    const { cpu = 1, pace = 1 } = mcu.keepsUp ?? {};
    const speed = this.speed * pace;
    if (speed < 0.95) return `Running at ${speed.toFixed(2)}× real time`;
    return cpu < 0.97 ? `Running, its processor at ${Math.round(cpu * 100)}%` : 'Running';
  }

  picoFirmwareName(id: Id): string | null {
    return ownUf2(id)?.name ?? null;
  }

  /** A UF2 to run instead of what the part says, or null to go back to that. It starts again. */
  setPicoFirmware(id: Id, bytes: Uint8Array | null, name: string): void {
    setOwnUf2(id, bytes ? { bytes, name } : null);
    this.restart(id);
  }

  /** What a Pico's program says about itself: its name, pins and keys. */
  picoProgram(id: Id): PicoProgram | null {
    const part = this.partOf(id);
    return part ? picoProgramOf(part) : null;
  }

  /**
   * A key for the Pico behind part `id` (see picoOf): true if its program took it. `any` is for when the
   * keyboard is all its own, sending it keys it doesn't name too.
   */
  picoKey(id: Id, key: string, down: boolean, any = false): boolean {
    const pico = this.picoOf(id);
    const bytes = keyBytes(key, down);
    if (!pico || !bytes) return false;
    const keys = this.picoProgram(pico)?.keys ?? [];
    let held = this.keysDown.get(pico);
    if (!held) this.keysDown.set(pico, (held = new Set()));
    if (!held.has(key) && !(any ? keys.length : keys.some((k) => k.code === key))) return false;
    // Held keys repeat in the browser; the program only wants the edges.
    if (down === held.has(key)) return true;
    if (down) held.add(key);
    else held.delete(key);
    this.sim.type(pico, bytes);
    return true;
  }

  /** The running Pico behind part `id`: itself if it's a Pico, the one driving it if it's a screen. */
  picoOf(id: Id): Id | null {
    if (!this.started || !this.result.live) return null;
    const def = PARTS[this.partOf(id)?.def ?? ''];
    if (def?.kind === 'pico') return id;
    return def?.kind === 'tft' ? this.picoWiring(id).pico : null;
  }

  /** How a screen's or an amplifier's pins are wired: to which GPIOs of the Pico most of them go to. */
  private picoWiring(id: Id): PicoWiring {
    const part = this.partOf(id);
    const def = part && PARTS[part.def];
    const wiring: PicoWiring = { pico: null, pins: {} };
    if (!part || !def || !('pinNames' in def)) return wiring;
    const conn = this.sync.connectivity;
    const nets = part.pins.map((h) => conn.netOf(h));
    let most = 0;
    for (const pico of this.picoParts) {
      const gpios = new Map<number, number>();
      PICO_GPIO_PIN.forEach((pin, gpio) => {
        const hole = pin && pico.pins[pin - 1];
        const n = hole ? conn.netOf(hole) : -1;
        if (n >= 0 && nets.includes(n)) gpios.set(n, gpio);
      });
      if (gpios.size <= most) continue;
      most = gpios.size;
      wiring.pico = pico.id;
      def.pinNames.forEach((name, i) => (wiring.pins[name] = gpios.get(nets[i]) ?? null));
    }
    const ground = this.result.volts(part.pins[def.pinNames.indexOf('GND')]) ?? NaN;
    def.pinNames.forEach((name, i) => {
      if (typeof wiring.pins[name] === 'number') return;
      const v = (this.result.volts(part.pins[i]) ?? NaN) - ground;
      wiring.pins[name] = v > 2 ? 'high' : Math.abs(v) < 0.2 ? 'low' : null;
    });
    return wiring;
  }

  /** What keeps a screen or an amplifier from working, a line for each thing to put right; empty if nothing does. */
  moduleFaults(id: Id): string[] {
    const part = this.partOf(id);
    const kind = PARTS[part?.def ?? '']?.kind;
    if (kind !== 'tft' && kind !== 'amp') return [];
    if (!this.started || !this.result.live) return ['The power is off'];
    const powered = kind === 'tft' ? this.result.tfts.has(id) : this.result.amps.has(id);
    const wiring = this.picoWiring(id);
    const faults = wiring.pico ? wiringFaults(wiring, this.picoProgram(wiring.pico)) : [];
    if (!powered)
      faults.unshift(
        `No power: ${kind === 'tft' ? 'VCC' : 'VIN'} goes to 3V3${kind === 'amp' ? ' or VBUS' : ''}, GND to GND`,
      );
    if (kind === 'tft' && !this.result.segments.get(id)?.[0]?.brightness) faults.push('Wire BL to 3V3 to light it');
    if (kind === 'amp' && wiring.pins.SD === 'low') faults.push('SD is on GND, which turns it off');
    const fault = wiring.pico ? this.result.mcus.get(wiring.pico)?.fault : '';
    if (fault) faults.unshift(fault);
    return faults;
  }

  /** What a module is doing, in a few words for its card; '' with the power off or nothing to say. */
  moduleSays(id: Id): string {
    if (!this.started || !this.result.live) return '';
    return (this.result.modules.get(id) as ModuleState | undefined)?.says?.() ?? '';
  }

  /** The screens Pico `id` drives. */
  private screensOf(id: Id): PartDoc[] {
    return this.store.doc.parts.filter((p) => PARTS[p.def]?.kind === 'tft' && this.picoWiring(p.id).pico === id);
  }

  /** Why there's nothing to see of the Pico behind part `id` (itself, or a screen's), or '' if there is. */
  screenFault(id: Id): string {
    if (PARTS[this.partOf(id)?.def ?? '']?.kind === 'tft') return this.moduleFaults(id).join('. ');
    if (!this.started || !this.result.live) return 'The power is off';
    const own = this.screensOf(id)[0];
    return own ? this.moduleFaults(own.id).join('. ') : 'It needs a TFT screen wired to it';
  }

  private partOf(id: Id): PartDoc | undefined {
    return this.store.doc.parts.find((p) => p.id === id);
  }

  /** What screen `id` shows, or the first screen Pico `id` drives; null while it shows nothing. */
  picoFrame(id: Id): { rgba: Uint8Array; seq: number } | null {
    const screen = PARTS[this.partOf(id)?.def ?? '']?.kind === 'tft' ? id : this.screensOf(id)[0]?.id;
    const tft = screen ? this.result.tfts.get(screen) : undefined;
    if (!screen || !tft) return null;
    let picture = this.pictures.get(screen);
    if (!picture) this.pictures.set(screen, (picture = { rgba: new Uint8Array(0), seq: 0, at: -1 }));
    if (picture.at !== tft.seq) {
      picture.rgba = picture.rgba.length ? tftPicture(tft, picture.rgba) : tftPicture(tft);
      picture.at = tft.seq;
      picture.seq++;
    }
    return picture;
  }

  /** Sends the new sound of each amplifier and buzzer to the speakers; stops those that aren't playing. */
  private playSound(): void {
    const made = new Map<Id, Sounding>();
    const { amps, modules } = this.result;
    if (this.started && !this.paused && !this.stillHeld) {
      for (const [id, amp] of amps) made.set(id, amp);
      for (const [id, { sound }] of modules as Map<Id, ModuleState>) if (sound) made.set(id, sound);
    }
    for (const [id, entry] of this.sounds)
      if (!made.has(id)) {
        entry.sound.close();
        this.sounds.delete(id);
      }
    for (const [id, sounding] of made) {
      let entry = this.sounds.get(id);
      if (!entry) this.sounds.set(id, (entry = { sound: new AmpSound(), heard: sounding.written, quiet: false }));
      const got = soundSince(sounding, entry.heard);
      if (!got) continue;
      entry.heard = got.to;
      // Played as fast as the circuit runs: slower than real time, it's lower.
      let pace = Math.min(1, this.speed || 1);
      if (!amps.has(id)) {
        // A buzzer far too slow is only a stutter, so it keeps quiet till the circuit has caught up.
        pace *= Math.min(1, this.timeScale);
        entry.quiet = pace < (entry.quiet ? 0.85 : 0.7);
        if (entry.quiet) continue;
      }
      entry.sound.play(got.samples, got.hz * pace);
    }
  }

  /** Whether the simulation is started (it only does anything with a power module on the board). */
  get isOn(): boolean {
    return this.started;
  }

  /** Whether the circuit is running by itself right now (something ticking or charging). */
  get running(): boolean {
    return this.sim.active;
  }

  /** Starts or stops the simulation. Returns false if there's nothing to power it from. */
  setRunning(on: boolean): boolean {
    if (
      on &&
      !this.powerModules.length &&
      !this.nanos.length &&
      !this.picoParts.length &&
      !this.store.doc.supplies?.length &&
      !this.store.doc.generators?.length
    )
      return false;
    this.started = on;
    this.paused = false;
    this.hit = null;
    this.resting = false;
    if (!on) {
      this.pressed.clear();
      this.held.clear();
    }
    // Each run's traces start afresh, and what an open analog pin reads is another thing each time.
    if (on) {
      setRun(Math.floor(Math.random() * 1e6));
      this.poweredAt = this.sim.time;
      this.traces.clear();
      this.scopeTraces.clear();
      this.meterTraces.clear();
    }
    this.sync.setPressed(this.pressed, this.held);
    this.rebuild();
    return true;
  }

  press(id: Id): void {
    this.pressed.add(id);
    this.sync.setPressed(this.pressed, this.held);
    this.rebuild();
  }

  /** Lets go of a button pressed with the mouse (one that's held stays down). */
  release(id: Id): void {
    if (this.held.has(id) || !this.pressed.delete(id)) return;
    this.sync.setPressed(this.pressed, this.held);
    this.rebuild();
  }

  isPressed(id: Id): boolean {
    return this.pressed.has(id);
  }

  /** Keeps a push button down until it's let go with `unhold`. */
  hold(id: Id): void {
    this.held.add(id);
    this.press(id);
  }

  unhold(id: Id): void {
    if (!this.held.delete(id)) return;
    this.release(id);
  }

  isHeld(id: Id): boolean {
    return this.held.has(id);
  }

  /** Buttons being held down, for showing them. */
  get heldButtons(): readonly Id[] {
    return [...this.held];
  }

  /** Presses a Nano's reset button. */
  restart(id: Id): void {
    this.sim.restart(id);
    this.rebuild();
  }

  /** Flips one switch of a DIP switch, or a slide switch (position 0). */
  toggleSwitch(id: Id, position: number): void {
    this.turn((p) => (p.id === id ? (p.state ?? 0) ^ (1 << position) : undefined));
  }

  /** Moves a power module's jumper on one side (0 top, 1 bottom) to a position in POWER_JUMPERS. */
  setPowerJumper(id: Id, side: PowerSide, position: number): void {
    this.setStates((p) => (p.id === id ? withPowerJumper(p.state, side, position) : undefined));
  }

  /** Turns a potentiometer's knob, 0–1000. */
  setKnob(id: Id, position: number): void {
    const value = Math.round(Math.max(0, Math.min(1000, position)));
    this.turn((p) => (p.id === id ? value : undefined));
  }

  /** Sets what's round a sensor for it to notice (see `Sense`). Like a knob, it's no edit. */
  setAround(id: Id, key: string, value: number): void {
    const def = PARTS[this.partOf(id)?.def ?? ''];
    const sense = def?.kind === 'module' ? def.senses?.find((s) => s.key === key) : undefined;
    if (!sense || !Number.isFinite(value)) return;
    this.turning = true;
    this.store.update(
      (doc) => {
        const part = doc.parts.find((p) => p.id === id);
        if (part) part.around = { ...part.around, [key]: Math.max(sense.min, Math.min(sense.max, value)) };
      },
      { history: false },
    );
    this.turning = false;
  }

  /**
   * Tells the glow renderer where a dragged part's ghost currently is, so the LED glow follows
   * the ghost in real time instead of staying at the last committed document position. What moves on
   * a module goes with it too.
   * Pass `null` to clear when the drag ends.
   */
  setDragGlow(id: Id | null, world: THREE.Vector3[] | null): void {
    const was = this.dragGlow;
    this.dragGlow = id && world ? { id, world } : null;
    if (was || this.dragGlow) this.updateScreens();
  }

  /** What a memory chip holds right now. */
  memoryOf(part: PartDoc): Uint8Array | null {
    return this.sim.memoryOf(part);
  }

  /** A CPU chip's bus log, one row per clock cycle, for the bus trace panel. */
  busOf(part: PartDoc): readonly BusRecord[] | null {
    return this.sim.busOf(part);
  }

  /** A powered 6502's registers. */
  cpuOf(part: PartDoc): Cpu65 | null {
    return this.sim.cpuOf(part);
  }

  private turn(next: (p: PartDoc) => number | undefined): void {
    this.turning = true;
    this.setStates(next);
    this.turning = false;
  }

  /** Switch positions aren't edits: they don't go in the undo history. */
  private setStates(next: (p: PartDoc) => number | undefined): void {
    this.store.update(
      (doc) => {
        for (const p of doc.parts) {
          const state = next(p);
          if (state !== undefined) p.state = state;
        }
      },
      { history: false },
    );
  }

  /** Whether anything needs the clock to keep running: the circuit itself, or probes watching it. */
  private get ticking(): boolean {
    if (this.paused) return false;
    return (
      this.sim.active || (this.result.live && (this.probes.length > 0 || (this.store.doc.scopes?.length ?? 0) > 0))
    );
  }

  /** Whether circuit time goes by: on and not paused, even with nothing in the circuit ticking. */
  private get clockRuns(): boolean {
    return this.started && !this.paused;
  }

  /** The document has changed: the circuit is only put together again for a change that's something to it. */
  private changed(): void {
    const key = electricalKey(this.store.doc);
    if (key === this.built) return this.follow();
    this.sim.forgetReads();
    this.rebuild(key);
  }

  private rebuild(key = electricalKey(this.store.doc)): void {
    // The old nets mean nothing in the rebuilt circuit.
    this.probeNets = [];
    this.scopeNets = [];
    this.meterNets = [];
    this.built = key;
    this.sim.update(this.store.doc, this.sync.connectivity, this.pressed, this.started);
    this.follow();
  }

  /** Finds what the probes, scopes and meters are on, and shows how everything stands. */
  private follow(): void {
    if (!this.turning) this.checker = null;
    // What's being watched shows every edge, even on a bus a microcontroller could work by itself.
    this.sim.lookAt([
      ...this.probes.map((p) => p.at),
      ...(this.store.doc.scopes ?? []).flatMap((s) => ['CH1', 'CH2'].map((hole) => ({ board: s.id, hole }))),
    ]);
    this.watchProbes();
    this.watchScopes();
    this.watchMeters();
    this.sample();
    this.refresh(true);
    this.saveWrites();
    if (!this.frame && this.clockRuns) {
      this.last = performance.now();
      this.frame = requestAnimationFrame((now) => this.tick(now));
    }
  }

  private tick(now: number): void {
    this.frame = 0;
    if (!this.clockRuns || this.stillHeld) return;
    // A hidden tab pauses; coming back carries on rather than racing to catch up.
    // A frame's timestamp is when the frame began, which can be earlier than the performance.now() taken
    // when the power went on; time never runs backwards.
    const gap = now - this.last;
    const asked = Math.max(0, Math.min(0.1, gap / 1000)) * this.timeScale;
    this.last = now;
    if (!this.ticking) {
      // Nothing in the circuit changes by itself, so only the clock moves on.
      this.sim.advance(asked);
      this.speed = 1;
      for (const fn of this.frameListeners) fn();
      this.frame = requestAnimationFrame((t) => this.tick(t));
      return;
    }
    if (gap > 0) {
      this.interval = Math.min(gap, this.interval * 1.01);
      this.budget =
        gap > this.interval * 1.5
          ? Math.max(BUDGET.least, this.budget * BUDGET.back)
          : Math.min(
              this.interval * (this.deskResting || this.covered ? BUDGET.resting : BUDGET.share),
              this.budget + BUDGET.step,
            );
    }
    // A Pico on its own thread goes far enough ahead that a frame or two that's late doesn't hold it up.
    setPicoLead((Math.max(60, Math.min(120, this.interval * 2 + gap)) / 1000) * this.timeScale);
    const covered = this.sim.advance(asked, {
      deadline: performance.now() + this.budget,
      stop: () => this.hit !== null,
    });
    this.sim.frame();
    const hit = this.hit;
    this.hit = null;
    if (hit) this.paused = true;
    else if (asked > 0) {
      this.speed = this.speed * 0.85 + (covered / asked) * 0.15;
    }
    this.saveWrites();
    this.sample();
    const readouts = now - this.lastReadout > READOUT_MS;
    this.refresh(readouts);
    for (const fn of this.frameListeners) fn();
    if (hit) {
      this.speed = 1;
      this.refresh(true);
      for (const fn of this.breakListeners) fn(hit);
      return;
    }
    if (!this.ticking) {
      this.speed = 1;
      this.refresh(true);
    }
    if (this.clockRuns) this.frame = requestAnimationFrame((t) => this.tick(t));
  }

  /** Finds the net under each probe again after the circuit changed. */
  private watchProbes(): void {
    const ids = new Set(this.probes.map((p) => p.id));
    for (const id of this.traces.keys()) if (!ids.has(id)) this.traces.delete(id);
    const before = this.probeNets;
    this.probeNets = this.probes.map((p) => {
      let trace = this.traces.get(p.id);
      if (!trace) this.traces.set(p.id, (trace = { t: [], v: [] }));
      const net = this.sim.netOf(p.at);
      // Still on the net it was on, with nothing rebuilt: its breakpoint goes on from the level it last saw.
      const level = before.find((w) => w.id === p.id && w.net === net)?.level ?? null;
      return { id: p.id, trace, net, level, edge: p.break };
    });
  }

  /** Rebind scope inputs after a circuit edit; each channel is measured against its GND terminal. */
  private watchScopes(): void {
    const scopes = this.store.doc.scopes ?? [];
    const ids = new Set(scopes.map((s) => s.id));
    for (const id of this.scopeTraces.keys()) if (!ids.has(id)) this.scopeTraces.delete(id);
    this.scopeNets = scopes.map((scope) => {
      let trace = this.scopeTraces.get(scope.id);
      if (!trace) this.scopeTraces.set(scope.id, (trace = { ch1: { t: [], v: [] }, ch2: { t: [], v: [] } }));
      return {
        id: scope.id,
        trace,
        ground: this.sim.netOf({ board: scope.id, hole: 'GND' }),
        ch1: this.sim.netOf({ board: scope.id, hole: 'CH1' }),
        ch2: this.sim.netOf({ board: scope.id, hole: 'CH2' }),
      };
    });
  }

  /**
   * Meters on resistance, diode test or continuity are measured afresh (they work with the power off,
   * from their own battery); ones on AC volts or frequency start recording again.
   */
  private watchMeters(): void {
    const meters = this.store.doc.meters ?? [];
    this.meterNets = [];
    this.testVolts.clear();
    for (const id of this.meterTraces.keys())
      if (!meters.some((m) => m.id === id && (m.mode === 'acv' || m.mode === 'hz'))) this.meterTraces.delete(id);
    for (const m of meters) {
      if (isOhmsMode(m.mode))
        this.testVolts.set(
          m.id,
          ohmmeterVolts(this.store.doc, this.sync.connectivity, m.id, testSource(m.mode), this.pressed),
        );
      if (m.mode !== 'acv' && m.mode !== 'hz') continue;
      let trace = this.meterTraces.get(m.id);
      if (!trace) this.meterTraces.set(m.id, (trace = { t: [], v: [] }));
      this.meterNets.push({
        id: m.id,
        trace,
        v: this.sim.netOf({ board: m.id, hole: 'V' }),
        com: this.sim.netOf({ board: m.id, hole: 'COM' }),
      });
    }
    this.sim.between =
      this.scopeNets.length || this.meterNets.length ? (from, to) => this.sampleBetween(from, to) : null;
  }

  /** What a meter has to show right now, for its display and its card. */
  meterInputs(m: MeterDoc): MeterInputs {
    const r = this.result;
    const across = (a: string, b: string): number => {
      const v = this.started
        ? (r.volts({ board: m.id, hole: a }) ?? NaN) - (r.volts({ board: m.id, hole: b }) ?? NaN)
        : 0;
      // Leads touching nothing read 0, as on a real meter.
      return Number.isFinite(v) ? v : 0;
    };
    const out: MeterInputs = { volts: 0, amps: 0, hertz: 0 };
    if (isOhmsMode(m.mode)) out.volts = this.testVolts.get(m.id) ?? testSource(m.mode).volts;
    else if (m.mode === 'dcv') out.volts = across('V', 'COM');
    else if (m.mode === 'ma' || m.mode === 'a')
      out.amps = across(MODE_JACK[m.mode], 'COM') / (m.mode === 'ma' ? SHUNT_MA : SHUNT_A);
    else if (m.mode === 'acv' || m.mode === 'hz') {
      const time = this.sim.time;
      const stats = this.started ? measure(this.meterTraces.get(m.id), Math.max(0, time - AC_WINDOW), time) : null;
      if (stats) {
        out.volts = Math.sqrt(Math.max(0, stats.rms * stats.rms - stats.mean * stats.mean));
        out.hertz = Number.isFinite(stats.frequency) ? stats.frequency : 0;
      }
    }
    return out;
  }

  /**
   * Reads the scopes' inputs along the way from one event to the next: where a capacitor is charging
   * the voltage curves, and the engine has it exactly, so it's read often enough to draw true. The
   * last reading, just before the next event, makes a step there come out square.
   */
  private sampleBetween(from: number, to: number): void {
    if (!this.started) return;
    for (const watch of this.scopeNets) {
      for (const [net, trace] of [
        [watch.ch1, watch.trace.ch1],
        [watch.ch2, watch.trace.ch2],
      ] as const) {
        if (net < 0) continue;
        const rate = Math.max(this.sim.netRate(net), this.sim.netRate(watch.ground));
        const turns = Math.max(this.sim.netTurns(net), this.sim.netTurns(watch.ground));
        for (const t of [...readingsBetween(from, to, rate, turns), to])
          this.sampleTrace(trace, this.sim.netVoltsAt(net, t) - this.sim.netVoltsAt(watch.ground, t), t);
      }
    }
    for (const watch of this.meterNets) {
      if (watch.v < 0 || watch.com < 0) continue;
      const rate = Math.max(this.sim.netRate(watch.v), this.sim.netRate(watch.com));
      const turns = Math.max(this.sim.netTurns(watch.v), this.sim.netTurns(watch.com));
      for (const t of [...readingsBetween(from, to, rate, turns), to])
        this.sampleTrace(watch.trace, this.sim.netVoltsAt(watch.v, t) - this.sim.netVoltsAt(watch.com, t), t);
    }
  }

  /** Notes down each probe's voltage if it changed since last time. */
  private sample(): void {
    if (!this.started) return;
    const time = this.sim.time;
    for (const watch of this.probeNets) {
      const { trace, net } = watch;
      const v = this.sim.netVolts(net);
      // Levels in between (or floating) don't count as an edge either way.
      const level = v >= LOGIC_HIGH ? 'H' : v <= LOGIC_LOW ? 'L' : null;
      if (level && level !== watch.level) {
        const was = watch.level;
        watch.level = level;
        const edge = watch.edge;
        const went = level === 'H' ? 'rise' : 'fall';
        if (was && edge && (edge === 'any' || edge === went) && !this.hit)
          this.hit = { probe: watch.id, edge: went, time };
      }
      const n = trace.v.length;
      const last = n ? trace.v[n - 1] : undefined;
      if (last !== undefined && (Number.isNaN(v) ? Number.isNaN(last) : Math.abs(v - last) < 0.02)) continue;
      // Two changes at the same moment: the later one wins.
      if (n && trace.t[n - 1] === time) trace.v[n - 1] = v;
      else {
        trace.t.push(time);
        trace.v.push(v);
      }
      if (trace.t.length > TRACE_POINTS || (trace.t.length & 1023) === 0) this.prune(trace, time);
    }
    for (const watch of this.scopeNets) {
      const ground = this.sim.netVolts(watch.ground);
      this.sampleTrace(watch.trace.ch1, this.sim.netVolts(watch.ch1) - ground, time);
      this.sampleTrace(watch.trace.ch2, this.sim.netVolts(watch.ch2) - ground, time);
    }
    for (const watch of this.meterNets)
      this.sampleTrace(watch.trace, this.sim.netVolts(watch.v) - this.sim.netVolts(watch.com), time);
  }

  /** Adds a scope reading (see addSample), keeping one reading from before the widest view. */
  private sampleTrace(trace: Trace, value: number, time: number): void {
    addSample(trace, time, value);
    if (trace.t.length > TRACE_POINTS || (trace.t.length & 1023) === 0) this.prune(trace, time);
  }

  private prune(trace: Trace, now: number): void {
    let drop = Math.max(0, trace.t.length - TRACE_POINTS);
    // Keep one point from before the window, so the trace starts with the right value.
    while (drop < trace.t.length - 1 && trace.t[drop + 1] < now - TRACE_SECONDS) drop++;
    if (!drop) return;
    trace.t.splice(0, drop);
    trace.v.splice(0, drop);
  }

  /** Whether the net hole `ref` is on switches faster than the screen can show, and how. */
  switching(ref: HoleRef): Switching | null {
    if (!this.result.live) return null;
    const n = this.sim.netOf(ref);
    return n >= 0 ? (this.switchingNets[n] ?? null) : null;
  }

  /**
   * Once a readout's time has passed, works out how each net switched over it. A rebuild restarts
   * the count, keeping what was found till the next readout says otherwise, so turning a knob
   * doesn't make a switching pin flicker.
   */
  private rollSwitching(now: number): void {
    const sim = this.sim;
    const count = sim.edgeNets;
    const base = this.edgeBase;
    const same = !!base && base.generation === sim.generation && base.rises.length === count;
    if (same && now - base.at < READOUT_MS) return;
    const next: EdgeBase = {
      generation: sim.generation,
      at: now,
      time: sim.time,
      rises: new Float64Array(count),
      lastRise: new Float64Array(count),
      high: new Float64Array(count),
    };
    for (let n = 0; n < count; n++) {
      const e = sim.edges(n);
      next.rises[n] = e.rises;
      next.lastRise[n] = e.lastRise;
      next.high[n] = e.high;
    }
    if (same) {
      const dt = next.time - base.time;
      this.switchingNets = Array.from({ length: count }, (_, n) => {
        const rises = next.rises[n] - base.rises[n];
        if (rises < SWITCHING_RISES || !(dt > 0)) return null;
        // From one rising edge to another is whole periods, so a steady clock reads exactly.
        const span = next.lastRise[n] - base.lastRise[n];
        const hz = span > 0 ? rises / span : rises / dt;
        const duty = Math.max(0, Math.min(1, (next.high[n] - base.high[n]) / dt));
        return { hz, duty };
      });
    } else if (this.switchingNets.length !== count) this.switchingNets = [];
    this.edgeBase = next;
  }

  /** Looks for why the circuit might be doing nothing, and again when a hint that has to wait is due. */
  private lookOver(result: SimResult): void {
    window.clearTimeout(this.hintTimer);
    if (!this.started) {
      this.hints.reset();
      this.tips = [];
      return;
    }
    if (this.carrying) return;
    this.checker ??= new Checker(this.store.doc, this.sync.connectivity);
    const now = performance.now();
    const { hints, next } = this.hints.shown(this.checker.hints(result), now);
    this.tips = hints;
    // A circuit with nothing ticking, or paused, isn't read again by itself.
    if (next < Infinity) this.hintTimer = window.setTimeout(() => this.refresh(true), next - now + 1);
  }

  /** What's listed: what harms a part first, then what else is wrong, then the hints. */
  private listed(problems: readonly Problem[]): Problem[] {
    const harm = (p: Problem): boolean => p.keep !== undefined;
    return [
      ...problems.filter(harm),
      ...problems.filter((p) => !harm(p)),
      ...(this.started && !this.carrying ? this.tips : []),
    ];
  }

  private refresh(readouts: boolean): void {
    const read = this.sim.snapshot();
    if (readouts) this.lookOver(read);
    this.result = { ...read, problems: this.listed(read.problems) };
    this.rollSwitching(performance.now());
    this.updateScreens();
    this.updateGlow();
    this.playSound();
    const result = this.result;
    const level = (w: WireDoc): WireLevel => {
      if (this.switching(w.a)) return 'S';
      const v = result.volts(w.a) ?? result.volts(w.b) ?? NaN;
      return v >= LOGIC_HIGH ? 'H' : v <= LOGIC_LOW ? 'L' : 'Z';
    };
    if (this.sync.wires.showLevels(this.started && this.wireLevels ? level : null)) this.view.invalidate();
    if (!readouts) return;
    this.lastReadout = performance.now();
    this.showSupplies();
    for (const fn of this.listeners) fn();
  }

  /** Bench supply displays: live readings while running, otherwise their settings, dimmed. */
  private showSupplies(): void {
    for (const s of this.store.doc.supplies ?? []) {
      const reading = this.result.supplies.get(s.id);
      if (this.started && reading)
        this.sync.supplies.show(s.id, { on: true, volts: reading.volts, amps: reading.amps, cc: reading.cc });
      else this.sync.supplies.show(s.id, { on: false, volts: s.volts, amps: s.limit, cc: false });
    }
    for (const m of this.store.doc.meters ?? []) this.sync.meters.show(m.id, this.meterInputs(m));
    for (const scope of this.store.doc.scopes ?? []) {
      const trace = this.scopeTraces.get(scope.id);
      const watch = this.scopeNets.find((w) => w.id === scope.id);
      const wired = { GND: (watch?.ground ?? -1) >= 0, CH1: (watch?.ch1 ?? -1) >= 0, CH2: (watch?.ch2 ?? -1) >= 0 };
      this.sync.scopes.show(scope.id, {
        on: this.started,
        paused: this.paused,
        time: this.sim.time,
        ch1: trace?.ch1,
        ch2: trace?.ch2,
        wired,
      });
    }
    this.view.invalidate();
  }

  /** Text typed into a Nano's or a Pico's serial monitor. */
  typeSerial(id: Id, text: string): void {
    this.sim.type(id, text);
  }

  /** EEPROM contents the circuit wrote go into the document (not the undo history) a moment later. */
  private saveWrites(): void {
    if (this.saveTimer) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = 0;
      const writes = this.sim.takeWrites();
      if (!writes.size) return;
      this.store.update(
        (doc) => {
          for (const p of doc.parts) {
            const data = writes.get(p.id);
            if (data !== undefined) p[memoryField(p)] = data;
          }
          // It came from the circuit, which needn't be put together again for it.
          this.built = electricalKey(doc);
        },
        { history: false },
      );
    }, 300);
  }

  /** Character LCDs: the backlight and what the controller shows, on each one's glass. */
  private updateScreens(): void {
    const items: ScreenItem[] = [];
    for (const part of this.store.doc.parts) {
      if (PARTS[part.def]?.kind !== 'lcd') continue;
      const matrix = this.sync.partMatrix(part.id);
      if (!matrix || this.sync.isHidden(part.id)) continue;
      const live = this.result.live;
      items.push({
        id: part.id,
        matrix,
        reading: live ? this.result.lcds.get(part.id) : undefined,
        backlight: live ? (this.result.segments.get(part.id)?.[0]?.brightness ?? 0) : 0,
      });
    }
    if (this.screens.update(items)) this.view.invalidate();
    // A TFT shows what its controller has in its memory.
    const tfts: TftItem[] = [];
    for (const part of this.store.doc.parts) {
      if (PARTS[part.def]?.kind !== 'tft') continue;
      const matrix = this.sync.partMatrix(part.id);
      if (!matrix || this.sync.isHidden(part.id)) continue;
      const live = this.result.live;
      tfts.push({
        id: part.id,
        matrix,
        frame: live ? this.picoFrame(part.id) : null,
        backlight: live ? (this.result.segments.get(part.id)?.[0]?.brightness ?? 0) : 0,
      });
    }
    if (this.tftScreens.update(tfts)) this.view.invalidate();
    const modules: ModuleItem[] = [];
    for (const part of this.store.doc.parts) {
      const def = PARTS[part.def];
      if (def?.kind !== 'module') continue;
      const carried = this.dragGlow?.id === part.id ? this.dragGlow.world : null;
      const matrix = carried
        ? partPieces(def, carried, { facing: facingOf(def, [], carried, this.store.doc.boards) })[0].matrix
        : this.sync.partMatrix(part.id);
      if (!matrix || (!carried && this.sync.isHidden(part.id))) continue;
      const state = (this.result.live && this.result.modules.get(part.id)) || null;
      const lights = this.result.live ? (this.result.segments.get(part.id) ?? []) : [];
      const own = `${part.id}:`;
      const pressed = new Set([...this.pressed].flatMap((id) => (id.startsWith(own) ? [id.slice(own.length)] : [])));
      modules.push({ id: part.id, def: part.def, matrix, state, around: aroundOf(def, part.around), lights, pressed });
    }
    if (this.moduleViews.update(modules)) this.view.invalidate();
  }

  private updateGlow(): void {
    const items: GlowItem[] = [];
    let key = '';
    // Steps of 1/32 keep the glow from being rebuilt for changes nobody could see.
    const level = (v: number): number => Math.round(v * 32) / 32;
    for (const part of this.store.doc.parts) {
      const def = PARTS[part.def];
      if (!def) continue;
      // For a part being dragged, use the ghost's live world pins so the glow follows the preview.
      const drag = this.dragGlow?.id === part.id ? this.dragGlow : null;
      const matrix = drag
        ? (partPieces(def, drag.world)[0]?.matrix ?? this.sync.partMatrix(part.id))
        : this.sync.partMatrix(part.id);
      if (!matrix) continue;
      // Skip the hidden (dragged) part only when no live drag override is available.
      if (!drag && this.sync.isHidden(part.id)) continue;
      if (def.kind === 'led') {
        const lit = level(this.result.leds.get(part.id)?.brightness ?? 0);
        if (lit <= 0) continue;
        const size = part.value ?? 5;
        items.push({
          kind: 'led',
          size,
          matrix,
          color: LED_HEX[def.color],
          level: lit,
          center: ledDome(size).applyMatrix4(matrix),
        });
        key += `${part.id}:${lit};`;
      } else if (def.kind === 'power' && this.result.live) {
        items.push({
          kind: 'small',
          matrix,
          color: LED_HEX.green,
          level: 1,
          center: POWER_LED.clone().applyMatrix4(matrix),
        });
        key += `${part.id};`;
      } else if (def.kind === 'nano') {
        const mcu = this.result.live ? this.result.mcus.get(part.id) : undefined;
        if (!mcu) continue;
        const on: Record<NanoLed, boolean> = { pwr: true, l: mcu.led, tx: mcu.tx, rx: false };
        for (const led of Object.keys(on) as NanoLed[]) {
          if (!on[led]) continue;
          items.push({
            kind: 'small',
            matrix: nanoLedMatrix(matrix, led),
            color: LED_HEX[NANO_LED_COLORS[led]],
            level: 1,
            center: NANO_LEDS[led].clone().applyMatrix4(matrix),
          });
          key += `${part.id}.${led};`;
        }
      } else if (def.kind === 'module') {
        // Its LEDs are drawn with it, so they go away with it while it's carried.
        if (this.sync.isHidden(part.id)) continue;
        const dome = ledDome(3);
        this.moduleViews.leds(part.id).forEach(({ at, color, scale, level: lit }, i) => {
          if (lit <= 0) return;
          items.push({
            kind: 'led',
            size: 3,
            matrix: matrix
              .clone()
              .multiply(new THREE.Matrix4().makeTranslation(at).scale(new THREE.Vector3(scale, scale, scale)))
              .multiply(new THREE.Matrix4().makeTranslation(dome.clone().negate())),
            color,
            level: lit,
            center: at.clone().applyMatrix4(matrix),
          });
          key += `${part.id}.${i}:${lit};`;
        });
      } else if (def.kind === 'display') {
        const segments = this.result.segments.get(part.id);
        if (!segments) continue;
        let brightest = 0;
        segments.forEach((reading, s) => {
          const lit = level(reading.brightness);
          if (lit <= 0) return;
          brightest = Math.max(brightest, lit);
          items.push({
            kind: 'segment',
            segment: s,
            matrix,
            color: LED_HEX[def.color],
            level: lit,
            center: DISPLAY_CENTER,
          });
          key += `${part.id}.${s}:${lit};`;
        });
        if (brightest > 0)
          items.push({
            kind: 'halo',
            matrix,
            color: LED_HEX[def.color],
            level: brightest,
            center: DISPLAY_CENTER.clone().applyMatrix4(matrix),
          });
      } else if (def.kind === 'bargraph') {
        const bars = this.result.segments.get(part.id);
        if (!bars) continue;
        let brightest = 0;
        bars.forEach((reading, s) => {
          const lit = level(reading.brightness);
          if (lit <= 0) return;
          brightest = Math.max(brightest, lit);
          items.push({
            kind: 'bar',
            matrix: barMatrix(matrix, s, def.segments),
            color: LED_HEX[def.color],
            level: lit,
            center: BAR_CENTER,
          });
          key += `${part.id}.${s}:${lit};`;
        });
        if (brightest > 0)
          items.push({
            kind: 'halo',
            matrix,
            color: LED_HEX[def.color],
            level: brightest,
            center: BAR_CENTER.clone().applyMatrix4(matrix),
          });
      }
    }
    // Placements count too: a lit LED that moved has to move its glow.
    // A dragged part's ghost position also changes the glow, even though layoutVersion stays the same.
    key += this.sync.layoutVersion;
    if (this.dragGlow) key += `drag:${this.dragGlow.world.map((v) => `${v.x.toFixed(1)},${v.z.toFixed(1)}`).join(';')}`;
    if (key === this.glowKey) return;
    this.glowKey = key;
    this.glow.update(items);
    this.view.invalidate();
  }
}
