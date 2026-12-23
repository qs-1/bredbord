import { describe, expect, it } from 'vitest';
import { encodeBytes } from '../src/engine/roms';
import { computer, Running } from './helpers/computer6502';
import { pinAt, type Fit } from './helpers/netlist';

const START = [
  'PORTB = $6000',
  'PORTA = $6001',
  'DDRB  = $6002',
  'DDRA  = $6003',
  'T1L   = $6004',
  'T1H   = $6005',
  'T1LL  = $6006',
  'T1LH  = $6007',
  'T2L   = $6008',
  'T2H   = $6009',
  'SR    = $600A',
  'ACR   = $600B',
  'PCR   = $600C',
  'IFR   = $600D',
  'IER   = $600E',
  'LOG   = $0400',
  '      .org $8000',
  'reset: CLD',
  '      LDX #$FF',
  '      TXS',
  '      LDA #0            ; it wakes up with any flags at all',
  '      PHA',
  '      PLP',
  '      SEI',
  '      LDY #0',
];
const END = ['      .org $FFFA', '      .word nmi, reset, irq'];
const parts: Record<string, Fit> = {
  ram: { def: '62256', initialMemory: encodeBytes(new Uint8Array(32768)) },
};
/** The VIA holds its own interrupt pin high or low, so only one of the two can use the line. */
const VIA_IRQ = { irq: ['via.IRQB'] };

/**
 * Runs `program` twice, as far ahead as it can go and clock by clock on the wires, until it stops itself; then
 * everything it wrote has to be the same, and so has the time it took. Gives the first.
 */
function both(
  program: readonly string[],
  more: Parameters<typeof computer>[1] = {},
  { type = '', seconds = 0.03, look = [] as [string, number][] } = {},
): Running {
  const doc = computer([...START, ...program, ...END], { ...more, parts: { ...parts, ...more.parts } });
  const runs = [false, true].map((close) => {
    const run = new Running(doc, close);
    if (close && look.length) run.sim.lookAt([['cpu', 9] as const, ...look].map(([id, pin]) => pinAt(doc, id, pin)));
    if (type) run.sim.type('usb', type);
    while (!run.cpu.stopped && run.sim.time < seconds) run.sim.advance(0.0005);
    return run;
  });
  const [ahead, close] = runs;
  expect(close.cpu.stopped).toBe(true);
  expect(ahead.cpu.stopped).toBe(true);
  const end = (run: Running): object => {
    const { a, x, y, sp, pc, p } = run.cpu;
    const latch = doc.parts.some((part) => part.id === 'latch')
      ? [2, 5, 6, 9].map((pin) => run.volts('latch', pin))
      : [];
    return { a, x, y, sp, pc, p, latch, log: [...run.ram.slice(0x400, 0x500)].join(' ') };
  };
  expect(end(ahead)).toEqual(end(close));
  // Everywhere else in memory, by the places that differ: a whole one would take a minute to print.
  const apart = [...ahead.ram.keys()].filter((i) => ahead.ram[i] !== close.ram[i]);
  expect(apart.map((i) => [i.toString(16), ahead.ram[i], close.ram[i]].join(' '))).toEqual([]);
  return ahead;
}

/** Writes A into the log, which Y goes round; X is lost. */
const NOTE = ['note: STA LOG,Y', '      INY', '      RTS'];

