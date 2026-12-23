// A Nano or a Pico at one end of a breadboard running a program, and parts from column 34 on wired to it by the
// names of their pins: what a person would build to try a part.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { driversFor } from '../../src/code/pico/drivers';
import { createDoc, type CircuitDoc, type PartDoc } from '../../src/engine/circuit';
import { Connectivity } from '../../src/engine/netlist';
import { NANO_PIN_NAMES, PARTS, PICO_PIN_NAMES } from '../../src/engine/parts';
import { setPicoFiles } from '../../src/engine/sim/pico/chip';
import { Simulator, type SimResult } from '../../src/engine/sim/simulator';
import { h } from './bench';
import { firmware } from './sketch';

const require = createRequire(import.meta.url);

export function usePico(): void {
  setPicoFiles({
    core: () => WebAssembly.compile(readFileSync(require.resolve('rp2040-wasm/rp2040.wasm'))),
    rom: async () => new Uint8Array(readFileSync(require.resolve('rp2040-wasm/bootrom-b2.bin'))),
    firmware: async (name) => new Uint8Array(readFileSync(`public/pico/${name}.uf2`)),
    drivers: driversFor,
  });
}

/** A part to put on the board: its pins go in row a, side by side from its own column, unless said otherwise. */
export interface OnBoard extends Partial<Omit<PartDoc, 'pins'>> {
  def: string;
  holes?: string[];
  /** What each of its pins is wired to, by name: a pin of the board's ("A4", "GP5"), or a hole. '' for none. */
  to: Readonly<Record<string, string>>;
}

/** Where each of the board's pins can be wired to, on a strip with three holes to spare. */
const holesOf = (board: 'nano' | 'pico'): Map<string, string[]> => {
  const spare = (rows: string, col: number): string[] => [...rows].map((row) => `${row}${col}`);
  const all = new Map<string, string[]>();
  const add = (name: string, holes: string[]): void => void all.set(name, [...(all.get(name) ?? []), ...holes]);
  if (board === 'nano') NANO_PIN_NAMES.forEach((name, i) => add(name, spare('bcde', i + 1)));
  else PICO_PIN_NAMES.forEach((name, i) => add(name, i < 20 ? spare('ij', i + 1) : spare('ab', 40 - i)));
  return all;
};

export class Rig {
  readonly doc: CircuitDoc = createDoc();
  readonly sim = new Simulator();
  private readonly free: Map<string, string[]>;
  private next = 34;
  private pressed: ReadonlySet<string> = new Set();

  constructor(
    readonly board: 'nano' | 'pico',
    program: string,
    parts: readonly OnBoard[],
  ) {
    this.free = holesOf(board);
    const pins =
      board === 'nano'
        ? NANO_PIN_NAMES.map((_, i) => h(`a${i + 1}`))
        : PICO_PIN_NAMES.map((_, i) => h(i < 20 ? `h${i + 1}` : `c${40 - i}`));
    this.doc.parts.push({
      id: 'mcu',
      def: board,
      pins,
      ...(board === 'nano' ? { firmware: program } : { data: btoa(program) }),
    });
    for (const part of parts) this.add(part);
  }

  private add({ def, holes, to, ...rest }: OnBoard): void {
    const { pinNames } = PARTS[def] as { pinNames?: readonly string[] };
    const names = pinNames ?? Object.keys(to);
    const row = holes ?? names.map((_, i) => `a${this.next + i}`);
    if (!holes) this.next += names.length + 1;
    this.doc.parts.push({ id: rest.id ?? def, def, pins: row.map(h), ...rest });
    names.forEach((name, i) => {
      const place = to[name];
      if (place === undefined) throw new Error(`${def}: nothing said about ${name}`);
      if (!place) return;
      // The strip next to the pin's own hole.
      const [, letter, col] = /^([a-j])(\d+)$/.exec(row[i])!;
      const beside = 'abcdefghij'[letter <= 'e' ? (letter === 'b' ? 2 : 1) : letter === 'i' ? 7 : 8];
      this.wire(`${beside}${col}`, this.free.has(place) ? this.free.get(place)!.shift()! : place);
    });
  }

  wire(a: string, b: string): this {
    this.doc.wires.push({ id: `w${this.doc.wires.length}`, a: h(a), b: h(b), color: 'blue' });
    return this;
  }

  /** The column a pin of the board's is in, by name. */
  column(name: string): number {
    const i = (this.board === 'nano' ? NANO_PIN_NAMES : PICO_PIN_NAMES).findIndex(
      (pin) => pin === name || pin.startsWith(`${name}/`),
    );
    return this.board === 'nano' ? i + 1 : i < 20 ? i + 1 : 40 - i;
  }

  start(): this {
    this.sim.run(this.doc, new Connectivity(this.doc), new Set(), true);
    return this;
  }

  /** Takes changes made to `doc` as the desk does, without starting over. */
  changed(): this {
    this.sim.run(this.doc, new Connectivity(this.doc), this.pressed, true);
    return this;
  }
  /** Holds these buttons down from now on, and no others. */
  press(ids: ReadonlySet<string>): this {
    this.pressed = ids;
    return this.changed();
  }

  get now(): SimResult {
    return this.sim.snapshot();
  }
  get serial(): string {
    return this.now.mcus.get('mcu')?.serial ?? '';
  }
  /** The chip of the module called `id`, by default its part's. */
  module<T>(id: string): T {
    return this.now.modules.get(id) as T;
  }

  /** Runs till it has printed `text`, or what's asked is so; an error if that takes over `seconds` of its time. */
  async until(what: string | (() => boolean), seconds = 2): Promise<this> {
    const there = typeof what === 'string' ? () => this.serial.includes(what) : what;
    // A Pico's program loads by itself, in real time.
    for (let i = 0; this.board === 'pico' && !this.now.mcus.get('mcu')?.serial && i < 100 && !there(); i++) {
      this.sim.advance(0.002);
      await new Promise((r) => setTimeout(r, 5));
    }
    const end = this.sim.time + seconds;
    while (!there()) {
      if (this.sim.time > end) throw new Error(`Never came: ${what}. It printed: ${this.serial}`);
      this.sim.advance(0.001);
    }
    return this;
  }
  /** Runs for `seconds` of its time. */
  run(seconds: number): this {
    const end = this.sim.time + seconds;
    while (this.sim.time < end) this.sim.advance(Math.min(0.001, end - this.sim.time));
    return this;
  }
}

/** Compiles a sketch and puts it on a Nano with `parts`, running. */
export const onNano = async (sketch: string, parts: readonly OnBoard[]): Promise<Rig> =>
  new Rig('nano', await firmware(sketch), parts).start();

/** Puts a MicroPython program on a Pico with `parts`, running. */
export function onPico(code: string, parts: readonly OnBoard[]): Rig {
  usePico();
  return new Rig('pico', code, parts).start();
}
