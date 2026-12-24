// Klaus Dormann's 6502 and 65C02 functional tests, run clock by clock on cpu65.ts, and an instruction at a time
// on fast65.ts, which is what computers run on.
//
// His files are GPL-3.0 and Bredbord is MIT, so they're never committed: the test downloads the
// prebuilt images and their listings into .cache/dormann/ (gitignored) the first time it runs. It's
// slow (tens of millions of clocks), so it runs under `npm run test:all` (and so in CI), not `npm test`.
//
// Each image fills all 64K and starts at $0400. When something goes wrong it traps in a branch or
// jump to itself; when everything passes it traps at the `success` macro's `jmp *`, whose address
// the listing gives.

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Cpu65 } from '../src/engine/sim/cpu65';
import { Fast65, Look } from '../src/engine/sim/fast65';

const SOURCE = 'https://raw.githubusercontent.com/Klaus2m5/6502_65C02_functional_tests/master/bin_files/';
const CACHE = join(process.cwd(), '.cache', 'dormann');

async function fetchCached(name: string): Promise<Buffer> {
  const path = join(CACHE, name);
  if (!existsSync(path)) {
    const res = await fetch(SOURCE + name);
    if (!res.ok) throw new Error(`couldn't download ${name}: ${res.status}`);
    await mkdir(CACHE, { recursive: true });
    await writeFile(path, Buffer.from(await res.arrayBuffer()));
  }
  return readFile(path);
}

/** Where the listing's `success` macro lands: the `jmp *` marked "test passed". */
function successAddress(listing: string): number {
  // The macro's definition comes first with no address; the expansion has one.
  const m = /^([0-9a-f]{4}) : .*jmp \*\s*;\s*test passed/im.exec(listing);
  if (!m) throw new Error('no "test passed" trap in the listing');
  return parseInt(m[1], 16);
}

/** Runs an image from $0400 until the PC stops moving. Returns where it stopped and the clocks taken. */
function run(image: Buffer, maxClocks: number): { trap: number; clocks: number; cpu: Cpu65 } {
  const mem = new Uint8Array(65536);
  mem.set(image.subarray(0, 65536));
  // The image's reset vector points at a trap; borrow it for the reset, then put it back.
  const vector = [mem[0xfffc], mem[0xfffd]];
  mem[0xfffc] = 0x00;
  mem[0xfffd] = 0x04;
  const cpu = new Cpu65(() => 0.5);
  cpu.resetLow = false;
  let lastFetch = -1;
  let started = false;
  for (let clocks = 0; clocks < maxClocks; clocks++) {
    const b = cpu.bus;
    if (b.sync) {
      if (!started) {
        started = true;
        mem[0xfffc] = vector[0];
        mem[0xfffd] = vector[1];
      } else if (b.addr === lastFetch) return { trap: b.addr, clocks, cpu };
      lastFetch = b.addr;
    }
    if (b.write) mem[b.addr] = b.data;
    cpu.advance(b.write ? 0 : mem[b.addr]);
  }
  throw new Error(`still running after ${maxClocks} clocks, PC at $${cpu.bus.addr.toString(16)}`);
}

/** The same an instruction at a time. */
function runFast(image: Buffer, maxClocks: number): { trap: number; cpu: Cpu65 } {
  const mem = Uint8Array.from(image.subarray(0, 65536));
  const places = Int32Array.from({ length: 65536 }, (_, i) => i);
  const cpu = new Cpu65(() => 0.5);
  cpu.resetLow = false;
  Object.assign(cpu, { pc: 0x0400, waiting: false, stopped: false, cycles: 0 });
  cpu.carryOn(true);
  const fast = new Fast65(cpu, {
    reads: places,
    writes: places,
    memories: [mem],
    readOther: () => 0,
    writeOther: () => {},
  });
  fast.look = Look.Nothing;
  while (cpu.cycles < maxClocks) {
    fast.run(100_000);
    // Going nowhere: where the next instruction starts is where it ends.
    const at = cpu.pc;
    fast.run(0);
    if (cpu.pc === at) return { trap: at, cpu };
  }
  throw new Error(`still running after ${maxClocks} clocks, PC at $${cpu.pc.toString(16)}`);
}

const hex = (v: number): string => '$' + v.toString(16).padStart(4, '0');

describe.skipIf(import.meta.env.MODE !== 'all')("Klaus Dormann's functional tests", () => {
  const cores = { 'clock by clock': run, 'an instruction at a time': runFast };
  const names = ['6502_functional_test', '65C02_extended_opcodes_test'];
  for (const [name, [how, go]] of names.flatMap((n) => Object.entries(cores).map((c) => [n, c] as const))) {
    it(`passes ${name}, ${how}`, { timeout: 600_000 }, async () => {
      const [image, listing] = await Promise.all([fetchCached(`${name}.bin`), fetchCached(`${name}.lst`)]);
      const success = successAddress(listing.toString('latin1'));
      const { trap, cpu } = go(image, 400_000_000);
      const state = `trapped at ${hex(trap)}, success is ${hex(success)}; A=${cpu.a.toString(16)} X=${cpu.x.toString(16)} Y=${cpu.y.toString(16)} P=${cpu.flagsText()}`;
      expect(trap, state).toBe(success);
    });
  }
});
