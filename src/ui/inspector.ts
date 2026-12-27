// The selection card: a small card at the top right of the desk for what's selected, or for the part
// about to be placed. Its title and reference name, Rotate and Delete, then rows of settings and,
// while the circuit runs, live readings. Several things selected at once get no card.

import { canTurn, isRailStrip, pieceOf, RAIL_HOLES, railStrip } from '../engine/breadboard';
import { WIRE_COLORS, type GeneratorDoc, type HoleRef, type Id, type PartDoc } from '../engine/circuit';
import { GENERATOR_RANGE, GENERATOR_USUAL, isRecorded, isSound, WAVE_NAMES, WAVES } from '../engine/generator';
import { meterDisplay, METER_MODES, MODE_NAMES } from '../engine/meter';
import { formatFrequency, formatVolts, scopeName } from '../engine/scope';
import {
  buttonPairs,
  ebc,
  type CapacitorDef,
  CERAMIC_VALUES,
  displayId,
  ELECTROLYTIC_VALUES,
  formatFarads,
  formatHenries,
  formatOhms,
  formatSpeed,
  INDUCTOR_VALUES,
  type LedColor,
  NETWORK_VALUES,
  PART_LIST,
  type PartDef,
  PARTS,
  POT_VALUES,
  POWER_JUMPERS,
  powerJumper,
  resistorBands,
  SEGMENT_NAMES,
  SEGMENT_PINS,
  type Sense,
  windingOhms,
  RESISTOR_SIZES,
  formatWatts,
} from '../engine/parts';
import { parseRomImage, ROM_PRESETS } from '../engine/roms';
import { CHIP_MODELS, GATE_LAYOUTS, type GateLayout } from '../engine/sim/chips';
import { ESP32_WIFI } from '../engine/sim/esp32/core';
import { CUSTOM_IMAGE, IMAGES, sketchOf } from '../engine/sim/nano';
import { bounces, encodeBytes } from '../engine/sim/simulator';
import { boardOf, isAtmega } from '../engine/boards';
import { breadboardsNumbered } from '../engine/desk-boards';
import type { Store } from '../app/store';
import { programmable } from '../code/programs';
import type { Switching } from '../app/simulation';
import { readSound } from '../app/sound-file';
import { generatorWave, plugJack, plugUsb } from '../app/tools/edits';
import { describeSwitching } from '../app/tools/describe';
import {
  Card,
  Readings,
  READING_MS,
  checkbox,
  choice,
  formatAmount,
  numberField,
  select,
  valueField,
  valueOrOther,
  valueSelect,
  type InspectorDeps,
  type Option,
} from './card';
import {
  blockDrawing,
  barGraphLayout,
  BUTTON_LAYOUT,
  digitDrawing,
  gatesDrawing,
  POT_LAYOUT,
  pushSwitchLayout,
  slideLayout,
  type BlockLayout,
} from './gates';
import { BLOCK_LAYOUTS, boardLayout, NETWORK_LAYOUT, transistorLayout, rowOfPads, UNO_LAYOUT } from './chip-drawings';
import { wifiSays } from './page-window';
import { openPicoScreen } from './pico-screen';
import { $, barred, capitalise, download, el, hexDigits, safeFileName, setText } from './dom';
import { syncSelect } from './dropdowns';
import { still } from './motion';
import { icon, paintIcons, WIRE_CSS } from './px';
import { levelOf } from './hover';
import { readFlag, writeFlag } from '../app/settings';
import { BOARD_TITLE } from '../shared/on-desk';
import { generatorRef, meterRef, nextRef, partRef, scopeRef, supplyRef, wireRef } from './refs';
import { scopeCard } from './scope-card';
import { aboutPart } from './about';

export { WIRE_CSS };

const NOTHING = { mean: 0, rms: 0 };
const DIODES: readonly Option<string>[] = [
  ['1N4148', '1N4148, signal'],
  ['1N4007', '1N4007, rectifier'],
  ['1N4733A', '1N4733A, Zener'],
];
/** The transistors of a kind, NPN or PNP. */
const transistors = (pnp: boolean): Option<string>[] =>
  PART_LIST.flatMap((d) =>
    d.kind === 'transistor' && d.pnp === pnp ? [[d.id, `${d.id}, ${d.maxAmps * 1000} mA`] as const] : [],
  );
const LED_COLORS: readonly LedColor[] = ['red', 'green', 'yellow', 'blue', 'white'];

/** Parts that get a card while being placed: the ones with something to choose, or pins to read. */
const CARD_WHILE_PLACING: ReadonlySet<PartDef['kind']> = new Set([
  'dip',
  'led',
  'resistor',
  'capacitor',
  'inductor',
  'pot',
  'diode',
  'transistor',
  'display',
  'dipswitch',
  'nano',
  'network',
  'lcd',
  'pico',
  'esp32',
  'tft',
  'amp',
  'module',
]);

const BAND_CSS: Record<string, string> = {
  black: '#1c1c1c',
  brown: '#6b3a1e',
  red: '#c62a24',
  orange: '#e3701c',
  yellow: '#efc320',
  green: '#2c8f3a',
  blue: '#2958c7',
  violet: '#7d3fba',
  grey: '#8b8b8b',
  white: '#f1f1f1',
  gold: '#b99733',
  silver: '#babdc2',
};

/** What a chip does, in a sentence, for its card. */
const CHIP_NOTES: Record<string, string> = {
  '74LS00': 'Four 2-input NAND gates',
  '74LS02': 'Four 2-input NOR gates',
  '74LS04': 'Six inverters (NOT gates)',
  '74LS08': 'Four 2-input AND gates',
  '74LS10': 'Three 3-input NAND gates',
  '74LS11': 'Three 3-input AND gates',
  '74LS14': 'Six inverters with Schmitt-trigger inputs',
  '74LS27': 'Three 3-input NOR gates',
  '74LS32': 'Four 2-input OR gates',
  '74LS86': 'Four 2-input XOR gates',
  '74LS74': 'Two D flip-flops',
  '74LS76': 'Two JK flip-flops',
  '74LS107': 'Two JK flip-flops',
  '74LS138': 'A 3-to-8 line decoder',
  '74LS139': 'Two 2-to-4 line decoders',
  '74LS47': 'A BCD to 7-segment decoder, for common anode displays',
  '74LS125': 'Four buffers with tri-state outputs',
  '74LS157': 'Four 2-to-1 switches (multiplexers)',
  '74HC153': 'Two 4-to-1 switches (multiplexers) sharing their select inputs',
  '74LS161': 'A 4-bit counter',
  '74LS193': 'A 4-bit up and down counter',
  '74LS173': 'A 4-bit register with tri-state outputs',
  '74LS245': 'An 8-bit bus buffer, both ways',
  '74LS273': 'An 8-bit register',
  '74LS283': 'A 4-bit adder',
  '74HC595': 'An 8-bit shift register with a latch',
  '74HC165': 'An 8-bit shift register that loads eight inputs at once and shifts them out one by one',
  CD4017: 'A counter to ten, with an output for each count',
  CD4026: 'A counter to ten that drives a common cathode digit',
  CD4511: 'A BCD to 7-segment decoder with a latch, for common cathode displays',
  CD40106: 'Six inverters with Schmitt-trigger inputs, for 3 to 18 V',
  NE555: 'A timer, for clocks and delays',
  LM358: 'Two op-amps that work from one supply. Their outputs reach 0 V, but only to 1.5 V under the supply',
  MCP6002: 'Two op-amps for 1.8 to 6 V, with inputs and outputs that reach both ends of the supply',
  TL072: 'Two op-amps for sound, which want a + and a − supply',
  LM741: 'One op-amp, the classic, which wants 10 V or more across its supply pins',
  LM386: 'An amplifier for a small speaker, 20 to 200 times, on 4 to 12 V',
  LM393: 'Two comparators. Their outputs only pull down, so give each a resistor up to +',
  W65C02S: 'A 6502 processor',
  W65C22: 'Two 8-bit ports, two timers and a shift register for a 6502',
  W65C51: 'A serial port for a 6502',
  AT28C256: '32K EEPROM',
  '28C16': '2K EEPROM',
  '62256': '32K RAM',
  '74LS189': '64-bit RAM, 16 words of 4 bits, inverted outputs',
};

const capacitorValues = (def: CapacitorDef): readonly number[] =>
  def.style === 'ceramic' ? CERAMIC_VALUES : ELECTROLYTIC_VALUES;

