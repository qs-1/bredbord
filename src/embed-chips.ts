// What the phone app's card shows for memory chips and the 6502, and the Code it can write, worked out
// on the desk (see src/embed.ts): a memory chip's bytes as a hex view a page at a time, with Erase and
// ready-made contents for an EEPROM; a running 6502's registers and flags; an AT28C256's 6502 assembly,
// assembled into it on Write. The website's card and Code panel (src/ui) do the same in the page.

import type { Simulation } from './app/simulation';
import type { Store } from './app/store';
import { AsmError } from './engine/asm65c02';
import type { PartDoc } from './engine/circuit';
import { encodeBytes, ROM_PRESETS } from './engine/roms';
import { buildRom, COUNTER_SOURCE } from './engine/roms6502';
import { CHIP_MODELS } from './engine/sim/chips';

const hex = (n: number, digits: number): string => n.toString(16).toUpperCase().padStart(digits, '0');

/** Rows of hex the card shows at once, 8 bytes each. */
const ROWS = 8;

export interface DeskMemory {
  size: number;
  /** The first address shown, a multiple of 8. */
  from: number;
  /** One per row: the address, then its bytes ('' past the end). */
  rows: { at: string; bytes: string[] }[];
  /** An EEPROM: it keeps what it holds with the power off, and can be erased or filled. */
  rom: boolean;
  /** Ready-made contents to fill an EEPROM with. */
  presets: string[];
  /** Why there's nothing to show ('' when there is). */
  note: string;
}

export interface DeskCpu {
  regs: { name: string; value: string }[];
  /** NV-BDIZC, each with whether it's set. */
  flags: { name: string; on: boolean }[];
  note: string;
}

function sizeOf(part: PartDoc): { size: number; rom: boolean } | null {
  const model = CHIP_MODELS[part.def];
  if (model?.nonvolatile) return { size: model.nonvolatile, rom: true };
  if (part.def === '62256') return { size: 32768, rom: false };
  if (part.def === '74LS189') return { size: 16, rom: false };
  return null;
}

export function memoryOf(sim: Simulation, part: PartDoc, from: number): DeskMemory | null {
  const kind = sizeOf(part);
  if (!kind) return null;
  const { size, rom } = kind;
  const start = Math.max(0, Math.min(Math.max(0, size - 8), from & ~7));
  const bytes = sim.memoryOf(part);
  const nibbles = part.def === '74LS189';
  const rows: DeskMemory['rows'] = [];
  if (bytes)
    for (let r = 0; r < Math.min(ROWS, Math.ceil((size - start) / 8)); r++) {
      const ad = start + r * 8;
      const row: string[] = [];
      for (let i = 0; i < 8; i++) {
        const b = bytes[ad + i];
        row.push(b === undefined ? '' : nibbles ? (b & 15).toString(16).toUpperCase() : hex(b, 2));
      }
      rows.push({ at: hex(ad, 4), bytes: row });
    }
  return {
    size,
    from: start,
    rows,
    rom,
    presets: rom ? ROM_PRESETS[size > 2048 ? 'big' : 'small'].map((p) => p.label) : [],
    note: bytes ? '' : 'Turn the power on to see what it holds',
  };
}

export function cpuOf(sim: Simulation, part: PartDoc): DeskCpu | null {
  if (part.def !== 'W65C02S') return null;
  const cpu = sim.cpuOf(part);
  const names = ['A', 'X', 'Y', 'SP', 'PC'];
  const values = cpu
    ? [hex(cpu.a, 2), hex(cpu.x, 2), hex(cpu.y, 2), hex(cpu.sp, 2), hex(cpu.pc, 4)]
    : names.map(() => '');
  return {
    regs: names.map((name, i) => ({ name, value: values[i] })),
    flags: 'NV-BDIZC'.split('').map((name, i) => ({ name, on: !!cpu && !!(cpu.p & (0x80 >> i)) })),
    note: !cpu
      ? 'Turn the power on to see it run'
      : cpu.stopped
        ? 'Stopped'
        : cpu.waiting
          ? 'Waiting for an interrupt'
          : cpu.resetLow
            ? 'Held in reset'
            : '',
  };
}

/** Whether Code can write into it: an EEPROM big enough for a 6502 program. */
export const codeable = (part: PartDoc): boolean => (CHIP_MODELS[part.def]?.nonvolatile ?? 0) >= 8192;

/** The assembly an EEPROM was last written from, or the counter to start from. */
export const sourceOf = (part: PartDoc): string => part.source ?? COUNTER_SOURCE.join('\n');

/** Fills an EEPROM: erased (all FF) or with ready-made contents. Returns what to tell the person. */
export function fill(store: Store, part: PartDoc, preset: number | null): string {
  const kind = sizeOf(part);
  if (!kind?.rom) return '';
  const p = preset === null ? null : ROM_PRESETS[kind.size > 2048 ? 'big' : 'small'][preset];
  if (preset !== null && !p) return '';
  const bytes = p ? p.make() : new Uint8Array(kind.size).fill(0xff);
  store.update(
    (doc) => {
      const x = doc.parts.find((q) => q.id === part.id);
      if (x) x.data = encodeBytes(bytes);
    },
    { history: false },
  );
  return p ? `It ${p.done}` : 'Erased';
}

/** Assembles `source` into an EEPROM, keeping the source with it. */
export function write(store: Store, part: PartDoc, source: string): { ok: boolean; text: string; line?: number } {
  const size = CHIP_MODELS[part.def]?.nonvolatile ?? 0x8000;
  try {
    const { rom, start, end } = buildRom(source.split(/\r?\n/), size);
    store.update(
      (doc) => {
        const p = doc.parts.find((x) => x.id === part.id);
        if (!p) return;
        p.source = source;
        p.data = encodeBytes(rom);
      },
      { history: false },
    );
    return {
      ok: true,
      text:
        end < start
          ? 'Assembled: nothing to write'
          : `Assembled ${end - start + 1} bytes at $${hex(start, 4)}–$${hex(end, 4)}`,
    };
  } catch (err) {
    return {
      ok: false,
      text: err instanceof Error ? err.message : String(err),
      ...(err instanceof AsmError ? { line: err.line } : {}),
    };
  }
}
