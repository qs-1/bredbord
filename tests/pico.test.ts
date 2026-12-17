import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PICO_PIN_NAMES, TFT_PIN_NAMES, AMP_PIN_NAMES } from '../src/engine/parts';
import { PicoApart } from '../src/engine/sim/pico/apart';
import { setPicoFiles, type PicoFiles, type PicoThread } from '../src/engine/sim/pico/chip';
import { readProgram } from '../src/engine/sim/pico/program';
import { wiringFaults } from '../src/engine/sim/pico/wiring';
import type { AmpState } from '../src/engine/sim/amp';
import { checkMicroPython } from '../src/engine/sim/pico/check';
import { tftPicture } from '../src/engine/sim/tft';
import { PYTHON } from '../src/code/python';
import { Bench } from './helpers/bench';

// A chip running real programs: slower than most tests, more so beside the others.
vi.setConfig({ testTimeout: 120_000 });

const FILES: PicoFiles = {
  core: () => WebAssembly.compile(readFileSync(createRequire(import.meta.url).resolve('rp2040-wasm/rp2040.wasm'))),
  rom: async () => new Uint8Array(readFileSync(createRequire(import.meta.url).resolve('rp2040-wasm/bootrom-b2.bin'))),
  firmware: async (name) => new Uint8Array(readFileSync(`public/pico/${name}.uf2`)),
};
beforeAll(() => setPicoFiles(FILES));

