// What each programmable part runs, and how it gets there: the one list the cards, the Code panel and the
// phone app go by. A part on it has a Code button on its card, and Code shows whatever its entry has: an
// editor (`code`), ready-made programs to choose from, a file to load, facts, a serial monitor. The serial adapter is
// on it too, for its terminal.

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import { AsmError } from '../engine/asm65c02';
import type { PartDoc } from '../engine/circuit';
import { formatSpeed, PARTS, speedOf } from '../engine/parts';
import { encodeBytes } from '../engine/roms';
import { buildRom, COUNTER_SOURCE } from '../engine/roms6502';
import { CHIP_MODELS } from '../engine/sim/chips';
import { checkMicroPython } from '../engine/sim/pico/check';
import { ESP32_WIFI } from '../engine/sim/esp32/core';
import { mainOf } from '../engine/sim/board/run';
import { ownUf2, PICO_FIRMWARE, picoFirmware, setOwnUf2, type PicoFirmware } from '../engine/sim/pico/chip';
import { keyName, uf2Blocks } from '../engine/sim/pico/program';
import { parseFirmwareHex, sketchImage, sketchOf } from '../engine/sim/nano';
import { ARDUINO } from './arduino/arduino';
import { compileSketch } from './arduino/compiler';
import type { SketchBoard } from './arduino/sketch';
import { EXAMPLES, programmer } from './arduino/examples';
import { ASM6502 } from './asm6502';
import type { Language } from './language';
import { ESP32_PYTHON, PYTHON } from './python';
import type { Choice, Fact, Problem } from './protocol';

/** A part on the desk, and what its program can be read from and put into. */
export interface Bench {
  readonly store: Store;
  readonly sim: Simulation;
  readonly part: PartDoc;
}

/** How long building has to go: a word for what it's doing, "Compiling". */
export type Progress = (doing: string) => void;

/** Code made into what the part holds, or why it can't be. */
export interface Build {
  problems: Problem[];
  /** What goes into the part; null when there's nothing to put there. */
  image: string | null;
  /** How big and where: "12 bytes at $8000–$800B". */
  about: string;
  /** Nothing's wrong with the code: what builds it couldn't be had. Writing tries again. */
  unavailable?: boolean;
}

export interface Programmable {
  /** What it runs, in a few words, for its card's Code button. */
  runs(bench: Bench): string;
  /** It runs code written here. */
  code?: {
    language: Language;
    /** What the editor starts with before anything's been written. */
    starter(part: PartDoc): string;
    /** The code it really runs, whatever has been typed since, or null if all there is of it is what was compiled. */
    own(part: PartDoc): string | null;
    /** Whether what's on it was made from this code, where that can be told without a compiler. */
    madeFrom?(part: PartDoc, source: string): boolean;
    /** What the part is called when saying whether the code is on it: "chip". */
    on: string;
    /** The button that puts the code into the part. */
    action: string;
    /** A promise when it takes a while; that gives null if newer code took its place. */
    build(source: string, part: PartDoc, progress: Progress): Build | Promise<Build | null>;
    /** Whether the part holds this image already, and how to put it there. */
    holds(part: PartDoc, image: string): boolean;
    write(part: PartDoc, image: string): void;
    /** Whether it runs the code now, rather than one of its `choices`; it does if not said. */
    runsCode?(part: PartDoc): boolean;
    /** Where the code it holds stopped with an error when it ran, if it did. */
    stopped?(bench: Bench): Problem | null;
  };
  /** Programs to choose from instead. Choosing one marked `file` asks for a file. */
  choices?: {
    label: string;
    list(bench: Bench): Choice[];
    pick(bench: Bench, id: string): void;
  };
  /** A compiled program from a file. `load` throws, with what to tell the person, if it isn't one. */
  file?: { label: string; accept: string; load(bench: Bench, bytes: Uint8Array, name: string): void };
  facts?(bench: Bench): Fact[];
  /** What it has printed, or null with the power off. */
  serial?(bench: Bench): string | null;
  /** Sends it what's typed into the serial monitor. */
  type?(bench: Bench, text: string): void;
  /** It's a terminal: nothing to program, but somewhere to type. */
  terminal?: true;
}

/** Changes the part in the circuit. */
const change = ({ store, part }: Bench, edit: (p: PartDoc) => void, history = true): void =>
  store.update(
    (doc) => {
      const p = doc.parts.find((x) => x.id === part.id);
      if (p) edit(p);
    },
    { history, work: true },
  );

/** An EEPROM's bytes with this code in it, or null when there's none in it. Throws what's wrong with it. */
function assembled(source: string, part: PartDoc): { image: string; start: number; end: number } | null {
  const { rom, start, end } = buildRom(source.split(/\r?\n/), CHIP_MODELS[part.def]?.nonvolatile);
  return end < start ? null : { image: encodeBytes(rom), start, end };
}