/** 0.022 µF is 22 nF in half of all circuits drawn, so those say both. */
const bothWays = (farads: number): string =>
  farads < 0.99e-6 && farads > 0.99e-8
    ? `${formatFarads(farads)} (${Number((farads * 1e9).toPrecision(3))} nF)`
    : formatFarads(farads);

/** What a card is called, by the kind of thing on it. */
function partTitle(def: PartDef): string {
  switch (def.kind) {
    case 'dip':
      return def.id;
    case 'led':
      return 'LED';
    case 'capacitor':
      return 'Capacitor';
    case 'diode':
      return 'Diode';
    case 'transistor':
      return 'Transistor';
    case 'display':
      return '7-segment display';
    default:
      return def.title;
  }
}

/** The phone layout is on (see app/index.html). */
const PHONE = document.documentElement.classList.contains('phone');

export class Inspector {
  private readonly box = $('#card');
  /**
   * Shrunk to a chip with only its name, so it keeps out of the way of the board. A preference: every
   * card comes up that way until it's opened again, and it's remembered. The phone's card has its own peek.
   */
  private mini = !PHONE && readFlag('cardMin', false);
  /** What the card shows, as text: it's only rebuilt when this changes. */
  private key = '';
  /** Readings on the card that change while the circuit runs, updated in place. */
  private live: (() => void)[] = [];
  /** Readings that change all the time. */
  private slow: (() => void)[] = [];
  private readonly readings = new Readings(() => {
    // The rest too: a pin's mark is held a moment as well.
    for (const update of [...this.live, ...this.slow]) update();
  });
  /** Stops the card copying a scope's screen, once the card goes. */
  private stopScope: (() => void) | null = null;
  private filePick: Id | null = null;
  /** The signal generator a sound file is being picked for. */
  private soundFor: Id | null = null;
  /** Where each memory chip's hex view starts. */
  private readonly memFrom = new Map<Id, number>();
  private readonly deps: InspectorDeps;