/** The hole one row out from a Pico pin, by name: the Pico sits in rows h and c from column 1. */
const at = (name: string, row?: string): string => {
  const pin = PICO_PIN_NAMES.indexOf(name) + 1;
  return pin <= 20 ? `${row ?? 'i'}${pin}` : `${row ?? 'd'}${41 - pin}`;
};
const PICO_HOLES = [
  ...Array.from({ length: 20 }, (_, i) => `h${i + 1}`),
  ...Array.from({ length: 20 }, (_, i) => `c${20 - i}`),
];
const base64 = (s: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

/** A Pico with `code` saved as main.py. */
const pico = (code: string): Bench => new Bench(false).part('pico', 'pico', PICO_HOLES, { data: base64(code) });

/** Runs the circuit on, a slice at a time, until `done` or `seconds` of circuit time; lets the core load first. */
async function run(b: Bench, seconds: number, done: () => boolean = () => false): Promise<void> {
  b.run();
  for (let i = 0; i < 100 && !b.sim.snapshot().mcus.get('pico')?.serial; i++) {
    b.sim.advance(0.002);
    await new Promise((r) => setTimeout(r, 2));
  }
  const end = b.sim.time + seconds;
  while (b.sim.time < end && !done()) b.sim.advance(0.01);
}
const serial = (b: Bench): string => b.sim.snapshot().mcus.get('pico')?.serial ?? '';

describe('a Pico running MicroPython in the circuit', () => {
  it('saves the code as main.py and runs it, blinking an LED at its own pace', async () => {
    const b = pico(
      'from machine import Pin\nimport time\nled = Pin(15, Pin.OUT)\nprint("on")\nwhile True:\n    led.toggle()\n    time.sleep_ms(10)\n',
    )
      .part('r', 'resistor', ['j20', 'j25'], { value: 330 })
      .part('led', 'led-red', ['j26', 'j27'])
      .wire('f25', 'f26')
      .wire('f27', at('GND', 'j'));
    await run(b, 2, () => serial(b).includes('on'));
    expect(serial(b)).toBe('MPY: soft reboot\r\non\r\n');
    let rises = 0;
    let was = false;
    for (let i = 0; i < 200; i++) {
      b.sim.advance(0.001);
      const lit = (b.sim.snapshot().leds.get('led')?.current ?? 0) > 1e-3;
      if (lit && !was) rises++;
      was = lit;
    }
    // On 10 ms, off 10 ms: 10 in 0.2 s.
    expect(rises).toBeGreaterThanOrEqual(9);
    expect(rises).toBeLessThanOrEqual(11);
    expect(b.sim.snapshot().leds.get('led')!.current).toBeLessThan(0.006);
  });

  it('reads a button through its pull-up', async () => {
    const b = pico(
      'from machine import Pin\nled = Pin(15, Pin.OUT)\nb = Pin(14, Pin.IN, Pin.PULL_UP)\nwhile True:\n    led.value(not b.value())\n',
    )
      .part('btn', 'button', ['i19', 'j19', 'i60', 'j60'])
      .wire('h60', at('GND', 'j'))
      .part('load', 'resistor', ['j20', 'j8'], { value: 10000 });
    await run(b, 1.5);
    const gp15 = (): number => b.v(at('GP15'));
    expect(gp15()).toBeLessThan(0.5);
    b.run(['btn']);
    b.sim.advance(0.01);
    expect(gp15()).toBeGreaterThan(3);
    b.run([]);
    b.sim.advance(0.01);
    expect(gp15()).toBeLessThan(0.5);
  });

  it('warns about 5 V on a pin, and not about 3.3 V, an open pin or 5 V through a divider', async () => {
    const voltage = (b: Bench): string[] =>
      b.sim
        .snapshot()
        .problems.map((p) => p.message)
        .filter((m) => m.startsWith('Too much voltage'));
    const idle = 'import time\nwhile True:\n    time.sleep(1)\n';
    const wired = pico(idle).wire(at('VBUS', 'a'), at('GP15', 'j'));
    await run(wired, 0.2);
    expect(voltage(wired)).toEqual(['Too much voltage: 5.0 V on GP15, limit 3.3 V.']);
    const safe = pico(idle)
      .wire(at('3V3', 'a'), at('GP14', 'j'))
      .part('r1', 'resistor', [at('VBUS', 'a'), 'a25'], { value: 1000 })
      .part('r2', 'resistor', ['b25', 'a30'], { value: 2000 })
      .wire('b30', at('GND', 'j'))
      .wire('c25', at('GP13', 'j'));
    await run(safe, 0.2);
    expect(safe.v(at('GP13'))).toBeCloseTo(3.33, 1);
    expect(voltage(safe)).toEqual([]);
  });

  it('says on which line the code went wrong', async () => {
    const b = pico('x = 1\ny = 2\nz = not_defined + y\n');
    await run(b, 2, () => !!b.sim.snapshot().mcus.get('pico')?.error);
    expect(b.sim.snapshot().mcus.get('pico')?.error).toEqual({
      line: 3,
      text: "NameError: name 'not_defined' isn't defined",
    });
  });

  it('sends and takes serial through a wire, and reads a voltage', async () => {
    const b = pico(
      'from machine import UART, Pin, ADC\nimport time\nu = UART(0, 115200, tx=Pin(0), rx=Pin(1))\nu.write(b"ping")\ntime.sleep_ms(20)\nprint(u.read(), round(ADC(26).read_u16() / 65535 * 3.3, 2))\n',
    )
      .wire(at('GP0', 'j'), at('GP1', 'j'))
      .part('r1', 'resistor', [at('3V3', 'a'), 'a25'], { value: 10000 })
      .part('r2', 'resistor', ['b25', at('GND', 'j').replace('3', '8')], { value: 10000 })
      .wire('c25', at('GP26', 'a'));
    await run(b, 2, () => serial(b).includes('ping'));
    expect(serial(b)).toContain("b'ping' 1.65");
  });
});

describe('checking MicroPython', () => {
  it('says what its compiler says, on its line', async () => {
    expect(await checkMicroPython('x = 1\nif x\n    print(x)\n')).toEqual([
      { line: 2, text: 'SyntaxError: invalid syntax' },
    ]);
    expect(await checkMicroPython('print("fine")\n')).toEqual([]);
    expect(await checkMicroPython('x = 1\nprint(x')).toEqual([{ line: 2, text: 'SyntaxError: invalid syntax' }]);
  });

  it('finds nothing wrong with the examples', async () => {
    for (const e of PYTHON.examples!) expect(await checkMicroPython(e.source), e.title).toEqual([]);
  });
});

describe('modules a Pico drives', () => {
  /** A TFT on header j40–j47, powered from the Pico, its signals on SPI0's pins. */
  function screen(b: Bench): Bench {
    const tft = (name: string): string => `i${40 + TFT_PIN_NAMES.indexOf(name)}`;
    b.part(
      'tft',
      'tft-st7735',
      Array.from({ length: 8 }, (_, i) => `j${40 + i}`),
    );
    b.wire(tft('GND'), at('GND', 'j')).wire(tft('VCC'), at('3V3', 'a')).wire(tft('BL'), at('3V3', 'b'));
    for (const [pin, gp] of Object.entries({ SCL: 'GP18', SDA: 'GP19', DC: 'GP16', CS: 'GP17', RES: 'GP20' }))
      b.wire(tft(pin), at(gp, 'a'));
    return b;
  }
  /** Sets up an ST7735 for 16-bit colour, fills the window with red, then puts one green pixel top left. */
  const DRAW = (w: number, h: number): string => `from machine import Pin, SPI
import time
spi = SPI(0, baudrate=20000000, sck=Pin(18), mosi=Pin(19))
dc = Pin(16, Pin.OUT)
cs = Pin(17, Pin.OUT, value=1)
rst = Pin(20, Pin.OUT, value=1)
def cmd(c, d=b''):
    cs(0)
    dc(0)
    spi.write(bytes([c]))
    dc(1)
    if d:
        spi.write(d)
    cs(1)
rst(0)
time.sleep_ms(2)
rst(1)
cmd(0x11)
time.sleep_ms(10)
cmd(0x3a, b'\\x05')
cmd(0x36, b'\\x08')
cmd(0x29)
cmd(0x2a, bytes([0, 0, 0, ${w - 1}]))
cmd(0x2b, bytes([0, 0, 0, ${h - 1}]))
cmd(0x2c, b'\\xf8\\x00' * ${w * h})
cmd(0x2a, bytes([0, 0, 0, 0]))
cmd(0x2b, bytes([0, 0, 0, 0]))
cmd(0x2c, b'\\x07\\xe0')
print('drawn')
`;

  it('draws on a TFT, handed bytes whole when nothing else is on its wires', async () => {
    const b = screen(pico(DRAW(128, 160)));
    await run(b, 3, () => serial(b).includes('drawn'));
    expect(serial(b)).toContain('drawn');
    const tft = b.sim.snapshot().tfts.get('tft')!;
    expect(tft.on && !tft.asleep).toBe(true);
    expect(tft.ram[0]).toBe(0x07e0);
    expect(tft.ram[1]).toBe(0xf800);
    expect(tft.ram[128 * 160 - 1]).toBe(0xf800);
  });

  it('draws the same following the clock edge by edge when something else is on it', async () => {
    // A resistor on SCL: the screen reads it bit by bit off the circuit.
    const b = screen(pico(DRAW(2, 2))).part('pull', 'resistor', ['j30', 'j35'], { value: 100000 });
    b.wire('i30', at('GP18', 'b')).wire('i35', at('GND', 'j').replace('3', '8'));
    await run(b, 3, () => serial(b).includes('drawn'));
    const tft = b.sim.snapshot().tfts.get('tft')!;
    expect([tft.ram[0], tft.ram[1], tft.ram[128], tft.ram[129], tft.ram[2]]).toEqual([
      0x07e0, 0xf800, 0xf800, 0xf800, 0,
    ]);
  });

  it('runs the Screen example the right way up', async () => {
    const source = PYTHON.examples!.find((e) => e.title === 'Screen')!.source;
    const b = screen(pico(source));
    const tft = (): ReturnType<typeof b.sim.snapshot>['tfts'] extends Map<string, infer T> ? T : never =>
      b.sim.snapshot().tfts.get('tft')!;
    await run(b, 3, () => tft().ram.some((p) => p === 0xffff));
    b.sim.advance(0.1);
    const picture = tftPicture(tft());
    const at = (x: number, y: number): number[] => [...picture.subarray((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
    // Dark blue all over, white text in the top part, and the yellow ball low down.
    expect(at(2, 2)).toEqual([0, 0, 65]);
    const white = (y0: number, y1: number): number => {
      let n = 0;
      for (let y = y0; y < y1; y++) for (let x = 0; x < 160; x++) if (at(x, y)[2] > 200 && at(x, y)[0] > 200) n++;
      return n;
    };
    expect(white(20, 28)).toBeGreaterThan(100);
    expect(white(100, 128)).toBe(0);
    const yellow = Array.from({ length: 160 }, (_, x) => at(x, 80)).filter(
      ([r, g, bl]) => r > 200 && g > 150 && bl < 50,
    );
    expect(yellow.length).toBeGreaterThan(10);
  });

  it('plays what it sends an I2S amplifier', async () => {
    const b = pico(`from machine import I2S, Pin
import struct
a = I2S(0, sck=Pin(27), ws=Pin(28), sd=Pin(26), mode=I2S.TX, bits=16, format=I2S.STEREO, rate=16000, ibuf=4000)
buf = struct.pack('<hh', 8192, 8192) * 16 + struct.pack('<hh', -8192, -8192) * 16
while True:
    a.write(buf)
`);
    const amp = (name: string): string => `i${50 + AMP_PIN_NAMES.indexOf(name)}`;
    b.part(
      'amp',
      'i2s-amp',
      Array.from({ length: 7 }, (_, i) => `j${50 + i}`),
    );
    b.wire(amp('GND'), at('GND', 'j').replace('3', '8')).wire(amp('VIN'), at('VBUS', 'a'));
    b.wire(amp('DIN'), at('GP26', 'b')).wire(amp('BCLK'), at('GP27', 'a')).wire(amp('LRC'), at('GP28', 'a'));
    await run(b, 2, () => (b.sim.snapshot().amps.get('amp')?.hz ?? 0) > 0);
    const a = b.sim.snapshot().amps.get('amp') as AmpState;
    expect(a.hz).toBeGreaterThan(15800);
    expect(a.hz).toBeLessThan(16200);
    const last = a.ring.slice((a.written & 0x7fff) - 64, a.written & 0x7fff);
    expect(Math.max(...last)).toBeCloseTo(0.25, 2);
    expect(Math.min(...last)).toBeCloseTo(-0.25, 2);
  });
});

/** Doom on a Pico with its screen and amplifier, and a button that holds RUN low. */
function doom(): Bench {
  const b = new Bench(false).part('pico', 'pico', PICO_HOLES, { state: 1 });
  const tft = (name: string): string => `i${40 + TFT_PIN_NAMES.indexOf(name)}`;
  b.part(
    'tft',
    'tft-st7735',
    Array.from({ length: 8 }, (_, i) => `j${40 + i}`),
  );
  b.wire(tft('GND'), at('GND', 'j')).wire(tft('VCC'), at('3V3', 'a')).wire(tft('BL'), at('3V3', 'b'));
  for (const [pin, gp] of Object.entries({ SCL: 'GP18', SDA: 'GP19', DC: 'GP16', CS: 'GP17', RES: 'GP20' }))
    b.wire(tft(pin), at(gp, 'a'));
  const amp = (name: string): string => `i${50 + AMP_PIN_NAMES.indexOf(name)}`;
  b.part(
    'amp',
    'i2s-amp',
    Array.from({ length: 7 }, (_, i) => `j${50 + i}`),
  );
  b.wire(amp('GND'), at('GND', 'j').replace('3', '8')).wire(amp('VIN'), at('VBUS', 'a'));
  b.wire(amp('DIN'), at('GP26', 'b')).wire(amp('BCLK'), at('GP27', 'a')).wire(amp('LRC'), at('GP28', 'a'));
  b.part('reset', 'button', ['a30', 'b30', 'a35', 'b35']).wire('c30', at('RUN', 'a')).wire('c35', 'a3');
  return b;
}
const ram = (b: Bench): Uint16Array => b.sim.snapshot().tfts.get('tft')?.ram.slice() ?? new Uint16Array();
const lit = (b: Bench): number => ram(b).filter((p) => p !== 0).length;
const differ = (a: Uint16Array, b: Uint16Array): number => a.filter((p, i) => p !== b[i]).length;
const played = (b: Bench): number => b.sim.snapshot().amps.get('amp')?.written ?? 0;
const RETURN = 40; // SDL_SCANCODE_RETURN

describe('Doom, a program like any other', () => {
  it('draws, plays and takes keys over USB', async () => {
    const b = doom();
    await run(b, 8, () => lit(b) > 5000);
    expect(lit(b)).toBeGreaterThan(5000);
    // True colours: the panel is never told to invert them (hagl_hal does unless built with MIPI_DISPLAY_INVERT=0).
    expect(b.sim.snapshot().tfts.get('tft')!.inverted).toBe(false);
    expect(b.sim.snapshot().amps.get('amp')?.hz).toBeGreaterThan(0);
    // Once the title screen is up, a key brings up the menu over it.
    b.sim.advance(1.2);
    const before = ram(b);
    b.sim.type('pico', new Uint8Array([26, 0, RETURN]));
    b.sim.advance(0.2);
    b.sim.type('pico', new Uint8Array([26, 1, RETURN]));
    b.sim.advance(0.5);
    expect(differ(ram(b), before)).toBeGreaterThan(1000);
  });
});

describe('a played program, on a thread of its own', () => {
  /** Threads started and ended, and turns they have still to take. */
  let started = 0;
  let ended = 0;
  let due = 0;
  /** worker.ts, but in this thread, each message copied as it would be between two. */
  function thread(): PicoThread {
    started++;
    let over = false;
    const soon = (fn: () => unknown): void => {
      due++;
      setImmediate(async () => {
        if (!over) await fn();
        due--;
      });
    };
    const apart = new PicoApart((m, give) => {
      const data = structuredClone(m, { transfer: give });
      soon(() => own.onmessage?.call(own as Worker, { data } as MessageEvent));
    }, soon);
    const own: PicoThread = {
      onmessage: null,
      onerror: null,
      postMessage(m: unknown) {
        const data = structuredClone(m) as Parameters<PicoApart['hear']>[0];
        soon(() => apart.hear(data));
      },
      terminate() {
        over = true;
        ended++;
      },
    };
    return own;
  }
  beforeAll(() => setPicoFiles({ ...FILES, thread }));
  afterAll(() => setPicoFiles(FILES));

  /** Runs on for `seconds` of circuit time or until `done`, the thread getting its turns as it would beside it. */
  async function on(b: Bench, seconds: number, done: () => boolean = () => false): Promise<void> {
    const end = b.sim.time + seconds;
    while (b.sim.time < end && !done()) {
      b.sim.advance(0.01);
      for (let i = 0; due && i < 1000; i++) await new Promise((r) => setImmediate(r));
    }
  }
  async function title(): Promise<Bench> {
    const b = doom();
    b.run();
    for (let i = 0; i < 500 && !started; i++) {
      b.sim.advance(0.002);
      await new Promise((r) => setTimeout(r, 2));
    }
    await on(b, 10, () => lit(b) > 5000);
    expect(lit(b)).toBeGreaterThan(5000);
    return b;
  }

  it('draws, plays, takes keys, and carries on through a change elsewhere and a reset', async () => {
    started = ended = 0;
    const b = await title();
    expect(started).toBe(1);
    expect(b.sim.snapshot().tfts.get('tft')!.inverted).toBe(false);
    await on(b, 1.2);
    const before = ram(b);
    b.sim.type('pico', new Uint8Array([26, 0, RETURN]));
    await on(b, 0.2);
    b.sim.type('pico', new Uint8Array([26, 1, RETURN]));
    await on(b, 0.5);
    expect(differ(ram(b), before)).toBeGreaterThan(1000);

    // A part put down elsewhere: the same chip goes on, its picture kept and no sound lost.
    const menu = ram(b);
    // Samples land a few hundred at a time, not one by one, so a short stretch can count one lump more or less: a
    // second and a half keeps that to about 1% of what's counted, well inside what the check below lets through.
    const rate = async (): Promise<number> => {
      const [from, at] = [played(b), b.sim.time];
      await on(b, 1.5);
      return (played(b) - from) / (b.sim.time - at);
    };
    const steady = await rate();
    expect(steady).toBeGreaterThan(40_000);
    b.part('r', 'resistor', ['j58', 'j62'], { value: 1000 });
    b.run();
    expect(differ(ram(b), menu)).toBeLessThan(menu.length / 2);
    expect(lit(b)).toBeGreaterThan(5000);
    expect((await rate()) / steady).toBeCloseTo(1, 1);
    expect([started, ended]).toEqual([1, 0]);

    // RUN held low stops it; let go, it starts from the beginning, on the same thread.
    b.run(['reset']);
    await on(b, 0.1);
    const silent = played(b);
    await on(b, 0.3);
    expect(played(b)).toBe(silent);
    b.run([]);
    await on(b, 10, () => played(b) > silent && lit(b) > 5000);
    expect(played(b)).toBeGreaterThan(silent);
    expect(lit(b)).toBeGreaterThan(5000);
    expect([started, ended]).toEqual([1, 0]);

    // Taken off the board, its thread ends.
    b.doc.parts = b.doc.parts.filter((p) => p.id !== 'pico');
    b.run();
    b.sim.advance(0.01);
    expect(ended).toBe(1);
  });
});

describe('the Sound example', () => {
  it('plays tones on an amplifier', async () => {
    const b = pico(PYTHON.examples!.find((e) => e.title === 'Sound')!.source);
    const amp = (name: string): string => `i${50 + AMP_PIN_NAMES.indexOf(name)}`;
    b.part(
      'amp',
      'i2s-amp',
      Array.from({ length: 7 }, (_, i) => `j${50 + i}`),
    );
    b.wire(amp('GND'), at('GND', 'j').replace('3', '8')).wire(amp('VIN'), at('VBUS', 'a'));
    b.wire(amp('DIN'), at('GP26', 'b')).wire(amp('BCLK'), at('GP27', 'a')).wire(amp('LRC'), at('GP28', 'a'));
    await run(b, 3, () => (b.sim.snapshot().amps.get('amp')?.written ?? 0) > 4000);
    const a = b.sim.snapshot().amps.get('amp') as AmpState;
    expect(a.hz).toBeGreaterThan(15800);
    const last = a.ring.slice((a.written & 0x7fff) - 1000, a.written & 0x7fff);
    expect(Math.max(...last)).toBeGreaterThan(0.2);
  });
});

describe("a program's own description", () => {
  /** A UF2 holding `flash` from the start of flash. */
  function uf2(flash: Uint8Array): Uint8Array {
    const out = new Uint8Array(Math.ceil(flash.length / 256) * 512);
    const view = new DataView(out.buffer);
    for (let i = 0; i * 256 < flash.length; i++) {
      view.setUint32(i * 512, 0x0a324655, true);
      view.setUint32(i * 512 + 4, 0x9e5d5157, true);
      view.setUint32(i * 512 + 12, 0x10000000 + i * 256, true);
      view.setUint32(i * 512 + 16, 256, true);
      out.set(flash.subarray(i * 256, (i + 1) * 256), i * 512 + 32);
    }
    return out;
  }

  it('reads its name, pins and keys out of the UF2', () => {
    const flash = new Uint8Array(0x500);
    const view = new DataView(flash.buffer);
    const BASE = 0x10000000;
    let free = 0x300;
    const string = (s: string): number => {
      const at = free;
      flash.set(new TextEncoder().encode(s), at);
      free += s.length + 1;
      return BASE + at;
    };
    const entries: number[][] = [
      [(0x5052 << 16) | 6, 0x02031c86, string('Pong')],
      [9, (1 << 3) | (1 << 5), string('Left|Right')],
      [6 | (0x4242 << 16), 7, string('KeyW=Up')],
      [10 | (0x5052 << 16), 0, 0x4242 << 16, 7, string('Keys')],
      [6 | (0x4242 << 16), 7, string('KeyS=Down')],
      [6 | (0x4242 << 16), 8, string('KeyX=Not in the group')],
    ];
    let next = 0x240;
    entries.forEach((words, i) => {
      view.setUint32(0x200 + 4 * i, BASE + next, true);
      for (const w of words) {
        view.setUint32(next, w >>> 0, true);
        next += 4;
      }
    });
    [0x7188ebf2, BASE + 0x200, BASE + 0x200 + 4 * entries.length, 0, 0xe71aa390].forEach((w, i) =>
      view.setUint32(0x1d4 + 4 * i, w, true),
    );
    // A file for both Picos: the Pico 2's blocks are for the same addresses.
    const pico = uf2(flash);
    const pico2 = pico.slice();
    for (let o = 0; o < pico2.length; o += 512) {
      new DataView(pico2.buffer).setUint32(o + 8, 0x2000, true);
      new DataView(pico2.buffer).setUint32(o + 28, 0xe48bff59, true);
      pico2.fill(0, o + 32, o + 288);
    }
    expect(readProgram(Uint8Array.from([...pico, ...pico2]))).toEqual(readProgram(pico));
    const program = readProgram(pico);
    expect(program).toEqual({
      name: 'Pong',
      pins: [
        { gpio: 3, label: 'Left' },
        { gpio: 5, label: 'Right' },
      ],
      keys: [
        { code: 'KeyW', does: 'Up' },
        { code: 'KeyS', does: 'Down' },
      ],
    });
    // Wired the other way round, it says which to change.
    expect(wiringFaults({ pico: 'p', pins: { Left: 5, Right: 3, Other: 7 } }, program)).toEqual([
      'Wire Left to GP3, not GP5',
      'Wire Right to GP5, not GP3',
    ]);
  });

  it('makes nothing of a file that is no UF2, or says nothing', () => {
    const none = { name: '', pins: [], keys: [] };
    expect(readProgram(new TextEncoder().encode('<!doctype html>'.repeat(100)))).toEqual(none);
    expect(readProgram(uf2(new Uint8Array(0x400)))).toEqual(none);
  });
});
