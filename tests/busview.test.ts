import { describe, expect, it } from 'vitest';
import { BusTrace, busRows, formatBus } from '../src/engine/busview';
import type { BusRecord } from '../src/engine/sim/chips';
import { buildRom } from '../src/engine/roms6502';

const row = (t: number, addr: number, data: number, read = true, sync = false): BusRecord => ({
  t,
  addr,
  data,
  read,
  sync,
});
// LDA #$01; STA $6000 (the write cycle is at $6000); BNE back; then an LDA whose operand isn't read yet.
const LOG = [
  row(0.001, 0x8000, 0xa9, true, true),
  row(0.002, 0x8001, 0x01),
  row(0.003, 0x8002, 0x8d, true, true),
  row(0.004, 0x8003, 0x00),
  row(0.005, 0x8004, 0x60),
  row(0.006, 0x6000, 0x01, false),
  row(0.007, 0x8005, 0xd0, true, true),
  row(0.008, 0x8006, 0xfa),
  row(0.009, 0x8007, 0xad, true, true),
];

describe('bus trace formatting', () => {
  it('lists instructions, disassembled, with a pending one shown unfinished', () => {
    expect(formatBus(LOG, 'instructions')).toEqual([
      '8000  A9 01     LDA #$01',
      '8002  8D 00 60  STA $6000',
      '8005  D0 FA     BNE $8001',
      '8007  AD        …',
    ]);
  });
  it('lists every cycle with R/W and marks opcode fetches', () => {
    const lines = formatBus(LOG, 'cycles');
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe('   1.000 ms  8000  R  A9  ▸ LDA #$01');
    expect(lines[5]).toBe('   6.000 ms  6000  W  01    ');
  });
  it('hides rows up to a cleared time and caps the line count', () => {
    expect(formatBus(LOG, 'instructions', 0.004)).toHaveLength(2);
    expect(formatBus(LOG, 'cycles', -1, 3)).toHaveLength(3);
  });
});

describe('the bus trace view', () => {
  const counted = (): BusRecord[] => LOG.map((r, i) => ({ ...r, n: i + 1 }));
  it('gives the same rows as the whole log, read as it grows', () => {
    const view = new BusTrace();
    const log: BusRecord[] = [];
    for (const r of counted()) {
      log.push(r);
      view.update(log, 'instructions');
    }
    const rows = Array.from({ length: view.length }, (_, k) => view.row(k)!);
    expect(rows).toEqual(busRows(counted(), 'instructions'));
    expect(rows.map((r) => r.text)).toEqual(['LDA #$01', 'STA $6000', 'BNE $8001', 'LDA …']);
  });
  it('counts the rows that leave the front when the log drops its oldest cycles', () => {
    const log = counted();
    const cycles = new BusTrace();
    const instructions = new BusTrace();
    cycles.update(log, 'cycles');
    instructions.update(log, 'instructions');
    log.splice(0, 3);
    log.push({ ...LOG[0], n: 10, t: 0.01 });
    expect(cycles.update(log, 'cycles')).toBe(3);
    expect(cycles.length).toBe(7);
    expect(cycles.row(0)!.cycle).toBe('4');
    expect(instructions.update(log, 'instructions')).toBe(2);
    expect(instructions.row(instructions.length - 1)!.addr).toBe('8000');
  });
  it('counts the rows gone when it moves to another copy of the log, as Freeze ends', () => {
    const frozen = counted();
    const live = counted().slice(3);
    live.push({ ...LOG[0], n: 10, t: 0.01 });
    const cycles = new BusTrace();
    cycles.update(frozen, 'cycles');
    expect(cycles.update(live, 'cycles')).toBe(3);
    const instructions = new BusTrace();
    instructions.update(frozen, 'instructions');
    expect(instructions.update(live, 'instructions')).toBe(2);
    expect(instructions.length).toBe(3);
  });
  it('starts after a cleared time', () => {
    const view = new BusTrace();
    view.update(counted(), 'cycles', 0.004);
    expect(view.length).toBe(5);
    expect(view.row(0)!.cycle).toBe('5');
  });
});

describe('buildRom', () => {
  it('sizes the image to the ROM and points vectors at the code', () => {
    const { rom, start } = buildRom(['NOP'], 0x2000);
    expect(rom.length).toBe(0x2000);
    expect(start).toBe(0xe000);
    expect([rom[0x1ffc], rom[0x1ffd]]).toEqual([0x00, 0xe0]);
  });
  it('rejects code below the ROM', () => {
    expect(() => buildRom(['.org $4000', 'NOP'], 0x2000)).toThrow(/\$E000/);
  });
});
