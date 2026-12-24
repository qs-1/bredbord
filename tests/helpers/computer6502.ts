// A 6502 computer, wired as people wire them: ROM from $8000, RAM to $3FFF, a W65C51 at $5000, a W65C22 at $6000, and
// a serial adapter to type into.

import type { CircuitDoc } from '../../src/engine/circuit';
import { Connectivity } from '../../src/engine/netlist';
import { encodeBytes } from '../../src/engine/roms';
import { romFromSource } from '../../src/engine/roms6502';
import type { UsbSerial } from '../../src/engine/sim/modules/usb-serial';
import { Simulator } from '../../src/engine/sim/simulator';
import { netlist, pinAt, type Fit } from './netlist';

const bits = (id: string, name: string, count: number, from = 0): string[] =>
  Array.from({ length: count }, (_, i) => `${id}.${name}${i + from}`);
const across = (lists: string[][], name: string): Record<string, string[]> =>
  Object.fromEntries(lists[0].map((_, i) => [`${name}${i}`, lists.flatMap((list) => list[i] ?? [])]));

export function computer(
  program: readonly string[],
  {
    hz = 1e6,
    parts = {},
    nets = {},
  }: { hz?: number; parts?: Record<string, Fit>; nets?: Record<string, string[]> } = {},
): CircuitDoc {
  const joined: Record<string, string[]> = {
    '+': [
      ...['cpu.VDD', 'rom.VCC', 'ram.VCC', 'via.VDD', 'acia.VDD', 'glue.VCC', 'clock.VCC', 'rom.WE'],
      ...['cpu.RDY', 'cpu.BE', 'cpu.SOB', 'cpu.NMIB', 'pull.2', 'irqs.2'],
    ],
    '-': [
      ...['cpu.VSS', 'rom.GND', 'ram.GND', 'via.VSS', 'acia.VSS', 'glue.GND', 'clock.GND', 'rom.OE', 'usb.GND'],
      ...['soon.2', 'acia.CTSB', 'acia.DCDB', 'acia.DSRB', 'via.CA1', 'via.CA2', 'via.CB1', 'via.CB2'],
    ],
    reset: ['cpu.RESB', 'via.RESB', 'acia.RESB', 'pull.1', 'soon.1'],
    irq: ['cpu.IRQB', 'acia.IRQB', 'irqs.1'],
    phi2: ['clock.OUT', 'cpu.PHI2', 'via.PHI2', 'acia.PHI2', 'glue.2B'],
    rw: ['cpu.RWB', 'ram.WE', 'via.RWB', 'acia.RWB'],
    ...across([bits('cpu', 'A', 16), bits('rom', 'A', 15), bits('ram', 'A', 15)], 'a'),
    ...across(
      [bits('cpu', 'D', 8), bits('rom', 'IO', 8), bits('ram', 'IO', 8), bits('via', 'D', 8), bits('acia', 'D', 8)],
      'd',
    ),
    // ROM: A15 high. RAM: A15 and A14 low, and the clock high. The rest: A15 low, A14 high, and A12 or A13.
    low: ['glue.1Y', 'glue.2A', 'glue.3A', 'rom.CE'],
    ram: ['glue.2Y', 'ram.CE'],
    io: ['glue.3Y', 'via.CS2B', 'acia.CS1B'],
    xtal1: ['acia.XTLI', 'crystal.1'],
    xtal2: ['acia.XTLO', 'crystal.2'],
    down: ['acia.TXD', 'usb.RXD'],
    up: ['acia.RXD', 'usb.TXD'],
    hold: ['via.PA0', 'usb.CTS'],
  };
  joined.a0.push('via.RS0', 'acia.RS0');
  joined.a1.push('via.RS1', 'acia.RS1');
  joined.a2.push('via.RS2');
  joined.a3.push('via.RS3');
  joined.a12.push('acia.CS0');
  joined.a13.push('via.CS1');
  joined.a14.push('ram.OE', 'glue.3B');
  joined.a15.push('glue.1A', 'glue.1B');
  // A pin joined to something else isn't on + or − any more.
  const moved = new Set(Object.values(nets).flat());
  for (const rail of ['+', '-']) joined[rail] = joined[rail].filter((pin) => !moved.has(pin));
  for (const [name, pins] of Object.entries(nets)) joined[name] = [...(joined[name] ?? []), ...pins];
  return netlist(
    {
      cpu: 'W65C02S',
      rom: { def: 'AT28C256', data: encodeBytes(romFromSource(program)) },
      ram: '62256',
      via: 'W65C22',
      acia: 'W65C51',
      glue: '74LS00',
      clock: { def: 'oscillator', value: hz },
      crystal: { def: 'crystal', value: 1843200 },
      usb: { def: 'usb-serial', value: 19200 },
      pull: { def: 'resistor', value: 1000 },
      irqs: { def: 'resistor', value: 1000 },
      soon: { def: 'cap-ceramic', value: 1e-7 },
      ...parts,
    },
    joined,
  );
}

export class Running {
  readonly sim = new Simulator();
  readonly conn: Connectivity;

  /** `close`: with a probe on its bus, so that every clock goes by on the wires. */
  constructor(
    readonly doc: CircuitDoc,
    close = false,
  ) {
    this.conn = new Connectivity(doc);
    if (close) this.sim.lookAt([pinAt(doc, 'cpu', 9)]);
    this.sim.update(doc, this.conn, new Set(), true);
  }

  part(id: string) {
    return this.doc.parts.find((p) => p.id === id)!;
  }

  get cpu() {
    return this.sim.cpuOf(this.part('cpu'))!;
  }

  get ram(): Uint8Array {
    return this.sim.memoryOf(this.part('ram'))!;
  }

  get usb(): UsbSerial {
    return this.sim.snapshot().modules.get('usb') as UsbSerial;
  }

  volts(id: string, pin: number): number {
    return this.sim.snapshot().volts(pinAt(this.doc, id, pin)) ?? NaN;
  }
}
