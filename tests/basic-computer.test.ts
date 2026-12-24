import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
import { describe, expect, it } from 'vitest';
import { basicComputer } from '../src/app/examples/make/basic-computer';
import { BOARD_LENGTH, BOARD_WIDTH } from '../src/engine/breadboard';
import { Checker } from '../src/engine/check';
import { holeKey, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import type { UsbSerial } from '../src/engine/sim/modules/usb-serial';
import { Simulator } from '../src/engine/sim/simulator';
import { coveredHoles } from '../src/view/covered';

const FILE = new URL('../src/app/examples/6502-basic.breadboard.json', import.meta.url);

// MAKE_EXAMPLES=1 npx vitest run tests/basic-computer.test.ts writes the example to its file.
if (process.env.MAKE_EXAMPLES) {
  const { doc, squeezes } = basicComputer();
  if (squeezes) throw new Error(`${squeezes} wires are pressed against others`);
  const style = await resolveConfig(FILE);
  writeFileSync(FILE, await format(JSON.stringify(doc), { ...style, parser: 'json' }));
}

const saved = (): CircuitDoc => JSON.parse(readFileSync(FILE, 'utf8')) as CircuitDoc;

class Desk {
  readonly doc = saved();
  readonly sim = new Simulator();
  readonly problems = new Set<string>();

  constructor() {
    this.sim.update(this.doc, new Connectivity(this.doc), new Set(), true);
  }

  part(def: string) {
    return this.doc.parts.find((p) => p.def === def)!;
  }

  run(seconds: number): void {
    for (let t = 0; t < seconds - 1e-9; t += 0.1) {
      this.sim.advance(0.1, { deadline: performance.now() + 20000 });
      for (const p of this.sim.snapshot().problems) this.problems.add(p.message);
    }
  }

  get usb(): UsbSerial {
    return this.sim.snapshot().modules.get(this.part('usb-serial').id) as UsbSerial;
  }

  /** Types a line, and gives what the terminal shows after it. */
  type(text: string, seconds = 0.4): string {
    const { terminal } = this.usb;
    const before = terminal.text.length;
    this.sim.type(this.part('usb-serial').id, text);
    this.run(seconds);
    return terminal.text.slice(before);
  }

  volts(at: HoleRef): number {
    return this.sim.snapshot().volts(at) ?? NaN;
  }
}

describe('6502 with BASIC', () => {
  it('is what its maker makes', { timeout: 60000 }, () => {
    expect(saved()).toEqual(JSON.parse(JSON.stringify(basicComputer().doc)));
  });

  it('comes up in BASIC, and runs what is typed', { timeout: 60000 }, () => {
    const desk = new Desk();
    desk.run(1);
    expect(desk.usb.terminal.text).toContain('15359 BYTES FREE');
    expect(desk.usb.terminal.text).toContain('MICROSOFT');
    expect(desk.type('print 2+2, sqr(2)\r')).toMatch(/ 4 +1\.41421356/);
    expect(desk.type('10 for i=1 to 3:print i*i:next\rrun\r', 0.8)).toMatch(/ 1\n 4\n 9\n/);
    expect(desk.type('foo\r')).toContain('?SYNTAX ERROR');
    // Something with no end to it, till Ctrl-C.
    desk.type('new\r10 goto 10\rrun\r');
    expect(desk.type('\x03')).toContain('BREAK IN  10');
    expect([...desk.problems]).toEqual([]);
  });

  it('rubs out what Backspace takes back', { timeout: 60000 }, () => {
    const desk = new Desk();
    desk.run(1);
    const shown = desk.type('prunt\b\b\bint 7\r');
    expect(shown).toMatch(/^print 7\n 7\n/i);
  });

  it('soon says when the terminal is at the wrong speed, and stops when it is put right', { timeout: 60000 }, () => {
    const desk = new Desk();
    const id = desk.part('usb-serial').id;
    const at = (value: number): void => {
      desk.doc.parts = desk.doc.parts.map((p) => (p.id === id ? { ...p, value } : p));
      desk.sim.update(desk.doc, new Connectivity(desk.doc), new Set(), true);
    };
    desk.run(1);
    expect(desk.usb.trouble()).toBeNull();
    at(9600);
    desk.type('PRINT 5\r');
    expect(desk.usb.trouble()?.message).toBe('What comes in on RXD isn’t at 9600 baud.');
    at(19200);
    desk.run(0.1);
    expect(desk.usb.trouble()).toBeNull();
    // What came in meanwhile was rubbish, so the line it made is an error.
    desk.type('\r');
    expect(desk.type('PRINT 5\r')).toMatch(/ 5\n/);
    expect(desk.usb.trouble()).toBeNull();
  });

  it('lights its lamps from BASIC', { timeout: 60000 }, () => {
    const desk = new Desk();
    desk.run(1);
    desk.type('poke 24576,165\r');
    const { pins } = desk.part('W65C22');
    // PB0 to PB7 are pins 10 to 17: 165 is 10100101.
    expect(pins.slice(9, 17).map((p) => (desk.volts(p) > 2.5 ? 1 : 0))).toEqual([1, 0, 1, 0, 0, 1, 0, 1]);
  });

  it('starts again when Reset is pressed', { timeout: 60000 }, () => {
    const desk = new Desk();
    desk.run(1);
    desk.type('10 goto 10\rrun\r');
    const pressed = new Set([desk.part('button').id]);
    desk.sim.update(desk.doc, new Connectivity(desk.doc), pressed, true);
    desk.run(0.1);
    desk.usb.terminal.clear();
    desk.sim.update(desk.doc, new Connectivity(desk.doc), new Set(), true);
    desk.run(1);
    expect(desk.usb.terminal.text).toContain('15359 BYTES FREE');
  });

  it('keeps every wire on the boards and out from under the parts', () => {
    const doc = saved();
    const zs = doc.boards.map((b) => b.z);
    const off = doc.wires.flatMap((w) =>
      (w.points ?? []).filter(
        (p) =>
          Math.abs(p.x) > BOARD_LENGTH / 2 + 1 ||
          p.z < Math.min(...zs) - BOARD_WIDTH / 2 - 1 ||
          p.z > Math.max(...zs) + BOARD_WIDTH / 2 + 1,
      ),
    );
    expect(off).toEqual([]);
    const under = coveredHoles(doc);
    const ends = doc.wires.flatMap((w) => [w.a, w.b]).map(holeKey);
    expect(ends.filter((k) => under.has(k))).toEqual([]);
    expect(new Set(ends).size).toBe(ends.length);
  });

  it('opens as any saved circuit does, with nothing for Check to say', { timeout: 60000 }, () => {
    const doc = saved();
    expect(readDoc(JSON.parse(JSON.stringify(doc)))).toEqual({ doc, notes: [], whole: true });
    const desk = new Desk();
    const checker = new Checker(desk.doc, new Connectivity(desk.doc));
    desk.run(1);
    expect(checker.hints(desk.sim.snapshot()).map((p) => p.message)).toEqual([]);
  });
});
