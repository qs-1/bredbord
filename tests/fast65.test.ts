import { describe, expect, it } from 'vitest';
import { Cpu65, OPCODES } from '../src/engine/sim/cpu65';
import { Fast65, Look, SYNC, WRITE, type Bus65 } from '../src/engine/sim/fast65';

/** The same numbers every time. */
function dice(seed: number): () => number {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >> 8) & 0xff;
  };
}

/** All of memory is RAM. */
function plain(memory: Uint8Array): Bus65 {
  const places = Int32Array.from({ length: 0x10000 }, (_, i) => i);
  return {
    reads: places,
    writes: places,
    memories: [memory],
    readOther: () => 0,
    writeOther: () => {},
  };
}

const registers = ({ a, x, y, sp, pc, p, cycles }: Cpu65): object => ({ a, x, y, sp, pc, p, cycles });

/** Runs `cpu` from between two instructions to between the next two, clock by clock, and gives what was on its bus. */
function slowly(cpu: Cpu65, memory: Uint8Array): number[] {
  const log: number[] = [];
  do {
    const { addr, write, data, sync } = cpu.bus;
    if (write) memory[addr] = data;
    log.push(addr | (memory[addr] << 16) | (write ? WRITE : 0) | (sync ? SYNC : 0));
    cpu.advance(write ? 0xff : memory[addr]);
  } while (!cpu.between);
  return log;
}

describe('the 6502 an instruction at a time', () => {
  it('does what the one that goes clock by clock does, in as many clocks', { timeout: 30000 }, () => {
    const roll = dice(65);
    const seen = new Set<number>();
    for (let round = 0; round < 160; round++) {
      const one = Uint8Array.from({ length: 0x10000 }, roll);
      const two = one.slice();
      const slow = new Cpu65();
      const quick = new Cpu65();
      const start = { a: roll(), x: roll(), y: roll(), sp: roll(), pc: (roll() << 8) | roll(), p: roll() | 0x20 };
      // Decimal mode is off half the time: numbers there needn't be decimal, and both have to agree on those too.
      if (round & 1) start.p &= ~8;
      for (const cpu of [slow, quick]) {
        cpu.resetLow = false;
        Object.assign(cpu, start, { p: start.p & ~0x10, waiting: false, stopped: false, cycles: 0 });
        cpu.carryOn(true);
      }
      const fast = new Fast65(quick, plain(two));
      fast.look = Look.Nothing;
      for (let i = 0; i < 300; i++) {
        seen.add(one[slow.pc]);
        // Interrupts come and go while an instruction is running. The slow one looks for them as it ends, and begins on
        // one if there is; the quick one looks when it's next run.
        const irq = roll() < 20;
        const nmi = roll() < 5;
        slow.irqLow = irq;
        if (nmi) slow.nmiPending = true;
        const seenOnBus = slowly(slow, one);
        fast.log = [];
        fast.run(0);
        const log = fast.log.slice();
        quick.irqLow = irq;
        if (nmi) quick.nmiPending = true;
        while (quick.cycles < slow.cycles && !slow.stopped) {
          fast.run(0);
          log.push(...fast.log);
        }
        if (slow.stopped) break;
        const [a, b] = [registers(slow), registers(quick)].map((r, k) => ({ ...r, bus: [seenOnBus, log][k].join() }));
        if (JSON.stringify(a) !== JSON.stringify(b)) expect([round, i, a]).toEqual([round, i, b]);
      }
      expect(Buffer.compare(two, one)).toBe(0);
    }
    // Every instruction came up, but STP and WAI's sleep may end a round early.
    expect(OPCODES.map((_, k) => k).filter((k) => !seen.has(k))).toEqual([]);
  });
});