const hex4 = (n: number): string => `$${n.toString(16).toUpperCase().padStart(4, '0')}`;

/** An EEPROM with room for a 6502's program. */
const EEPROM: Programmable = {
  runs: () => ASM6502.name,
  code: {
    language: ASM6502,
    starter: () => COUNTER_SOURCE.join('\n'),
    own: () => null,
    madeFrom(part, source) {
      try {
        return assembled(source, part)?.image === part.data;
      } catch {
        return false;
      }
    },
    on: 'chip',
    action: 'Write to chip',
    build(source, part) {
      try {
        const made = assembled(source, part);
        if (!made) return { problems: [], image: null, about: '' };
        const { image, start, end } = made;
        const size = end - start + 1;
        return {
          problems: [],
          image,
          about: `${size} ${size === 1 ? 'byte' : 'bytes'} at ${hex4(start)}–${hex4(end)}`,
        };
      } catch (err) {
        const problems =
          err instanceof AsmError
            ? err.all.map((e) => ({ line: e.line, text: e.reason }))
            : [{ line: 0, text: err instanceof Error ? err.message : String(err) }];
        return { problems, image: null, about: '' };
      }
    },
    holds: (part, image) => part.data === image,
    write: (part, image) => void (part.data = image),
  },
};

/** The choice that's a file of the person's own. */
const OWN = 'own';

/** Asked for many times a second while the circuit runs. Parts are replaced when they change. */
const sources = new WeakMap<PartDoc, string>();

/** The Arduino code for the sketch an Arduino comes with, the EEPROM programmer with the bytes it's set to write. */
function sketchSource(part: PartDoc): string {
  let source = sources.get(part);
  if (source === undefined) {
    const sketch = sketchOf(part);
    source = sketch.usesImage
      ? programmer(sketchImage(part))
      : (EXAMPLES.find((e) => e.title === sketch.title) ?? EXAMPLES[0]).source;
    sources.set(part, source);
  }
  return source;
}

/** An ATmega328P's RAM. */
const RAM = 2048;

/** An Arduino called `name` with an ATmega328P: `flash` is what its bootloader leaves of the chip's 32 KB. */
const arduino = (name: string, board: SketchBoard, flash: number): Programmable => ({
  runs: ({ part }) => (part.firmware ? (part.firmwareName ?? ARDUINO.name) : sketchOf(part).title),
  code: {
    language: ARDUINO,
    starter: sketchSource,
    own: (part) => (part.firmware ? null : sketchSource(part)),
    action: `Write to ${name}`,
    on: name,
    async build(source, _part, progress) {
      progress('Compiling');
      const done = await compileSketch(source, board, (got) =>
        progress(got < 1 ? `Getting the compiler, ${Math.floor(got * 100)} %` : 'Compiling'),
      );
      if (!done) return null;
      const problems = done.diagnostics.filter((d) => d.error).map(({ line, text }) => ({ line, text }));
      const { image, ram } = done;
      if (!image) return { problems, image: null, about: '' };
      if (image.length > flash)
        problems.push({ line: 0, text: `Too big: ${image.length} bytes, and the ${name} has room for ${flash}` });
      if (ram > RAM) problems.push({ line: 0, text: `Its variables take ${ram} bytes, and the ${name} has ${RAM}` });
      return {
        problems,
        image: problems.length ? null : encodeBytes(image),
        about: `${image.length.toLocaleString('en')} bytes (${Math.round((image.length / flash) * 100)} % of its flash), ${ram.toLocaleString('en')} bytes of RAM`,
      };
    },
    holds: (part, image) => part.firmware === image,
    write(part, image) {
      part.firmware = image;
      delete part.firmwareName;
    },
  },
  file: {
    label: 'Load .hex',
    accept: '.hex,text/plain',
    load(bench, bytes, name) {
      const firmware = encodeBytes(parseFirmwareHex(new TextDecoder().decode(bytes)));
      change(
        bench,
        (p) => {
          p.firmware = firmware;
          p.firmwareName = name;
        },
        false,
      );
    },
  },
  serial: ({ sim, part }) => (sim.isOn ? (sim.result.mcus.get(part.id)?.serial ?? '') : null),
  type: ({ sim, part }, text) => sim.typeSerial(part.id, text),
});
const NANO = arduino('Nano', 'NANO', 30720);
const UNO = arduino('Uno', 'UNO', 32256);