// One of each two runs goes clock by clock, which takes seconds.
describe('a 6502 computer run ahead of its circuit', { timeout: 60000 }, () => {
  it('reads the timers at the same clocks, and is interrupted by them at the same instructions', () => {
    const run = both(
      [
        '      LDA #$FF',
        '      STA DDRB',
        '      LDA #$C0        ; timer 1 goes round and round, and turns PB7',
        '      STA ACR',
        '      LDA #$C0',
        '      STA IER',
        '      LDA #200',
        '      STA T1L',
        '      LDA #1',
        '      STA T1H',
        '      CLI',
        'loop: INC $10          ; where this is when it is interrupted is noted',
        '      INX',
        '      LDA $10,X',
        '      ADC $0200,X',
        '      STA $0200,X',
        '      LDA T1L',
        '      EOR $11',
        '      STA $11',
        '      INC PORTB',
        '      CPY #$40',
        '      BCC loop',
        '      SEI',
        '      STP',
        'irq:  PHA',
        '      PHX',
        '      TSX',
        '      LDA $0104,X      ; the address it goes back to',
        '      JSR note',
        '      LDA T1L',
        '      JSR note',
        '      LDA IFR',
        '      JSR note',
        '      LDA PORTB',
        '      JSR note',
        '      PLX',
        '      PLA',
        'nmi:  RTI',
        ...NOTE,
      ],
      { nets: VIA_IRQ },
    );
    // They came from where it was, not always the same place.
    expect(new Set([...run.ram.slice(0x400, 0x440)].filter((_, i) => i % 4 === 0)).size).toBeGreaterThan(5);
  });

  it('talks over a serial line, both ways, with every byte at the same clock', () => {
    const run = both(
      [
        'DATA    = $5000',
        'STATUS  = $5001',
        '      STZ $10',
        '      LDA #1            ; port A bit 0 has the adapter wait till this is ready',
        '      STA PORTA',
        '      STA DDRA',
        '      LDA #$1F',
        '      STA $5003',
        '      LDA #$89',
        '      STA $5002',
        '      LDA #$FF',
        '      STA T1LL',
        '      STA T1LH',
        '      LDA #$40',
        '      STA ACR',
        '      STA T1H',
        '      STZ PORTA',
        '      CLI',
        'loop: INC $11',
        '      LDA $10',
        '      CMP #3',
        '      BNE loop',
        '      LDX #0            ; let the last one go',
        'wait: NOP',
        '      NOP',
        '      INX',
        '      BNE wait',
        '      STP',
        'irq:  PHA',
        '      LDA STATUS',
        '      JSR note',
        '      LDA T1L',
        '      JSR note',
        '      LDA T1H',
        '      JSR note',
        '      LDA DATA',
        '      JSR note',
        '      EOR #$20',
        '      STA DATA',
        '      INC $10',
        '      PLA',
        'nmi:  RTI',
        ...NOTE,
      ],
      { parts: { up: { def: 'resistor', value: 10000 } }, nets: { hold: ['up.1'], '+': ['up.2'] } },
      { type: 'Hi!' },
    );
    expect(run.usb.terminal.text).toBe('hI');
    expect(String.fromCharCode(...[3, 7, 11].map((i) => run.ram[0x400 + i]))).toBe('Hi!');
  });

  it('sleeps till an interrupt, and takes one it sends itself', () => {
    both(
      [
        '      LDA #$FF',
        '      STA PORTA',
        '      STA DDRA',
        '      LDA #$A0',
        '      STA IER',
        '      LDX #8',
        'loop: LDA #90',
        '      STA T2L',
        '      LDA #0',
        '      STA T2H           ; timer 2 wakes it',
        '      WAI',
        '      LDA T2L',
        '      STA LOG,Y',
        '      INY',
        '      LDA T2L           ; which this lets go of',
        '      LDA #$02          ; port A bit 1 is on NMIB',
        '      TRB PORTA',
        '      TSB PORTA',
        '      LDA T2L',
        '      STA LOG,Y',
        '      INY',
        '      DEX',
        '      BNE loop',
        '      STP',
        'nmi:  PHA',
        '      LDA T2L',
        '      EOR #$FF',
        '      STA LOG,Y',
        '      INY',
        '      PLA',
        'irq:  RTI',
      ],
      { nets: { ...VIA_IRQ, nmi: ['cpu.NMIB', 'via.PA1'] } },
    );
  });

  it('shifts bits, and shakes hands with itself', () => {
    both(
      [
        '      LDA #$FF',
        '      STA DDRB',
        '      LDX #3',
        'modes: LDA modes2,X      ; out on the clock, on timer 2, in on both',
        '      STA ACR',
        '      LDA #7',
        '      STA T2L',
        '      LDA #$A5',
        '      STA SR',
        '      LDA #$04',
        'full: BIT IFR',
        '      BEQ full',
        '      LDA T1L',
        '      JSR note',
        '      LDA SR',
        '      JSR note',
        '      DEX',
        '      BPL modes',
        '      STZ ACR',
        '      LDA #$AA          ; both ports answer with a pulse when used',
        '      STA PCR',
        '      LDX #3',
        'again: STA PORTB          ; CB2 pulses, and CA1 sees it',
        '      LDA IFR',
        '      JSR note',
        '      LDA PORTA         ; CA2 pulses, and CB1 sees it',
        '      LDA IFR',
        '      JSR note',
        '      DEX',
        '      BNE again',
        '      STP',
        'modes2: .byte $18, $14, $08, $04',
        'nmi:',
        'irq:  RTI',
        ...NOTE,
      ],
      { nets: { hands: ['via.CA1', 'via.CB2'], shake: ['via.CB1', 'via.CA2'] } },
    );
  });

  it('writes to a latch on its bus, which only the wires know of', () => {
    both(
      [
        '      LDX #0',
        'loop: TXA',
        '      STA $4000',
        '      STA $0300,X',
        '      LDA T1L',
        '      JSR note',
        '      INX',
        '      CPX #12',
        '      BNE loop',
        '      STP',
        'nmi:',
        'irq:  RTI',
        ...NOTE,
      ],
      {
        parts: { pick: '74LS138', latch: '74LS273' },
        nets: {
          // $4000: A15 low, A14 high, A13 and A12 low, while the clock is high and it's a write.
          '+': ['pick.VCC', 'latch.VCC', 'latch.CLR'],
          '-': ['pick.GND', 'latch.GND'],
          a12: ['pick.A'],
          a13: ['pick.B'],
          a15: ['pick.C'],
          io: ['pick.G2A'],
          rw: ['pick.G2B'],
          phi2: ['pick.G1'],
          cp: ['pick.Y0', 'latch.CLK'],
          ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`d${i}`, [`latch.${i + 1}D`]])),
        },
      },
    );
  });

  it('keeps an open port pin as it last was', () => {
    // Every pin of a W65C22S but PHI2 has a bus holding device.
    const run = both([
      '      LDX #3',
      'loop: LDA #$FF',
      '      STA DDRA',
      '      LDA levels,X',
      '      STA PORTA',
      '      STZ DDRA          ; let go of them all',
      '      LDA PORTA',
      '      JSR note',
      '      DEX',
      '      BPL loop',
      '      STP',
      'levels: .byte $00, $A5, $5A, $FF',
      'nmi:',
      'irq:  RTI',
      ...NOTE,
    ]);
    expect([...run.ram.slice(0x400, 0x404)]).toEqual([0xff, 0x5a, 0xa5, 0x00]);
  });

  it('comes to the same whether or not someone looks at its bus on the way', () => {
    const counts = [
      '      LDA #$FF',
      '      STA DDRB',
      '      LDA #$C0',
      '      STA ACR',
      '      STA IER',
      '      LDA #99',
      '      STA T1L',
      '      STZ T1H',
      '      CLI',
      'loop: INX',
      '      STX PORTB',
      '      CPY #200',
      '      BCC loop',
      '      SEI',
      '      STP',
      'irq:  LDA T1L',
      '      EOR IFR',
      '      JSR note',
      'nmi:  RTI',
      ...NOTE,
    ];
    const doc = computer([...START, ...counts, ...END], { nets: VIA_IRQ, parts });
    const seen = [[], [0.0021, 0.0043, 0.0088, 0.0123], [0.001, 0.0011, 0.0012, 0.0171]].map((turns) => {
      const run = new Running(doc);
      let looking = false;
      const at = [...turns];
      while (!run.cpu.stopped && run.sim.time < 0.05) {
        if (at.length && run.sim.time >= at[0]) {
          at.shift();
          looking = !looking;
          run.sim.lookAt(looking ? [pinAt(doc, 'cpu', 9)] : []);
        }
        run.sim.advance(0.0001);
      }
      expect(run.cpu.stopped).toBe(true);
      const { a, x, y, sp, pc, p, cycles } = run.cpu;
      return { a, x, y, sp, pc, p, cycles, log: [...run.ram.slice(0x400, 0x4c8)].join(' ') };
    });
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
  });

  it('says so when the terminal is at another speed than the computer', () => {
    const says = (baud: number): string | undefined => {
      const doc = computer(
        [
          ...START,
          '      LDA #$1F',
          '      STA $5003',
          '      LDA #$0B',
          '      STA $5002',
          '      LDX #0',
          'loop: LDA text,X',
          '      BEQ done',
          '      STA $5000',
          '      INX',
          '      LDY #110',
          'wait: DEY',
          '      BNE wait',
          '      BRA loop',
          'done: STP',
          'text: .ascii "Hello, world! 0123456789"',
          '      .byte 0',
          'nmi:',
          'irq:  RTI',
          ...END,
        ],
        { parts: { ...parts, usb: { def: 'usb-serial', value: baud } } },
      );
      const run = new Running(doc);
      for (let i = 0; i < 30; i++) run.sim.advance(0.001);
      if (baud === 19200) expect(run.usb.terminal.text).toBe('Hello, world! 0123456789');
      return run.usb.trouble()?.message;
    };
    expect(says(19200)).toBeUndefined();
    for (const baud of [2400, 9600, 38400, 57600, 115200])
      expect(says(baud), `${baud}`).toBe(`What comes in on RXD isn’t at ${baud} baud.`);
  });
});
