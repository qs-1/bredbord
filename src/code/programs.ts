// What each programmable part runs, and how it gets there: the one list the cards, the Code panel and the
// phone app go by. A part on it has a Code button on its card, and Code shows whatever its entry has: an
// editor (`code`), ready-made programs to choose from, a file to load, facts, a serial monitor.

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import { AsmError } from '../engine/asm65c02';
import type { PartDoc } from '../engine/circuit';
import { PARTS } from '../engine/parts';
import { encodeBytes } from '../engine/roms';
import { buildRom, COUNTER_SOURCE } from '../engine/roms6502';
import { CHIP_MODELS } from '../engine/sim/chips';
import { keyName, uf2Blocks } from '../engine/sim/pico/program';
import { parseFirmwareHex, SKETCHES, sketchOf } from '../engine/sim/nano';
import { ASM6502 } from './asm6502';
import type { Language } from './language';
import type { Choice, Fact, Problem } from './protocol';

/** A part on the desk, and what its program can be read from and put into. */
export interface Bench {
  readonly store: Store;
  readonly sim: Simulation;
  readonly part: PartDoc;
}

/** Code made into what the part holds, or why it can't be. */
export interface Build {
  problems: Problem[];
  /** What goes into the part; null when there's nothing to put there. */
  image: string | null;
  /** How big and where: "12 bytes at $8000–$800B". */
  about: string;
}

export interface Programmable {
  /** What it runs, in a few words, for its card's Code button. */
  runs(bench: Bench): string;
  /** It runs code written here. */
  code?: {
    language: Language;
    /** What the editor starts with before anything's been written. */
    starter: string;
    /** The button that puts the code into the part. */
    action: string;
    build(source: string, part: PartDoc): Build;
    /** Whether the part holds this image already, and how to put it there. */
    holds(part: PartDoc, image: string): boolean;
    write(part: PartDoc, image: string): void;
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

const hex4 = (n: number): string => `$${n.toString(16).toUpperCase().padStart(4, '0')}`;

/** An EEPROM with room for a 6502's program. */
const EEPROM: Programmable = {
  runs: () => ASM6502.name,
  code: {
    language: ASM6502,
    starter: COUNTER_SOURCE.join('\n'),
    action: 'Write to chip',
    build(source, part) {
      try {
        const { rom, start, end } = buildRom(source.split(/\r?\n/), CHIP_MODELS[part.def]?.nonvolatile);
        if (end < start) return { problems: [], image: null, about: '' };
        const size = end - start + 1;
        return {
          problems: [],
          image: encodeBytes(rom),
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

const SKETCH_NOTES: Readonly<Record<string, string>> = {
  'EEPROM programmer': 'Writes an image into a 28C16 wired to it',
  'EEPROM reader': 'Reads a 28C16 and prints it on the serial monitor',
  Blink: 'Blinks the L LED once a second',
};

/** The choice that's a file of the person's own. */
const OWN = 'own';

const NANO: Programmable = {
  runs: ({ part }) => (part.firmware ? (part.firmwareName ?? 'Own .hex file') : sketchOf(part).title),
  choices: {
    label: 'Sketch',
    list: ({ part }) => [
      ...SKETCHES.map((s, i) => ({
        id: String(i),
        title: s.title,
        note: SKETCH_NOTES[s.title] ?? '',
        on: !part.firmware && sketchOf(part) === s,
      })),
      {
        id: OWN,
        title: 'Own .hex file',
        note: (part.firmware && part.firmwareName) || 'Compiled for an ATmega328P',
        on: !!part.firmware,
        file: true,
      },
    ],
    pick: (bench, id) =>
      change(bench, (p) => {
        if (!SKETCHES[Number(id)]) return;
        delete p.firmware;
        delete p.firmwareName;
        p.state = Number(id);
      }),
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
};

const PICO: Programmable = {
  runs: ({ sim, part }) => sim.picoProgram(part.id)?.name || sim.picoFirmwareName(part.id) || '',
  choices: {
    label: 'Program',
    list({ sim, part }) {
      const own = sim.picoFirmwareName(part.id);
      return [
        { id: 'doom', title: 'Doom', note: 'On a 1.8" TFT screen', on: !own },
        { id: OWN, title: 'Own .uf2 file', note: own ?? 'Not saved with the circuit', on: !!own, file: true },
      ];
    },
    pick: ({ sim, part }) => sim.setPicoFirmware(part.id, null, ''),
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
};

/** How a part is programmed, or null if it isn't. */
export function programmable(part: PartDoc): Programmable | null {
  const kind = PARTS[part.def]?.kind;
  if (kind === 'nano') return NANO;
  if (kind === 'pico') return PICO;
  return (CHIP_MODELS[part.def]?.nonvolatile ?? 0) >= 8192 ? EEPROM : null;
}