  constructor(
    deps: Omit<InspectorDeps, 'pickFile'>,
    /** A colour was picked for an LED; the parts panel's LED tile follows it. */
    private readonly onLedColor: (color: LedColor) => void,
  ) {
    this.deps = { ...deps, pickFile: (id) => this.pickFile(id) };
    const picker = $<HTMLInputElement>('#rom-file');
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      const target = this.filePick;
      picker.value = '';
      this.filePick = null;
      if (!file || !target) return;
      const { store, toast } = this.deps;
      loadRomFile(store, target, file).then(toast, () => toast('Couldn’t read that file'));
    });
    const sound = $<HTMLInputElement>('#sound-file');
    sound.addEventListener('change', () => {
      const file = sound.files?.[0];
      const target = this.soundFor;
      sound.value = '';
      this.soundFor = null;
      if (file && target) void this.loadSound(target, file);
    });
  }

  get isOpen(): boolean {
    return !!this.key;
  }

  /** Rebuilds the card if what it shows has changed, then brings its live readings up to date. */
  refresh(): void {
    const key = this.cardKey();
    if (key !== this.key) {
      this.key = key;
      this.build();
    }
    for (const update of this.live) update();
    const { sim } = this.deps;
    this.readings.changed(!sim.isOn || sim.isPaused);
  }

  private pickFile(id: Id): void {
    this.filePick = id;
    $<HTMLInputElement>('#rom-file').click();
  }

  /**
   * Everything the card's layout depends on. Values that update in place (knob positions, readings,
   * a supply's settings) are left out, so typing into a field isn't interrupted by a rebuild.
   */
  private cardKey(): string {
    const { tools: t, store, sim } = this.deps;
    const doc = store.doc;
    const result = sim.result;
    if (t.mode === 'place' && t.placing)
      return CARD_WHILE_PLACING.has(t.placing.kind)
        ? `place|${t.placing.id}|${t.valueFor(t.placing)}|${doc.parts.length}`
        : '';
    if (t.group.length) return '';
    const sel = t.selection;
    if (!sel) return '';
    const live = result.live ? 'on' : 'off';
    switch (sel.kind) {
      case 'board': {
        const b = doc.boards.find((x) => x.id === sel.id);
        return b ? `board|${JSON.stringify(b)}|${doc.boards.length}` : '';
      }
      case 'supply': {
        const supply = doc.supplies?.find((x) => x.id === sel.id);
        if (!supply) return '';
        return `supply|${sel.id}|${!!supply.off}`;
      }
      case 'meter': {
        const meter = doc.meters?.find((x) => x.id === sel.id);
        return meter ? `meter|${sel.id}|${meter.mode}|${live}` : '';
      }
      case 'scope': {
        const scope = doc.scopes?.find((x) => x.id === sel.id);
        return scope ? `scope|${JSON.stringify(scope)}` : '';
      }
      case 'generator': {
        const g = doc.generators?.find((x) => x.id === sel.id);
        return g
          ? `generator|${sel.id}|${g.wave}|${g.soundName}|${!!g.off}|${live}|${g.wave === 'live' ? this.inputsKey() : ''}`
          : '';
      }
      case 'wire': {
        const wire = doc.wires.find((w) => w.id === sel.id);
        return wire ? `wire|${wire.id}|${wire.color}` : '';
      }
      case 'part': {
        const part = doc.parts.find((p) => p.id === sel.id);
        if (!part) return '';
        // A knob's position and a memory's bytes update in place, and code being typed isn't on it.
        const shape = {
          ...part,
          data: undefined,
          source: undefined,
          ...(PARTS[part.def]?.kind === 'pot' ? { state: undefined } : {}),
        };
        // What a Pico runs isn't in the document, and Doom's details come once it's loaded.
        const runs =
          PARTS[part.def]?.kind === 'pico' ? `${sim.picoFirmwareName(part.id)}|${sim.picoProgram(part.id)?.name}` : '';
        return `part|${JSON.stringify(shape)}|${live}|${sim.isOn}|${runs}`;
      }
    }
  }

  private build(): void {
    this.live = [];
    this.slow = [];
    // The pin rows go with the old card, and with them whatever leg was lit by pointing at one.
    this.deps.tools.pointCardPins(null);
    this.stopScope?.();
    this.stopScope = null;
    const box = this.box;
    box.replaceChildren();
    box.className = 'card';
    if (!this.key) return;
    const body = el('div', 'bd');
    const card = new Card(
      body,
      (update) => this.live.push(update),
      (update) => this.slow.push(update),
      this.deps.readOnly,
    );
    const { tools: t, store } = this.deps;
    const doc = store.doc;
    let size = '';

    if (t.mode === 'place' && t.placing) {
      const def = t.placing;
      this.header(partTitle(def), nextRef(doc, def), { rotate: turns(def), del: false });
      size = this.partBody(def, null, card);
      aboutFold(def, card, !this.deps.brief?.());
    } else {
      const sel = t.selection!;
      switch (sel.kind) {
        case 'board':
          this.boardCard(sel.id, card);
          break;
        case 'supply':
          this.header('Bench supply', supplyRef(doc, sel.id), { rotate: false, del: true });
          this.supplyCard(sel.id, card);
          break;
        case 'generator':
          this.header('Signal generator', generatorRef(doc, sel.id), { rotate: false, del: true });
          this.generatorCard(sel.id, card);
          break;
        case 'meter':
          this.header('Multimeter', meterRef(doc, sel.id), { rotate: false, del: true });
          this.meterCard(sel.id, card);
          break;
        case 'scope': {
          const scope = doc.scopes!.find((s) => s.id === sel.id)!;
          this.header(scopeName(scope), scopeRef(doc, sel.id), { rotate: false, del: true });
          size = 'xwide';
          this.stopScope = scopeCard(this.deps, scope, card);
          break;
        }
        case 'wire': {
          const w = doc.wires.find((x) => x.id === sel.id)!;
          this.header('Wire', wireRef(doc, w.id), { rotate: false, del: true });
          card.setting('Colour', capitalise(w.color), () =>
            swatches(WIRE_COLORS, w.color, (c) => t.setWireColor(c), true),
          );
          break;
        }
        case 'part': {
          const part = doc.parts.find((p) => p.id === sel.id)!;
          const def = PARTS[part.def];
          this.header(partTitle(def), partRef(doc, part.id), { rotate: turns(def), del: true });
          this.codeButton(part, card);
          size = this.partBody(def, part, card);
          this.troubles(part.id, card);
          aboutFold(def, card, !this.deps.brief?.());
          break;
        }
      }
    }
    // A card with nothing but its title isn't worth showing: Delete and R still work from the keys.
    if (!body.childElementCount) {
      box.replaceChildren();
      return;
    }
    box.append(body);
    box.className = `card open${size ? ` ${size}` : ''}${this.mini ? ' mini' : ''}`;
    paintIcons(box);
  }

  /** The title bar: what it is, its reference name, then Rotate and Delete. */
  private header(title: string, ref: string, buttons: { rotate: boolean; del: boolean }): void {
    const hd = el('div', 'hd');
    const tt = el('div', 'tt');
    tt.append(el('b', '', title));
    if (ref) tt.append(el('span', '', ref));
    hd.append(tt);
    const { tools } = this.deps;
    if (!PHONE) {
      hd.append(this.headButton('chev', '', 'C', () => {}, 'cfold'));
      this.syncFold(hd);
      // The whole title bar folds and opens it, not only its button; Rotate and Delete still do their own thing.
      hd.addEventListener('click', (e) => {
        const b = (e.target as Element).closest('button');
        if (!b || b.classList.contains('cfold')) this.toggleMini();
      });
    }
    const { readOnly } = this.deps;
    if (buttons.rotate && !readOnly) hd.append(this.headButton('rotate', 'Rotate', 'R', () => tools.rotate()));
    if (buttons.del && !readOnly) hd.append(this.headButton('trash', 'Delete', 'Del', () => tools.deleteSelection()));
    this.box.append(hd);
  }

  /** Shrinks the card to a chip, or opens it again, folding between the two. False if no card is up. */
  toggleMini(): boolean {
    const box = this.box;
    if (PHONE || !box.classList.contains('open')) return false;
    const from = box.getBoundingClientRect();
    this.mini = !this.mini;
    writeFlag('cardMin', this.mini);
    box.getAnimations().forEach((a) => a.cancel());
    box.classList.remove('folding');
    // The view ball moves in step with it, and sets off as soon as the card is measured.
    box.classList.toggle('refolding', !still());
    box.classList.toggle('mini', this.mini);
    const hd = box.querySelector<HTMLElement>('.hd');
    if (hd) this.syncFold(hd);
    if (still()) return true;
    const to = box.getBoundingClientRect();
    // While it folds, what's below the title keeps the card's full width and is cut off, rather than squeezed.
    box.style.setProperty('--full', `${this.mini ? from.width : to.width}px`);
    box.classList.add('folding');
    const fold = box.animate(
      [
        { width: `${from.width}px`, height: `${from.height}px` },
        { width: `${to.width}px`, height: `${to.height}px` },
      ],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    fold.onfinish = () => box.classList.remove('folding', 'refolding');
    return true;
  }

  private syncFold(hd: HTMLElement): void {
    const b = hd.querySelector<HTMLElement>('.cfold');
    if (!b) return;
    b.dataset.tip = this.mini ? 'Expand' : 'Collapse';
    b.setAttribute('aria-label', b.dataset.tip);
    b.setAttribute('aria-expanded', String(!this.mini));
  }

  private headButton(
    ic: 'rotate' | 'trash' | 'chev',
    tip: string,
    key: string,
    run: () => void,
    cls = '',
  ): HTMLButtonElement {
    const b = el('button', cls ? `ib ${cls}` : 'ib');
    b.dataset.tip = tip;
    b.dataset.key = key;
    b.setAttribute('aria-label', tip);
    b.append(icon(ic));
    b.addEventListener('click', run);
    return b;
  }

  private boardCard(id: Id, card: Card): void {
    const { store, tools, sync } = this.deps;
    const doc = store.doc;
    const type = doc.boards.find((b) => b.id === id)?.type ?? 'bb830';
    const name = isRailStrip(type) ? 'Power rail' : (BOARD_TITLE[type] ?? 'Breadboard');
    this.header(breadboardsNumbered(doc) && !isRailStrip(type) ? `${name} ${sync.boardNumber(id)}` : name, '', {
      rotate: !!railStrip(type) || canTurn(type),
      del: true,
    });
    const strip = railStrip(type);
    if (strip) {
      const steps: number[] = [];
      for (let h = RAIL_HOLES.min; h <= RAIL_HOLES.max; h += RAIL_HOLES.step) steps.push(h);
      card.setting('Holes a row', String(strip.holes), () =>
        valueSelect(steps, strip.holes, String, (v) => tools.setRailHoles(id, v), 'Holes a row'),
      );
    }
    const piece = pieceOf(type);
    if (piece && piece.piece !== 'core' && piece.parent !== 'bb830-split') {
      card.setting('Size', piece.parent === 'bb400' ? 'Half' : 'Full', () =>
        choice(
          [
            [830, 'Full'],
            [400, 'Half'],
          ],
          piece.parent === 'bb400' ? 400 : 830,
          (v) => tools.setRailSize(id, v === 400 ? 'bb400' : 'bb830'),
        ),
      );
    }
    if (type === 'core-bb830') card.note('630 holes');
    else if (!strip) {
      const off = doc.boards.filter((b) => b.on === id).length;
      if (piece?.piece === 'core' && off < 2)
        card.note(off === 1 ? 'One power rail is off' : 'Its power rails are off');
    }
    // Somebody who has never used one gets a card for it too, and what it does.
    if (card.readOnly && !card.body.childElementCount)
      card.note('The five holes in each short row are joined inside it, so what’s in them is connected');
  }

  private supplyCard(id: Id, card: Card): void {
    const { store, tools, sim } = this.deps;
    const now = () => store.doc.supplies?.find((x) => x.id === id);
    card.row(
      'Voltage',
      numberField(
        card.live,
        () => now()?.volts ?? 0,
        { min: 0, max: 30, step: 0.1, unit: 'V', label: 'Voltage' },
        (v) => tools.setSupply(id, { volts: v }, true),
      ),
    );
    card.row(
      'Current limit',
      numberField(
        card.live,
        () => now()?.limit ?? 1,
        { min: 0.1, max: 5, step: 0.05, unit: 'A', label: 'Current limit' },
        (v) => tools.setSupply(id, { limit: v }, true),
      ),
    );
    card.row(
      '',
      checkbox(!now()?.off, 'Output on', (on) => tools.setSupply(id, { off: !on }, true)),
    );
    card.reading('Giving', () => {
      if (!sim.isOn || now()?.off) return 'Nothing';
      const r = sim.result.supplies.get(id);
      if (!r) return 'Its leads aren’t wired';
      const amps = r.amps < 1 ? `${(r.amps * 1000).toFixed(0)} mA` : `${r.amps.toFixed(2)} A`;
      return `${r.volts.toFixed(2)} V, ${amps}`;
    });
    this.troubles(id, card);
  }

  /** What the simulator finds wrong with a part or a bench supply. */
  private troubles(id: Id, card: Card): void {
    const { sim } = this.deps;
    card.warnings(() =>
      sim.result.live ? sim.result.problems.filter((p) => p.partId === id).map((p) => p.message) : [],
    );
  }

  private generatorCard(id: Id, card: Card): void {
    const { store, tools, sim, sync } = this.deps;
    const now = (): Omit<GeneratorDoc, 'id' | 'x' | 'z'> =>
      store.doc.generators?.find((x) => x.id === id) ?? { ...GENERATOR_USUAL, off: false };
    const { wave: gives, sound, soundName } = now();
    const pick = (): void => {
      this.soundFor = id;
      $<HTMLInputElement>('#sound-file').click();
    };
    const waits = (w: (typeof WAVES)[number]): boolean => (w === 'file' && !sound) || (w === 'live' && !sim.live?.on);
    // Somebody else's file or instrument isn't here to play, but one that's playing says what it is.
    const offered = (w: (typeof WAVES)[number]): boolean =>
      w === gives || (card.readOnly ? !waits(w) : w !== 'live' || !!sim.live);
    const wave = select(
      WAVES.filter(offered).map((w) => [w, w !== gives && waits(w) ? `${WAVE_NAMES[w]}…` : WAVE_NAMES[w]] as const),
      gives,
      (w) => {
        if (!waits(w)) return tools.setGenerator(id, generatorWave(now(), w), true);
        // Nothing changes until there's a file, or something coming in.
        wave.value = gives;
        syncSelect(wave);
        if (w === 'file') pick();
        else void this.takeIn(id);
      },
      'Wave',
    );
    card.row('Wave', wave);
    if (gives === 'live') this.inputRows(id, card);
    if (gives === 'file') {
      const pair = el('div', 'pair');
      const name = el('span', 'filename', soundName ?? 'No name');
      name.title = soundName ?? '';
      pair.append(name);
      if (!card.readOnly) {
        const other = el('button', 'btn', 'Change');
        other.addEventListener('click', pick);
        pair.append(other);
      }
      card.row('File', pair);
    }
    for (const [key, label, unit] of [
      ...(isRecorded(gives) ? [['speed', 'Speed', '×'] as const] : []),
      ...(isSound(gives) ? [] : [['hz', 'Frequency', 'Hz'] as const]),
      ['volts', 'Peak to peak', 'V'],
      ['offset', 'Offset', 'V'],
    ] as const) {
      const [min, max] = GENERATOR_RANGE[key];
      card.row(
        label,
        numberField(
          card.live,
          () => now()[key] ?? 1,
          { min, max, step: key === 'speed' ? 0.05 : 0.1, unit, label },
          (v) => tools.setGenerator(id, { [key]: v }, true),
        ),
      );
    }
    card.row(
      '',
      checkbox(!now().off, 'Output on', (on) => tools.setGenerator(id, { off: !on }, true)),
    );
    card.reading('Giving', () => {
      const g = now();
      if (!sim.isOn || g.off || (g.wave === 'live' && !sim.live?.on)) return 'Nothing';
      const wired = ['OUT', 'GND'].every((hole) => sync.connectivity.members({ board: id, hole }).length > 1);
      if (!wired) return 'Its leads aren’t wired';
      return `${formatVolts(g.offset - g.volts / 2)} to ${formatVolts(g.offset + g.volts / 2)}`;
    });
  }

  /** What the rows for live input depend on. */
  private inputsKey(): string {
    const { live } = this.deps.sim;
    return live ? JSON.stringify([live.on, live.asking, live.input, live.inputs]) : '';
  }

  /** Which microphone or input a generator plays, and how that goes. A circuit never opens one by itself. */
  private inputRows(id: Id, card: Card): void {
    const { live } = this.deps.sim;
    if (!live)
      return void card.note('It plays what’s plugged into its maker’s computer, so nothing comes out of it here');
    if (!live.on) {
      const on = el('button', 'btn', live.asking ? 'Asking the browser' : 'Turn on');
      on.disabled = live.asking;
      on.addEventListener('click', () => void this.takeIn(id));
      card.row('Input', on);
      return;
    }
    const known = live.inputs.some((i) => i.id === live.input);
    card.row(
      'Input',
      select(
        [
          ...(known ? [] : [[live.input, 'The usual one'] as const]),
          ...live.inputs.map((i) => [i.id, i.name] as const),
        ],
        live.input,
        (input) => void this.takeIn(id, input),
        'Input',
      ),
    );
    card.reading('Hearing', () => {
      const loud = live.loudness;
      if (loud > 0.98) return 'Too loud, it’s cut off';
      return loud > 0.05 ? 'Loud enough' : loud > 0.004 ? 'Something quiet' : 'Nothing';
    });
    card.reading('Delay', () => {
      const { playing } = live;
      if (!playing) return this.deps.sim.isListening ? 'Over 100 ms' : 'Listen to a probe to hear it';
      if (playing.late) return 'Too slow to hear';
      return playing.delay ? `About ${Math.round(playing.delay * 1000)} ms` : 'Starting';
    });
  }

  /** Opens an input for generator `id` to play, which the browser asks about first. */
  private async takeIn(id: Id, input?: string): Promise<void> {
    const { sim, store, tools, toast } = this.deps;
    const wrong = await sim.live?.start(input);
    if (wrong) return toast(wrong);
    const g = store.doc.generators?.find((x) => x.id === id);
    if (!g) return sim.live?.stop();
    if (g.wave !== 'live') tools.setGenerator(id, generatorWave(g, 'live'), true);
    if (input === undefined) toast('Wear headphones, or it may howl', 7000);
  }

  private async loadSound(id: Id, file: File): Promise<void> {
    const read = await readSound(file);
    if (typeof read === 'string') return this.deps.toast(read);
    const { says, ...sound } = read;
    const g = this.deps.store.doc.generators?.find((x) => x.id === id);
    if (!g) return;
    this.deps.tools.setGenerator(id, { ...generatorWave(g, 'file'), ...sound }, true);
    this.deps.toast(says);
  }

  private meterCard(id: Id, card: Card): void {
    const { store, tools, sim } = this.deps;
    const meter = store.doc.meters!.find((x) => x.id === id)!;
    const reading = el('div', `reading${meter.mode === 'off' ? ' off' : ''}`);
    const value = el('span');
    const unit = el('small');
    reading.append(value, unit);
    const update = (): void => {
      const m = store.doc.meters?.find((x) => x.id === id);
      if (!m || m.mode === 'off') {
        setText(value, 'Off');
        setText(unit, '');
        return;
      }
      const d = meterDisplay(m.mode, sim.meterInputs(m));
      setText(value, d ? d.text.trim() : '');
      setText(unit, d ? `${d.unit}${d.flags?.beep ? ', connected' : ''}` : '');
    };
    update();
    card.slow(update);
    card.body.append(reading);
    card.row(
      'Mode',
      select(
        METER_MODES.map((mode) => [mode, MODE_NAMES[mode]] as const),
        meter.mode,
        (mode) => tools.setMeter(meter.id, mode),
        'Mode',
      ),
    );
    if ((meter.mode === 'acv' || meter.mode === 'hz') && !sim.isOn) card.note('Turn the power on to measure');
  }

  /** The rows for a part, selected (`part`) or about to be placed (`part` null). Returns the card's width. */
  private partBody(def: PartDef, part: PartDoc | null, card: Card): string {
    const { tools: t, sim } = this.deps;
    const live = !!part && sim.result.live;
    const value = part ? part.value : t.valueFor(def);
    switch (def.kind) {
      case 'dip':
        return this.chipBody(def, part, card);
      case 'led': {
        card.setting('Colour', capitalise(def.color), () =>
          swatches(LED_COLORS, def.color, (c) => {
            this.onLedColor(c);
            t.setLedColor(c);
          }),
        );
        card.setting('Size', `${value ?? 5} mm`, () =>
          choice(
            [
              [3, '3 mm'],
              [5, '5 mm'],
            ],
            value ?? 5,
            (v) => t.setValue(v),
          ),
        );
        if (live && part)
          card.reading('Current', () => {
            const current = sim.result.leds.get(part.id)?.current ?? 0;
            return current > 1e-5 ? formatAmount(current, 'A') : 'Off';
          });
        return '';
      }
      case 'resistor':
        this.resistance(value ?? 470, card);
        card.setting('Made for', formatWatts(def.watts), () =>
          select(
            RESISTOR_SIZES.map((d) => [d.id, formatWatts(d.watts)]),
            def.id,
            (id) => t.setDef(id),
            'Made for',
          ),
        );
        if (live && part) {
          const ohms = value ?? 470;
          const seen = (): { mean: number; rms: number } => sim.across(part.pins[0], part.pins[1]) ?? NOTHING;
          card.reading('Voltage', () => formatAmount(Math.abs(seen().mean), 'V'));
          card.reading('Current', () => formatAmount(Math.abs(seen().mean) / ohms, 'A'));
          card.reading('Heat', () => formatAmount(seen().rms ** 2 / ohms, 'W'));
        }
        return '';
      case 'network':
        card.note('Eight resistors with pin 1 common to all of them');
        card.setting('Resistance', formatOhms(value ?? 1000), () =>
          valueOrOther(NETWORK_VALUES, value ?? 1000, formatOhms, 'ohm', (v) => t.setValue(v), 'Resistance'),
        );
        card.fold('Pins', (into) => {
          const names = ['Common', ...Array.from({ length: 8 }, (_, i) => `R${i + 1}`)];
          into.append(pinList(names, part, this.deps, card, true, NETWORK_LAYOUT));
        });
        return '';
      case 'capacitor':
        card.setting('Capacitance', bothWays(value ?? 1e-6), () =>
          valueOrOther(capacitorValues(def), value ?? 1e-6, bothWays, 'farad', (v) => t.setValue(v), 'Capacitance'),
        );
        if (live && part) card.reading('Voltage', () => `${(sim.result.capacitors.get(part.id) ?? 0).toFixed(2)} V`);
        return '';
      case 'inductor':
        card.setting('Inductance', formatHenries(value ?? 10e-3), () =>
          valueOrOther(INDUCTOR_VALUES, value ?? 10e-3, formatHenries, 'henry', (v) => t.setValue(v), 'Inductance'),
        );
        card.row('Its wire', `${formatOhms(windingOhms(value ?? 10e-3))}`);
        if (live && part) {
          card.reading('Current', () => formatAmount(Math.abs(sim.result.inductors.get(part.id) ?? 0), 'A'));
          card.reading('Voltage', () => formatAmount(Math.abs(sim.across(part.pins[0], part.pins[1])?.mean ?? 0), 'V'));
        }
        return '';
      case 'diode':
        card.setting('Type', DIODES.find(([id]) => id === def.id)?.[1] ?? def.id, () =>
          select(DIODES, def.id, (id) => t.setDef(id), 'Type'),
        );
        if (live && part)
          card.reading('Voltage', () => formatAmount(sim.across(part.pins[0], part.pins[1])?.mean ?? 0, 'V'));
        return '';
      case 'transistor': {
        const kinds = transistors(def.pnp);
        card.setting('Type', kinds.find(([id]) => id === def.id)?.[1] ?? def.id, () =>
          select(kinds, def.id, (id) => t.setDef(id), 'Type'),
        );
        if (live && part) {
          const [emitter, , collector] = ebc(def, part.pins);
          const reading = () => sim.result.transistors.get(part.id) ?? { base: 0, collector: 0 };
          const busy = () => part.pins.map((pin) => sim.switching(pin)).find(Boolean);
          card.reading('Doing', () => {
            const sw = busy();
            if (sw) return `Switching, ${formatFrequency(sw.hz)}`;
            if (reading().collector < 1e-6) return 'Off';
            // Fully on, there's next to nothing left across it.
            return Math.abs(sim.across(collector, emitter)?.mean ?? 0) < 0.4 ? 'Fully on' : 'Partly on';
          });
          for (const [label, key] of [
            ['Into the base', 'base'],
            ['Through it', 'collector'],
          ] as const)
            card.reading(label, () => (busy() ? 'On and off' : formatAmount(reading()[key], 'A')));
        }
        const names = ebc(def, ['Emitter', 'Base', 'Collector']);
        card.fold('Pins', (into) => into.append(pinList(names, part, this.deps, card, true, transistorLayout(def))));
        return '';
      }
      case 'pot':
        card.setting('Resistance', formatOhms(value ?? 1e6), () =>
          valueOrOther(POT_VALUES, value ?? 1e6, formatOhms, 'ohm', (v) => t.setValue(v), 'Resistance'),
        );
        if (part) {
          this.knob(part.id, card);
        }
        card.fold('Pins', (into) =>
          into.append(pinList(['End', 'Wiper', 'End'], part, this.deps, card, true, POT_LAYOUT)),
        );
        return '';
      case 'button': {
        if (part) {
          const held = checkbox(sim.isHeld(part.id), 'Held down', (on) =>
            on ? sim.hold(part.id) : sim.unhold(part.id),
          );
          // Kept in step with the button, which a click on the board also lets go of.
          card.live(() => held.setAttribute('aria-checked', String(sim.isHeld(part.id))));
          card.body.append(held);
        }
        if (part && !card.readOnly) {
          const bounce = checkbox(bounces(part), 'Contacts bounce', (on) =>
            this.setPart(part.id, (p) => (p.state = on ? 1 : undefined)),
          );
          bounce.title =
            'A real button’s contacts open and shut a few times in the first milliseconds, so one press can count as several';
          card.body.append(bounce);
        }
        // Each pair of legs is joined inside (the two facing each other over the channel); pressing joins
        // the pairs. Drawn as on the board, whichever order its legs are listed in: the left pair down the
        // left, top then bottom, and the right pair up the right (pin 3 bottom right, 4 top right).
        const [[a, b], [c, d]] = part
          ? buttonPairs(part.pins)
          : [
              [0, 1],
              [2, 3],
            ];
        const shown = part ? { ...part, pins: [a, b, d, c].map((i) => part.pins[i]) } : null;
        card.fold('Pins', (into) =>
          into.append(pinList(['A', 'A', 'B', 'B'], shown, this.deps, card, false, BUTTON_LAYOUT)),
        );
        return '';
      }
      case 'slide': {
        const position = ((part?.state ?? 0) & 1) as 0 | 1;
        card.row(
          'Position',
          choice(
            [
              [0, 'Left'],
              [1, 'Right'],
            ],
            position,
            () => part && sim.toggleSwitch(part.id, 0),
            !part,
          ),
        );
        card.fold('Pins', (into) =>
          into.append(pinList(['Left', 'Common', 'Right'], part, this.deps, card, true, slideLayout(position))),
        );
        return '';
      }
      case 'pushswitch': {
        const position = ((part?.state ?? 0) & 1) as 0 | 1;
        card.row(
          'Position',
          choice(
            [
              [0, 'Out'],
              [1, 'In'],
            ],
            position,
            () => part && sim.toggleSwitch(part.id, 0),
            !part,
          ),
        );
        card.fold('Pins', (into) =>
          into.append(
            pinList(
              ['Out', 'Common', 'In', 'In', 'Common', 'Out'],
              part,
              this.deps,
              card,
              false,
              pushSwitchLayout(position),
            ),
          ),
        );
        return '';
      }
      case 'dipswitch': {
        const n = def.positions;
        if (part) card.row('Switches', String(n));
        else
          card.row(
            'Switches',
            choice(
              [
                [4, '4'],
                [8, '8'],
              ],
              n,
              (v) => t.setDef(`dip-switch-${v}`),
            ),
          );
        if (part) {
          const dips = el('div', 'dips');
          for (let k = 0; k < n; k++) {
            const on = ((part.state ?? 0) >> k) & 1;
            const b = el('button', `dipb${on ? ' on' : ''}`);
            b.setAttribute('aria-pressed', String(!!on));
            b.setAttribute('aria-label', `Switch ${k + 1}`);
            b.append(el('i'), document.createTextNode(String(k + 1)));
            b.addEventListener('click', () => sim.toggleSwitch(part.id, k));
            dips.append(b);
          }
          card.body.append(dips);
        }
        return '';
      }
      case 'display':
        card.setting('Type', `Common ${def.common}`, () =>
          select(
            [
              ['cathode', 'Common cathode'],
              ['anode', 'Common anode'],
            ],
            def.common,
            (common) => t.setDef(displayId(common, def.color)),
            'Type',
          ),
        );
        card.setting('Colour', capitalise(def.color), () =>
          swatches(LED_COLORS, def.color, (c) => t.setDef(displayId(def.common, c))),
        );
        card.fold('Pins', (into) => into.append(this.segmentLegend(def.common, part?.id ?? null)));
        return '';
      case 'bargraph':
        card.note('Pins 1–10 are the + legs, 11–20 the − legs');
        card.fold('Pins', (into) => {
          const n = def.segments;
          const names = Array.from({ length: 2 * n }, (_, i) => (i < n ? `${i + 1}+` : `${2 * n - i}−`));
          into.append(pinList(names, part, this.deps, card, false, barGraphLayout(n)));
        });
        return '';
      case 'lcd':
        card.note('16 characters on 2 lines, with an HD44780 controller');
        card.fold('Pins', (into) =>
          into.append(pinList(def.pinNames, part, this.deps, card, true, rowOfPads(def.pinNames.length))),
        );
        return '';
      case 'power':
        card.note('The − rails are always ground');
        for (const side of [0, 1] as const)
          card.row(
            side === 0 ? 'Top side' : 'Bottom side',
            choice(
              // In the order the jumper's pins are on the module: 3.3 V, Off, 5 V.
              POWER_JUMPERS.map((j, i) => [i, j.label] as const).reverse(),
              powerJumper(part?.state, side),
              (j) => part && sim.setPowerJumper(part.id, side, j),
            ),
          );
        return '';
      case 'nano':
      case 'uno':
        if (part) this.arduinoBody(def, part, card);
        card.fold('Pins', (into) =>
          into.append(
            pinList(
              def.pinNames,
              part,
              this.deps,
              card,
              false,
              def.kind === 'uno' ? UNO_LAYOUT : boardLayout(15, 'bottom'),
            ),
          ),
        );
        return '';
      case 'pico':
        if (part) this.picoBody(part, card);
        card.fold('Pins', (into) =>
          into.append(pinList(def.pinNames, part, this.deps, card, false, boardLayout(20, 'top'))),
        );
        return '';
      case 'esp32':
        if (part) {
          this.cable(part, card, '5 V on its 5V pin');
          this.doing(part.id, card);
          this.wifi(part.id, card);
        }
        card.fold('Pins', (into) =>
          into.append(pinList(def.pinNames, part, this.deps, card, false, boardLayout(19, 'bottom'))),
        );
        return '';
      case 'tft':
      case 'amp':
        if (part) {
          card.warnings(() => sim.moduleFaults(part.id));
          if (def.kind === 'tft') this.playButton(part.id, card);
        }
        card.fold('Pins', (into) =>
          into.append(pinList(def.pinNames, part, this.deps, card, true, rowOfPads(def.pinNames.length))),
        );
        return '';
      case 'module':
        card.note(def.subtitle);
        if (def.speed) {
          const { label, unit, choices, usual } = def.speed;
          card.setting(label, formatSpeed(value ?? usual, unit), () =>
            valueSelect(
              choices,
              value ?? usual,
              (v) => formatSpeed(v, unit),
              (v) => t.setValue(v),
              label,
            ),
          );
        }
        if (part) {
          const says = card.note('');
          card.live(() => {
            const text = sim.moduleSays(part.id);
            says.hidden = !text;
            setText(says, text);
          });
          for (const sense of def.senses ?? []) this.sense(part.id, sense, card);
          for (const [control, label] of def.does ?? [])
            card.body.append(this.pressing(`${part.id}:${control}`, label));
        }
        card.fold('Pins', (into) => {
          const n = def.pinNames.length;
          // One pinned like a chip is drawn like one.
          if (!BLOCK_LAYOUTS[def.id] && def.across?.pins === n)
            return into.append(pinList(def.pinNames, part, this.deps, card));
          const drawing = BLOCK_LAYOUTS[def.id] ?? rowOfPads(n);
          // One as wide as a chip's has pins down both sides, as the part itself does.
          into.append(pinList(def.pinNames, part, this.deps, card, drawing.width !== undefined, drawing));
        });
        return '';
    }
  }

  /** A button that presses one of a module's own controls for as long as it's held. */
  private pressing(control: string, label: string): HTMLElement {
    const { sim } = this.deps;
    const b = el('button', 'btn', label);
    const isKey = (e: KeyboardEvent): boolean => e.key === ' ' || e.key === 'Enter';
    const down = (): void => sim.press(control);
    const up = (): void => sim.release(control);
    b.addEventListener('pointerdown', (e) => e.button === 0 && down());
    b.addEventListener('keydown', (e) => isKey(e) && !e.repeat && down());
    b.addEventListener('keyup', (e) => isKey(e) && up());
    for (const over of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) b.addEventListener(over, up);
    return b;
  }

  /** What's round a sensor for it to notice, a row for each thing: set by hand, as nothing here is really there. */
  private sense(id: Id, sense: Sense, card: Card): void {
    const { store, sim } = this.deps;
    const now = (): number => store.doc.parts.find((p) => p.id === id)?.around?.[sense.key] ?? sense.usual;
    if (sense.choices) {
      card.row(
        sense.label,
        choice(sense.choices, now(), (v) => sim.setAround(id, { [sense.key]: v })),
      );
      return;
    }
    const pair = el('div', 'pair');
    if (sense.endless) {
      const step = (label: string, by: number): HTMLElement => {
        const b = el('button', 'btn', label);
        b.setAttribute('aria-label', by > 0 ? 'One click on' : 'One click back');
        b.addEventListener('click', () => sim.setAround(id, { [sense.key]: now() + by }));
        return b;
      };
      const count = el('span', 'unit w');
      pair.append(step('−', -sense.step), step('+', sense.step), count);
      card.row(sense.label, pair);
      card.live(() => setText(count, `${now()} ${sense.unit}`));
      return;
    }
    const slider = el('input', 'rng');
    slider.type = 'range';
    // One that goes by ratios slides along the powers of ten, and stops at two figures.
    const { byRatio } = sense;
    const place = (v: number): number => (byRatio ? Math.log10(v) : v);
    const value = (at: number): number => (byRatio ? Number((10 ** at).toPrecision(2)) : at);
    slider.min = String(place(sense.min));
    slider.max = String(place(sense.max));
    slider.step = byRatio ? 'any' : String(sense.step);
    slider.setAttribute('aria-label', sense.label);
    slider.addEventListener('input', () => sim.setAround(id, { [sense.key]: value(Number(slider.value)) }));
    const reads = el('span', 'unit w');
    pair.append(slider, reads);
    card.row(sense.label, pair);
    card.live(() => {
      if (document.activeElement !== slider) slider.value = String(place(now()));
      setText(reads, `${Number(now().toFixed(2)).toLocaleString('en')} ${sense.unit}`);
      if (byRatio) slider.setAttribute('aria-valuetext', reads.textContent);
    });
  }

  /** Resistance as a number and a unit, with the colour bands it gets. */
  private resistance(ohms: number, card: Card): void {
    const t = this.deps.tools;
    card.setting(
      'Resistance',
      formatOhms(ohms),
      () => valueField('ohm', ohms, (v) => t.setValue(v), 'Resistance').pair,
    );
    const bands = el('div', 'bands');
    resistorBands(ohms).forEach((band, i, all) => {
      const stripe = el('i');
      stripe.style.background = BAND_CSS[band] ?? '#888';
      if (i < all.length - 1 || all.length < 4) bands.append(stripe);
      else {
        bands.append(stripe);
        bands.append(el('em', '', band === 'gold' ? '±5%' : band === 'silver' ? '±10%' : ''));
      }
    });
    card.row('Bands', bands);
  }

  private chipBody(def: Extract<PartDef, { kind: 'dip' }>, part: PartDoc | null, card: Card): string {
    const model = CHIP_MODELS[def.id];
    card.note(CHIP_NOTES[def.id] ?? def.subtitle);
    const memory = !!model?.nonvolatile || def.id === '62256' || def.id === '74LS189';
    if (def.id === 'W65C02S') {
      if (part) this.cpuBody(part, card);
      card.fold('Pins', (into) => into.append(pinList(def.pinNames, part, this.deps, card)));
      return 'wide';
    }
    if (memory) {
      if (part) this.memoryBody(def, part, card);
      const inside = BLOCK_LAYOUTS[def.id];
      card.fold('Pins', (into) => into.append(pinList(def.pinNames, part, this.deps, card, false, inside)));
      return 'wide';
    }
    const gates = GATE_LAYOUTS[def.id] ?? BLOCK_LAYOUTS[def.id];
    card.fold('Pins', (into) => into.append(pinList(def.pinNames, part, this.deps, card, false, gates)));
    return '';
  }

  /** An EEPROM's or RAM's contents as a hex view, 8 bytes a row, with loading, saving and erasing. */
  private memoryBody(def: Extract<PartDef, { kind: 'dip' }>, part: PartDoc, card: Card): void {
    const { store, sim } = this.deps;
    const model = CHIP_MODELS[def.id];
    const rom = !!model?.nonvolatile;
    const size = rom ? model!.nonvolatile! : def.id === '62256' ? 32768 : 16;
    const nibbles = def.id === '74LS189';
    const clamp = (a: number): number => Math.max(0, Math.min(Math.max(0, size - 8), a & ~7));
    const from = (): number => clamp(this.memFrom.get(part.id) ?? 0);
    const setFrom = (a: number): void => {
      this.memFrom.set(part.id, clamp(a));
      at.value = hexDigits(from(), 4);
      draw();
    };

    const pair = el('div', 'pair');
    const at = el('input', 'inp mono');
    at.maxLength = 4;
    at.value = hexDigits(from(), 4);
    at.setAttribute('aria-label', 'Show from address');
    at.addEventListener('change', () => setFrom(parseInt(at.value, 16) || 0));
    at.addEventListener('keydown', (e) => e.key === 'Enter' && at.blur());
    const pages = el('div', 'grp');
    for (const [d, ic, label] of [
      [-64, 'chevl', 'Back'],
      [64, 'chevr', 'On'],
    ] as const) {
      const b = el('button');
      b.setAttribute('aria-label', label);
      b.append(icon(ic, true));
      b.addEventListener('click', () => setFrom(from() + d));
      pages.append(b);
    }
    pair.append(at, pages);
    if (size > 64) card.row('Show from', pair);

    const hex = el('div', 'hex');
    card.body.append(hex);
    let shown = '';
    const draw = (): void => {
      const now = store.doc.parts.find((p) => p.id === part.id);
      const bytes = now ? sim.memoryOf(now) : null;
      const start = from();
      let html = '';
      if (!bytes) html = '';
      else
        for (let r = 0; r < Math.min(8, Math.ceil((size - start) / 8)); r++) {
          const ad = start + r * 8;
          html += `<span class="a">${hexDigits(ad, 4)}</span>`;
          for (let i = 0; i < 8; i++) {
            const b = bytes[ad + i];
            html +=
              b === undefined
                ? '<span></span>'
                : `<span${b === 0xff && rom ? ' class="ff"' : ''}>${nibbles ? (b & 15).toString(16).toUpperCase() : hexDigits(b, 2)}</span>`;
          }
        }
      if (html === shown) return;
      shown = html;
      hex.hidden = !bytes;
      hex.innerHTML = html;
    };
    draw();
    card.slow(draw);
    if (!rom) {
      const none = card.note('Turn the power on to see what it holds');
      card.live(() => (none.hidden = !!sim.memoryOf(part)));
      return;
    }
    if (card.readOnly) return;

    const write = (bytes: Uint8Array, message: string): void => {
      store.update(
        (doc) => {
          const p = doc.parts.find((x) => x.id === part.id);
          if (p) p.data = encodeBytes(bytes);
        },
        { history: false },
      );
      this.deps.toast(message);
    };
    const ref = partRef(store.doc, part.id);
    const acts = el('div', 'grp cardgrp');
    const button = (label: string, run: () => void): void => {
      const b = el('button', '', label);
      b.addEventListener('click', run);
      acts.append(b);
    };
    button('Load file', () => this.deps.pickFile(part.id));
    button('Save', () => {
      const now = store.doc.parts.find((p) => p.id === part.id);
      const bytes = now && sim.memoryOf(now);
      if (bytes)
        download(
          `${safeFileName(store.doc.name, 'eeprom')}-${ref}.bin`,
          new Blob([bytes.slice()], { type: 'application/octet-stream' }),
        );
    });
    button('Erase', () => write(new Uint8Array(size).fill(0xff), `${ref} erased`));
    card.body.append(acts);
    const presets = ROM_PRESETS[size > 2048 ? 'big' : 'small'];
    const ready = select(
      [[-1, 'Pick one'], ...presets.map((p, i) => [i, p.label] as const)],
      -1,
      (i) => {
        const p = presets[i];
        if (p) write(p.make(), `${ref} ${p.done}`);
      },
      'Ready-made',
    );
    card.row('Ready-made', ready);
  }

  /** A 6502's registers and flags, live while running, and the way to its bus trace. */
  private cpuBody(part: PartDoc, card: Card): void {
    const { sim } = this.deps;
    const regs = el('div', 'regs');
    const names = ['A', 'X', 'Y', 'SP', 'PC'];
    const cells = names.map((n) => {
      const r = el('div', 'reg');
      const b = el('b');
      r.append(el('span', '', n), b);
      regs.append(r);
      return b;
    });
    const flags = el('div', 'flags');
    const letters = 'NV-BDIZC'.split('');
    const boxes = letters.map((l) => {
      const f = el('span', 'flag', l === '-' ? '–' : l);
      flags.append(f);
      return f;
    });
    card.body.append(regs);
    card.row('Flags', flags);
    const state = card.note('');
    const update = (): void => {
      const cpu = sim.cpuOf(part);
      const v = cpu
        ? [hexDigits(cpu.a, 2), hexDigits(cpu.x, 2), hexDigits(cpu.y, 2), hexDigits(cpu.sp, 2), hexDigits(cpu.pc, 4)]
        : names.map(() => '');
      cells.forEach((c, i) => setText(c, v[i]));
      boxes.forEach((b, i) => b.classList.toggle('on', !!cpu && !!(cpu.p & (0x80 >> i))));
      setText(
        state,
        !cpu
          ? 'Turn the power on to see it run'
          : cpu.stopped
            ? 'Stopped'
            : cpu.waiting
              ? 'Waiting for an interrupt'
              : cpu.resetLow
                ? 'Held in reset'
                : '',
      );
      state.hidden = !state.textContent;
    };
    update();
    card.slow(update);
    const bus = el('button', 'wbtn');
    bus.append(icon('trace', true), document.createTextNode('Show the bus trace'));
    bus.addEventListener('click', () => this.deps.showBus());
    card.body.append(bus);
  }

  /** The way into Code, first on the card of everything that runs a program, with what it runs now. */
  private codeButton(part: PartDoc, card: Card): void {
    const program = programmable(part);
    if (!program) return;
    const { store, sim } = this.deps;
    const b = el('button', 'codebtn');
    b.append(
      icon(program.terminal ? 'terminal' : 'code', true),
      el('b', '', program.terminal ? 'Terminal' : 'Code'),
      el('span', '', program.runs({ store, sim, part })),
    );
    b.addEventListener('click', () => this.deps.openCode(part.id));
    card.body.append(b);
  }

  /** A Pico: how it's doing, and what its program says goes where. */
  private picoBody(part: PartDoc, card: Card): void {
    const { sim } = this.deps;
    const program = sim.picoProgram(part.id);
    this.cable(part, card, '1.8 to 5.5 V on VSYS');
    this.doing(part.id, card);
    this.playButton(part.id, card);
    if (program?.pins.length)
      card.fold('Wiring', (into) => {
        for (const { gpio, label } of program.pins) card.row(`GP${gpio}`, label, into);
      });
  }

  private doing(id: Id, card: Card): void {
    const { sim } = this.deps;
    card.reading('Doing', () => (sim.isOn ? sim.boardStatus(id) || 'Starting' : 'Nothing, the power is off'));
  }

  /** The network it can join, and the page it serves there. */
  private wifi(id: Id, card: Card): void {
    const { sim, openPage } = this.deps;
    card.reading('WiFi', () => wifiSays(sim, id));
    card.note(`The network here is ${ESP32_WIFI.ssid}. Its password is ${ESP32_WIFI.password}.`);
    const acts = el('div', 'grp cardgrp');
    const open = el('button', '', 'Open its web page');
    open.addEventListener('click', () => openPage(id));
    acts.append(open);
    card.body.append(acts);
  }

  /** Opens what the Pico behind part `id` draws, big, with the keyboard going to it. */
  private playButton(id: Id, card: Card): void {
    const { sim } = this.deps;
    const acts = el('div', 'grp cardgrp');
    const play = el('button', '', 'Full screen');
    play.addEventListener('click', () => {
      const pico = sim.picoOf(id);
      if (pico) openPicoScreen(sim, pico);
    });
    const update = (): void => {
      const fault = sim.screenFault(id);
      play.disabled = !!fault;
      play.title = fault;
    };
    update();
    card.live(update);
    acts.append(play);
    card.body.append(acts);
  }

  /** What a Nano's built-in EEPROM programmer writes, and what it's doing. */
  private setPart(id: Id, change: (p: PartDoc) => void): void {
    this.deps.store.update((doc) => {
      const p = doc.parts.find((x) => x.id === id);
      if (p) change(p);
    });
  }

  /** A microcontroller's USB cable: with it out, it needs power of its own. */
  private cable(part: PartDoc, card: Card, power: string): void {
    if (card.readOnly) {
      if (part.unplugged) card.row('USB', 'Unplugged');
      return;
    }
    const usb = checkbox(!part.unplugged, 'USB plugged in', (on) => this.setPart(part.id, (p) => plugUsb(p, on)));
    usb.title = `With it out, power it from ${power}`;
    card.body.append(usb);
  }

  private arduinoBody(def: PartDef, part: PartDoc, card: Card): void {
    const { sim } = this.deps;
    const set = (change: (p: PartDoc) => void): void => this.setPart(part.id, change);
    const jack = boardOf(def)?.jack;
    this.cable(part, card, `7 to 12 V ${jack ? 'in its barrel jack or ' : ''}on VIN, or 5 V on the 5V pin`);
    if (jack)
      card.row(
        'Barrel jack',
        valueSelect(
          [0, ...jack.usual],
          part.jack ?? 0,
          (v) => (v ? `${v} V` : 'Empty'),
          (v) => set((p) => plugJack(p, v)),
          'Barrel jack',
        ),
      );
    const sketch = sketchOf(part);
    if (!part.firmware && sketch.usesImage) {
      const value = part.value ?? 0;
      const titles: [number, string][] = IMAGES.map((img, i) => [i, img.title]);
      if (value === CUSTOM_IMAGE) titles.push([CUSTOM_IMAGE, 'A file you loaded']);
      // The last choice opens a file to program instead of a ready-made image.
      titles.push([-1, 'Load a file']);
      const images = select(
        titles,
        value,
        (i) => {
          if (i >= 0) return set((p) => (p.value = i));
          images.value = String(value);
          syncSelect(images);
          this.deps.pickFile(part.id);
        },
        'Image',
      );
      card.setting('Image', titles.find(([i]) => i === value)?.[1] ?? 'None', () => images);
    }
    card.reading('Doing', () => (sim.isOn ? sim.arduinoStatus(part.id) : 'Nothing, the power is off'));
  }

  /** A potentiometer's knob as a slider, following the knob when it's turned on the board. */
  private knob(id: Id, card: Card): void {
    const { store, sim } = this.deps;
    const pair = el('div', 'pair');
    const slider = el('input', 'rng');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '1000';
    slider.setAttribute('aria-label', 'Knob');
    slider.addEventListener('input', () => sim.setKnob(id, Number(slider.value)));
    const percent = el('span', 'unit w');
    pair.append(slider, percent);
    card.row('Knob', pair);
    card.live(() => {
      const at = store.doc.parts.find((p) => p.id === id)?.state ?? 500;
      if (document.activeElement !== slider) slider.value = String(at);
      setText(percent, `${Math.round(at / 10)} %`);
    });
  }

  /** Which pin drives which segment, lit while the display shows it. As seen from above. */
  private segmentLegend(common: 'cathode' | 'anode', id: Id | null): HTMLElement {
    const grid = el('div', 'segs');
    const cells: HTMLElement[] = [];
    for (let pin = 1; pin <= 10; pin++) {
      const s = SEGMENT_PINS.indexOf(pin);
      const cell = el('span');
      cell.append(
        el('b', '', s >= 0 ? SEGMENT_NAMES[s] : common === 'cathode' ? 'COM −' : 'COM +'),
        el('small', '', String(pin)),
      );
      cells[pin] = cell;
    }
    // The top row of pins, the digit, and the bottom row, as the part lies on the board.
    const { svg, segments: drawn } = digitDrawing(SEGMENT_NAMES);
    grid.append(...[10, 9, 8, 7, 6].map((pin) => cells[pin]), svg, ...[1, 2, 3, 4, 5].map((pin) => cells[pin]));
    if (id)
      this.live.push(() => {
        const segments = this.deps.sim.result.segments.get(id);
        SEGMENT_PINS.forEach((pin, s) => {
          const lit = (segments?.[s]?.brightness ?? 0) > 0.05;
          cells[pin].classList.toggle('lit', lit);
          drawn[s].classList.toggle('lit', lit);
        });
      });
    return grid;
  }
}