/** MicroPython on a board called `name`: main.py is what's kept in the circuit. */
const micropython = (language: Language, name: string): NonNullable<Programmable['code']> => ({
  language,
  starter: (part) => mainOf(part) ?? language.examples![0].source,
  own: mainOf,
  // What's on it is shown instead, if there's anything.
  madeFrom: (part) => mainOf(part) !== null,
  on: name,
  action: `Save to ${name}`,
  async build(source, _part, progress) {
    progress('Checking');
    const problems = await checkMicroPython(source);
    const bytes = new TextEncoder().encode(source);
    return {
      problems,
      image: problems.length ? null : encodeBytes(bytes),
      about: `main.py, ${bytes.length.toLocaleString('en')} bytes`,
    };
  },
  holds: (part, image) => part.data === image,
  write: (part, image) => void (part.data = image),
  stopped: ({ sim, part }) => (sim.isOn ? (sim.result.mcus.get(part.id)?.error ?? null) : null),
});

const ESP32: Programmable = {
  runs: () => ESP32_PYTHON.name,
  code: micropython(ESP32_PYTHON, 'ESP32'),
  facts: () => [
    {
      title: 'WiFi',
      rows: [
        ['Name', ESP32_WIFI.ssid],
        ['Password', ESP32_WIFI.password],
      ],
    },
  ],
  serial: ({ sim, part }) => (sim.isOn ? (sim.result.mcus.get(part.id)?.serial ?? '') : null),
  type: ({ sim, part }, text) => sim.typeSerial(part.id, text),
};

const PICO: Programmable = {
  runs: ({ sim, part }) => sim.picoFirmwareName(part.id) ?? (sim.picoProgram(part.id)?.name || PYTHON.name),
  code: {
    ...micropython(PYTHON, 'Pico'),
    runsCode: (part) => picoFirmware(part) === 'micropython' && !ownUf2(part.id),
    write(part, image) {
      part.data = image;
      delete part.state;
      setOwnUf2(part.id, null);
    },
  },
  choices: {
    label: 'Runs',
    list({ sim, part }) {
      const own = sim.picoFirmwareName(part.id);
      const firmware = picoFirmware(part);
      return [
        {
          id: 'micropython',
          title: 'MicroPython',
          note: 'The code here, as main.py',
          on: !own && firmware === 'micropython',
        },
        { id: 'doom', title: 'Doom', note: 'On a 1.8" TFT screen', on: !own && firmware === 'doom' },
        { id: OWN, title: 'Own .uf2 file', note: own ?? 'Not saved with the circuit', on: !!own, file: true },
      ];
    },
    pick(bench, id) {
      const state = PICO_FIRMWARE.indexOf(id as PicoFirmware);
      if (state < 0) return;
      bench.sim.setPicoFirmware(bench.part.id, null, '');
      change(bench, (p) => {
        if (state) p.state = state;
        else delete p.state;
      });
    },
  },
  file: {
    label: 'Load .uf2',
    accept: '.uf2',
    load({ sim, part }, bytes, name) {
      if (!uf2Blocks(bytes).length) throw new Error(`${name} isn't a .uf2 for the Pico`);
      sim.setPicoFirmware(part.id, bytes, name);
    },
  },
  facts({ sim, part }) {
    const program = sim.picoProgram(part.id);
    return [
      { title: 'Wiring', rows: (program?.pins ?? []).map((p) => [`GP${p.gpio}`, p.label]) },
      { title: 'Keys', rows: (program?.keys ?? []).map((k) => [keyName(k.code), k.does]) },
    ];
  },
  serial: ({ sim, part }) => (sim.isOn ? (sim.result.mcus.get(part.id)?.serial ?? '') : null),
  type: ({ sim, part }, text) => sim.typeSerial(part.id, text),
};

const TERMINAL: Programmable = {
  runs: ({ part }) => formatSpeed(speedOf(part), 'baud'),
  terminal: true,
};

/**
 * The code a part really runs, for somebody who came to read it, or why there's none. The editor would open on what was
 * typed last or on an example instead, which needn't be what's running. `unlike` says so where that can be told.
 */
export function sourceOf(part: PartDoc): { source: string; unlike?: string } | { missing: string } | null {
  const code = programmable(part)?.code;
  if (!code || !(code.runsCode?.(part) ?? true)) return null;
  const source = code.own(part) ?? part.source ?? null;
  if (source !== null)
    return (code.madeFrom?.(part, source) ?? true)
      ? { source }
      : { source, unlike: `What’s on the ${code.on} isn’t made from this code` };
  return { missing: part.data || part.firmware ? 'Its code didn’t come with the circuit' : 'There’s no program on it' };
}

/** How a part is programmed, or null if it isn't. */
export function programmable(part: PartDoc): Programmable | null {
  if (part.def === 'usb-serial') return TERMINAL;
  const kind = PARTS[part.def]?.kind;
  if (kind === 'nano') return NANO;
  if (kind === 'uno') return UNO;
  if (kind === 'pico') return PICO;
  if (kind === 'esp32') return ESP32;
  return (CHIP_MODELS[part.def]?.nonvolatile ?? 0) >= 8192 ? EEPROM : null;
}
