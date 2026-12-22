import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/app/example';
import { EXAMPLE_LIST } from '../src/app/example-list';
import { eightBitComputer } from '../src/app/examples/make/eight-bit-computer';
import { FIBONACCI, layOut } from '../src/app/examples/make/eight-bit-computer-parts';
import { helloWorldDoc } from '../src/app/examples/make/hello-world';
import hello from '../src/app/examples/6502-hello-world.breadboard.json';
import { LaneRouter } from '../src/engine/autoroute';
import { PITCH } from '../src/engine/breadboard';
import { Checker } from '../src/engine/check';
import { createDoc, holeKey, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { Simulator } from '../src/engine/sim/simulator';
import { coveredHoles } from '../src/view/covered';

const FILE = new URL('../src/app/examples/8-bit-computer.breadboard.json', import.meta.url);

// MAKE_EXAMPLES=1 npx vitest run tests/eight-bit-computer.test.ts writes the example to its file, laid
// out as Prettier would (npm run format:check looks at it too).
if (process.env.MAKE_EXAMPLES) {
  const { doc, squeezes } = eightBitComputer();
  if (squeezes) throw new Error(`${squeezes} wires are pressed against others`);
  const style = await resolveConfig(FILE);
  writeFileSync(FILE, await format(JSON.stringify(doc), { ...style, parser: 'json' }));
}

const saved = (): CircuitDoc => JSON.parse(readFileSync(FILE, 'utf8')) as CircuitDoc;

/** What the segments a to g of a digit spell, the first one's bit lowest. */
const DIGITS = new Map(
  [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f].map((bits, n): [number, string] => [bits, `${n}`]),
);
DIGITS.set(0, ' ');

class Computer {
  readonly sim = new Simulator();
  readonly problems = new Set<string>();
  private readonly pins: ReadonlyMap<string, HoleRef>;

  constructor(readonly doc: CircuitDoc) {
    this.sim.update(doc, new Connectivity(doc));
    const pins = new Map<string, HoleRef>();
    const { nets } = layOut();
    for (const p of doc.parts) nets.get(p.id)!.forEach((net, i) => net && pins.set(net, p.pins[i]));
    this.pins = pins;
  }

  /** One frame of the desk's, more or less. */
  step(): void {
    this.sim.advance(0.02);
    this.sim.frame();
    for (const p of this.sim.snapshot().problems) this.problems.add(p.message);
  }

  high(net: string): boolean {
    return this.sim.snapshot().volts(this.pins.get(net)!)! > 2;
  }

  /** The number in the output register. */
  get output(): number {
    return [0, 1, 2, 3, 4, 5, 6, 7].reduce((n, bit) => n | (this.high(`O${bit}`) ? 1 << bit : 0), 0);
  }

  /** What the four digits show, read off their segments as they flicker by. */
  get display(): string {
    const { segments } = this.sim.snapshot();
    const lit = (d: number): number =>
      segments.get(`digit-${d}`)!.reduce((bits, s, i) => bits | (i < 7 && s.brightness > 0.05 ? 1 << i : 0), 0);
    return [3, 2, 1, 0].map((d) => DIGITS.get(lit(d)) ?? '?').join('');
  }
}

/** The same board with other bytes in its RAM: the top half of each in one chip, the bottom in the other. */
function withProgram(program: readonly number[]): CircuitDoc {
  const doc = saved();
  const ram = new Map(
    layOut(program)
      .doc.parts.filter((p) => p.def === '74LS189')
      .map((p) => [p.id, p]),
  );
  expect(ram.size).toBe(2);
  for (const p of doc.parts) if (ram.has(p.id)) p.initialMemory = ram.get(p.id)!.initialMemory;
  return doc;
}

describe('8-bit computer example', () => {
  let doc: CircuitDoc;
  beforeAll(() => {
    doc = saved();
  });

  it('is last in the examples, and opens as its file', async () => {
    expect(EXAMPLES.map((e) => e.title)).toEqual(EXAMPLE_LIST.map((e) => e.title));
    const example = EXAMPLES.at(-1)!;
    expect(example.title).toBe('8-bit computer');
    const [a, b] = [await example.make(), await example.make()];
    expect(a).toEqual(doc);
    // Each opening is its own: changing one leaves the next as it was.
    a.parts.length = 0;
    expect(b).toEqual(doc);
  });

  it('reads back as saved, with every part and wire in real holes', () => {
    const read = readDoc(saved());
    if ('error' in read) throw new Error(read.error);
    expect(read.notes).toEqual([]);
    expect(read.doc).toEqual(doc);
  });

  it('has the parts eight-bit-computer-parts.ts lays out', () => {
    const { boards, parts, notes } = JSON.parse(JSON.stringify(layOut().doc)) as CircuitDoc;
    // If this fails, write the file again (see the top of this test).
    expect({ boards: doc.boards, parts: doc.parts, notes: doc.notes }).toEqual({ boards, parts, notes });
  });

  it('is wired as its parts say, and no other way', () => {
    const { nets } = layOut();
    const conn = new Connectivity(doc);
    /** The power module's two sides are one supply, joined inside it. */
    const power = doc.parts.find((p) => p.def === 'power')!.pins.map((r) => conn.netOf(r));
    const netOf = (r: HoleRef): number => {
      const n = conn.netOf(r);
      return n === power[2] ? power[0] : n === power[3] ? power[1] : n;
    };
    const wired = new Map<string, Set<number>>();
    const named = new Map<number, Set<string>>();
    const open: [string, number][] = [];
    for (const p of doc.parts)
      nets.get(p.id)!.forEach((net, i) => {
        const n = netOf(p.pins[i]);
        if (net === null) return void open.push([`${p.id} pin ${i + 1}`, n]);
        wired.set(net, (wired.get(net) ?? new Set()).add(n));
        named.set(n, (named.get(n) ?? new Set()).add(net));
      });
    expect(wired.size).toBeGreaterThan(150);
    expect([...wired].filter(([, n]) => n.size > 1).map(([net]) => `${net} is in pieces`)).toEqual([]);
    expect([...named.values()].filter((s) => s.size > 1).map((s) => `${[...s].join(' and ')} are joined`)).toEqual([]);
    expect(open.filter(([, n]) => named.has(n)).map(([pin]) => `${pin} isn't open`)).toEqual([]);
    expect(doc.wires.filter((w) => !named.has(netOf(w.a))).map((w) => `${w.id} goes nowhere`)).toEqual([]);
  });

  it('has each wire end in a hole of its own, clear of the parts', () => {
    const covered = coveredHoles(doc);
    const used = new Set(doc.parts.flatMap((p) => p.pins.map(holeKey)));
    const bad: string[] = [];
    for (const w of doc.wires)
      for (const end of [w.a, w.b]) {
        const key = holeKey(end);
        if (used.has(key)) bad.push(`${w.id}: ${key} is taken`);
        if (covered.has(key)) bad.push(`${w.id}: ${key} is under ${covered.get(key)}`);
        used.add(key);
      }
    expect(bad).toEqual([]);
  });

  it('shows the Fibonacci numbers as soon as it has power', () => {
    const computer = new Computer(saved());
    const shown: number[] = [];
    let checked = 0;
    let since = 0;
    for (let t = 0; t < 8 && shown.at(-1) !== 21; t += 0.02) {
      computer.step();
      const now = computer.output;
      if (now !== shown.at(-1)) {
        shown.push(now);
        since = t;
      } else if (t - since > 0.2 && checked < shown.length) {
        // Long enough for every digit to have had its turn. The first two are blanked, being 0.
        expect(computer.display.replace(/ /g, '0')).toBe(`${now}`.padStart(4, '0'));
        checked = shown.length;
      }
    }
    expect(shown).toEqual([0, 1, 2, 3, 5, 8, 13, 21]);
    expect(checked).toBeGreaterThan(5);
    expect([...computer.problems]).toEqual([]);
  }, 20_000);

  it('adds 28 and 14, and stops', () => {
    // LDA 14, ADD 15, OUT, HLT: the program Ben runs first.
    const program = [0x1e, 0x2f, 0xe0, 0xf0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 28, 14];
    const computer = new Computer(withProgram(program));
    for (let t = 0; t < 3 && !computer.high('HLT'); t += 0.02) computer.step();
    expect(computer.high('HLT')).toBe(true);
    for (let i = 0; i < 25; i++) computer.step();
    expect(computer.output).toBe(42);
    expect(computer.display.replace(/ /g, '0')).toBe('0042');
    expect(computer.high('HLT')).toBe(true);
    expect([...computer.problems]).toEqual([]);
  }, 20_000);

  it('has no hints to give', () => {
    const computer = new Computer(saved());
    const checker = new Checker(computer.doc, new Connectivity(computer.doc));
    for (let i = 0; i < 10; i++) computer.step();
    expect(checker.hints(computer.sim.snapshot()).map((p) => p.message)).toEqual([]);
  });

  it('fills its RAM and no more', () => {
    expect(FIBONACCI).toHaveLength(16);
    expect(FIBONACCI.every((b) => b >= 0 && b <= 255)).toBe(true);
  });
});

describe('what the lane router gained for it', () => {
  /** An empty board, its middle at 0, and a router for it packing wires three to a pitch. */
  const bench = (): { router: LaneRouter; hole: (name: string) => HoleRef; x: (col: number) => number } => {
    const doc = createDoc();
    doc.boards = [{ id: 'b', type: 'bb830', x: 0, z: 0 }];
    return {
      router: new LaneRouter(doc, { perPitch: 3 }),
      hole: (name) => ({ board: 'b', hole: name }),
      x: (col) => (col - 32) * PITCH,
    };
  };

  it('leaves how it lays the 6502 example as it was', () => {
    expect(JSON.parse(JSON.stringify(helloWorldDoc()))).toEqual(hello);
  }, 20_000);

  it('keeps a wire drawn by hand where it was drawn, and lays others clear of it', () => {
    const { router, hole, x } = bench();
    const up = { z: -8.5 * PITCH };
    const points = [
      { x: x(10), ...up },
      { x: x(30), ...up },
    ].map((p) => ({ x: p.x, z: Math.round(p.z * 100) / 100 }));
    const drawn = router.draw(hole('a10'), hole('a30'), points);
    expect(drawn.points).toHaveLength(2);
    router.lay([hole('a12')], [hole('a28')]);
    router.relieve(3);
    expect(router.squeezes).toHaveLength(0);
    expect(router.wires[0]).toEqual(drawn);
    expect(() => router.draw(hole('a10'), hole('a40'), [])).toThrow("one end isn't a free hole");
    expect(() => router.draw(hole('b20'), hole('d25'), [])).toThrow("a run isn't square to the board");
  });
});