/** A row of colour squares, as in the wire card. `keys`: show 1, 2, 3… in the tooltips. */
function swatches<C extends keyof typeof WIRE_CSS>(
  colors: readonly C[],
  current: C,
  pick: (c: C) => void,
  keys = false,
): HTMLElement {
  const sw = el('div', 'wsw');
  colors.forEach((c, i) => {
    const b = el('button', c === current ? 'on' : '');
    b.style.background = WIRE_CSS[c];
    b.dataset.tip = capitalise(c);
    if (keys) b.dataset.key = String(i + 1);
    b.setAttribute('aria-label', capitalise(c));
    b.addEventListener('click', () => pick(c));
    sw.append(b);
  });
  return sw;
}

/** Whether a part turns or flips with R. */
/** What the part is for, folded under About, with a link to its datasheet when it has one. */
function aboutFold(def: PartDef, card: Card, open: boolean): void {
  const about = aboutPart(def);
  if (!about) return;
  card.fold(
    'About',
    (into) => {
      into.append(el('p', 'about', about.text));
      if (about.datasheet) {
        const a = el('a', 'datasheet');
        a.href = about.datasheet;
        a.target = '_blank';
        a.rel = 'noopener';
        a.append(icon('book', true), document.createTextNode('Datasheet'), icon('launch', true));
        into.append(a);
      }
    },
    open,
  );
}

function turns(def: PartDef): boolean {
  return def.kind !== 'power';
}

/**
 * A chip's pins in two columns, as on a datasheet's top view, with each pin's level while running.
 * Pointing at a pin of a part on the desk lights its leg there.
 */
function pinList(
  names: readonly string[],
  part: PartDoc | null,
  deps: InspectorDeps,
  card: Card,
  inLine = false,
  gates?: GateLayout | BlockLayout,
): HTMLElement {
  const n = names.length;
  const block = gates && !('gates' in gates) ? gates : undefined;
  const left = block?.left ?? Math.ceil(n / 2);
  const down = Math.max(left, n - left);
  // Drawn like a datasheet's top view: the package in the middle, pin 1 by the notch at top left,
  // numbers inside, names outside. Parts with one row of pins (the screen) get a strip down the left.
  const wide = gates && !('width' in gates && gates.width);
  const list = el('div', inLine ? 'pinl inline' : wide ? 'pinl dip gated' : 'pinl dip');
  const body = el('div', 'pkg');
  body.style.gridRow = `1 / span ${inLine ? n : down}`;
  // Logic chips show their gates (or blocks, for a mux or a register) inside the outline, wired to their pins.
  if (gates) body.append('gates' in gates ? gatesDrawing(gates, n) : blockDrawing(gates, inLine ? n : down));
  if (!inLine && !(gates && 'notch' in gates && gates.notch === false)) body.append(el('span', 'notch'));
  list.classList.toggle('on-desk', !!part);
  list.append(body);
  const marks: (HTMLElement | null)[] = [];
  const rows: HTMLElement[] = [];
  const cell = (i: number, side: 'l' | 'r', row: number): void => {
    const d = el('div', side);
    const lv = el('span', 'lv');
    lv.hidden = true;
    // Numbers in a column with two-digit ones get a leading 0, so the names line up.
    const wide = side === 'r' ? n >= 10 : left >= 10;
    const name = barred('b', '', names[i]);
    d.append(name, el('i', '', block?.named ? '' : String(i + 1).padStart(wide ? 2 : 1, '0')), lv);
    // The full name as a tooltip, only when it's cut short; otherwise it would just repeat the row.
    d.addEventListener('pointerenter', () => {
      if (name.scrollWidth > name.clientWidth) d.title = names[i].replace(/̄/g, '');
      else d.removeAttribute('title');
    });
    d.style.gridRow = String(row + 1);
    // Pointing at a pin lights its leg on the desk.
    if (part) {
      d.addEventListener('pointerenter', () => deps.tools.pointCardPins(part.id, [i]));
      d.addEventListener('pointerleave', () => deps.tools.pointCardPins(null));
    }
    marks[i] = lv;
    rows[i] = d;
    list.append(d);
  };
  if (inLine) for (let i = 0; i < n; i++) cell(i, 'r', i);
  else
    for (let r = 0; r < down; r++) {
      const mine = r - (down - left);
      if (mine >= 0) cell(mine, 'l', r);
      const other = n - 1 - r;
      if (other >= left) cell(other, 'r', r);
    }
  if (part) {
    const { sim } = deps;
    const changed = names.map(() => -Infinity);
    const swingOf = (ref: HoleRef): Switching | null => (sim.result.live ? sim.switching(ref) : null);
    card.slow(() => {
      // Said when it's pointed at, so it needn't keep up with every change.
      part.pins.forEach((ref, i) => {
        const m = marks[i];
        const v = sim.result.live ? sim.result.volts(ref) : null;
        if (!m || v === null) return;
        const sw = swingOf(ref);
        const says = sw ? describeSwitching(sw) : !Number.isFinite(v) ? 'Floating' : `${v.toFixed(2)} V`;
        if (m.title !== says) m.title = says;
      });
    });
    card.live(() => {
      // The pin the pointer is on, on the desk, is lit here too.
      const at = deps.tools.pointedPin;
      rows.forEach((row, i) => row.classList.toggle('hot', at?.id === part.id && at.pin === i));
      const live = sim.result.live;
      const now = performance.now();
      part.pins.forEach((ref, i) => {
        const m = marks[i];
        if (!m) return;
        const v = live ? sim.result.volts(ref) : null;
        m.hidden = v === null;
        if (v === null) return;
        const lvl = swingOf(ref) ? 'sw' : levelOf(v).cls;
        const cls = `lv${lvl ? ` ${lvl}` : ''}`;
        // One right at the edge of a level is over it and back all the time: each mark holds long enough to be seen.
        if (m.className === cls || (sim.isOn && !sim.isPaused && now - changed[i] < READING_MS)) return;
        changed[i] = now;
        m.className = cls;
      });
    });
  }
  return list;
}

/** Loads a .bin or Intel HEX image into an EEPROM, or as a Nano's image to program. Resolves to what to tell the user. */
export async function loadRomFile(store: Store, id: Id, file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const size = CHIP_MODELS[store.doc.parts.find((x) => x.id === id)?.def ?? '']?.nonvolatile ?? 2048;
  const bytes = parseRomImage(new Uint8Array(buffer), size);
  store.update(
    (doc) => {
      const p = doc.parts.find((x) => x.id === id);
      if (!p) return;
      p.data = encodeBytes(bytes);
      if (isAtmega(PARTS[p.def])) p.value = CUSTOM_IMAGE;
    },
    { history: false },
  );
  const cut = buffer.byteLength > size && !file.name.endsWith('.hex');
  return `Loaded ${file.name}${cut ? ` (the first ${size / 1024} KB)` : ''}`;
}
