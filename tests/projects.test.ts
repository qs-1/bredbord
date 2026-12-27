// The examples with a program, and the one on the bench instruments: each does what it says.

import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as make from '../src/app/examples/make/projects';
import { Checker } from '../src/engine/check';
import type { CircuitDoc, PartDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { Ear } from '../src/engine/sim/ear';
import { lcdText } from '../src/engine/sim/lcd';
import type { Lcd1602I2c } from '../src/engine/sim/modules/lcd1602-i2c';
import type { Pixels } from '../src/engine/sim/modules/pixels';
import type { Ssd1306 } from '../src/engine/sim/modules/ssd1306';
import { Simulator } from '../src/engine/sim/simulator';
import { soundSince } from '../src/engine/sim/sound';
import { useEsp32, usePico } from './helpers/rig';
import { firmware } from './helpers/sketch';

const PROGRAMS = ['parking-sensor', 'keypad-lock', 'led-ring', 'weather-station', 'wifi-lamp'] as const;
const FILES = [...PROGRAMS, 'low-pass-filter', 'fuzz-pedal', 'running-light'] as const;
const path = (file: string): string => `src/app/examples/${file}`;
const text = (file: string): string => readFileSync(path(`make/${file}`), 'utf8').replaceAll('\r\n', '\n');
const sketch = async (name: string): Promise<make.Program> => {
  const source = text(`${name}.ino`);
  return { source, firmware: await firmware(source) };
};

// MAKE_EXAMPLES=1 npx vitest run tests/projects.test.ts writes them to their files.
if (process.env.MAKE_EXAMPLES) {
  const python = (name: string): make.Program => {
    const source = text(`${name}.py`);
    return { source, data: btoa(source) };
  };
  const made: Record<(typeof FILES)[number], CircuitDoc> = {
    'parking-sensor': make.parkingSensor(await sketch('parking-sensor')),
    'keypad-lock': make.keypadLock(await sketch('keypad-lock')),
    'led-ring': make.ledRing(await sketch('led-ring')),
    'weather-station': make.weatherStation(python('weather-station')),
    'wifi-lamp': make.wifiLamp(python('wifi-lamp')),
    'low-pass-filter': make.lowPassFilter(),
    'fuzz-pedal': make.fuzzPedal(),
    'running-light': make.runningLight(),
  };
  for (const name of FILES) writeFileSync(path(`${name}.breadboard.json`), `${JSON.stringify(made[name], null, 2)}\n`);
}

const saved = (name: (typeof FILES)[number]): CircuitDoc =>
  JSON.parse(readFileSync(path(`${name}.breadboard.json`), 'utf8')) as CircuitDoc;

/** One of them with the power on. */
class Running {
  readonly sim = new Simulator();
  private pressed: ReadonlySet<string> = new Set();
  constructor(readonly doc: CircuitDoc) {
    this.changed();
  }
  changed(): this {
    this.sim.run(this.doc, new Connectivity(this.doc), this.pressed, true);
    return this;
  }
  run(seconds: number): this {
    const end = this.sim.time + seconds;
    while (this.sim.time < end) this.sim.advance(0.002);
    return this;
  }
  /** Presses a key of part `def` for a moment. */
  key(def: string, name: string): this {
    this.pressed = new Set([`${this.part(def).id}:${name}`]);
    this.changed().run(0.06);
    this.pressed = new Set();
    return this.changed().run(0.06);
  }
  part(def: string): PartDoc {
    return this.doc.parts.find((p) => p.def === def)!;
  }
  /** Sets what's round part `def`, as its card's sliders do. */
  around(def: string, around: Record<string, number>): this {
    this.part(def).around = { ...this.part(def).around, ...around };
    return this.changed();
  }
  module<T>(def: string): T {
    return this.sim.snapshot().modules.get(this.part(def).id) as T;
  }
  get quiet(): boolean {
    const now = this.sim.snapshot();
    const hints = new Checker(this.doc, new Connectivity(this.doc)).hints(now);
    expect([...now.problems, ...hints].map((p) => p.message)).toEqual([]);
    return true;
  }
}
const lit = (r: Running, def: string): boolean => {
  const { id } = r.part(def);
  return (r.sim.snapshot().segments.get(id)?.[0].current ?? r.sim.snapshot().leds.get(id)?.current ?? 0) > 0.002;
};

describe('the examples with a program', () => {
  it('are what their makers make of the sketches beside them', async () => {
    const made = [
      ['parking-sensor', make.parkingSensor],
      ['keypad-lock', make.keypadLock],
      ['led-ring', make.ledRing],
    ] as const;
    for (const [name, doc] of made) {
      const file = saved(name);
      const { source, firmware: image } = file.parts.find((p) => p.def === 'nano')!;
      expect(source).toBe(text(`${name}.ino`));
      expect(file).toEqual(JSON.parse(JSON.stringify(doc({ source, firmware: image }))));
    }
    const pico = saved('weather-station').parts.find((p) => p.def === 'pico')!;
    expect(pico.source).toBe(text('weather-station.py'));
    expect(saved('wifi-lamp').parts.find((p) => p.def === 'esp32')!.source).toBe(text('wifi-lamp.py'));
    expect(atob(pico.data!)).toBe(pico.source);
    expect(saved('low-pass-filter')).toEqual(JSON.parse(JSON.stringify(make.lowPassFilter())));
    expect(saved('running-light')).toEqual(JSON.parse(JSON.stringify(make.runningLight())));
    expect(saved('fuzz-pedal')).toEqual(JSON.parse(JSON.stringify(make.fuzzPedal())));
  });

  it('beeps faster and changes its light as something gets nearer', () => {
    const r = new Running(saved('parking-sensor'));
    const beeps = (cm: number): number => {
      r.around('sensor-hcsr04', { distance: cm }).run(0.3);
      let n = 0;
      let was = false;
      for (let i = 0; i < 200; i++) {
        const on = r.run(0.008).module<{ says(): string }>('buzzer-active').says() === 'Beeping';
        if (on && !was) n++;
        was = on;
      }
      return n;
    };
    const slow = beeps(80);
    expect([lit(r, 'led-green'), lit(r, 'led-yellow'), lit(r, 'led-red')]).toEqual([true, false, false]);
    const fast = beeps(12);
    expect([lit(r, 'led-green'), lit(r, 'led-yellow'), lit(r, 'led-red')]).toEqual([false, false, true]);
    expect(r.module<{ says(): string }>('tm1637').says()).toContain('12');
    expect(slow).toBeGreaterThan(0);
    expect(fast).toBeGreaterThan(slow * 3);
    expect(r.quiet).toBe(true);
  }, 60_000);

  it('opens for the right code and no other', () => {
    const r = new Running(saved('keypad-lock')).run(0.4);
    const screen = (): string => lcdText(r.module<Lcd1602I2c>('lcd-1602-i2c').reading())[0].trim();
    const arm = (): number => r.module<{ angle: number }>('servo-sg90').angle;
    expect(screen()).toBe('Enter the code');
    for (const key of '2580#') r.key('keypad-4x4', key);
    expect(screen()).toBe('Wrong code');
    r.run(1.6);
    const shut = arm();
    for (const key of '1234#') r.key('keypad-4x4', key);
    expect(screen()).toBe('Open');
    expect(Math.abs(r.run(0.6).module<{ angle: number }>('servo-sg90').angle - shut)).toBeGreaterThan(80);
    r.run(3);
    expect(Math.abs(arm() - shut)).toBeLessThan(3);
    expect(screen()).toBe('Enter the code');
    expect(r.quiet).toBe(true);
  }, 60_000);

  it('runs a light round the ring, faster with one knob and another colour with the other', () => {
    const r = new Running(saved('led-ring')).run(0.5);
    const brightest = (): number => {
      const { colors } = r.module<Pixels>('pixels-ws2812-16');
      const sums = Array.from({ length: 16 }, (_, i) => colors[i * 3] + colors[i * 3 + 1] + colors[i * 3 + 2]);
      return sums.indexOf(Math.max(...sums));
    };
    const turn = (knob: number, to: number): void => {
      r.doc.parts.filter((p) => p.def === 'pot')[knob].state = to;
      r.changed().run(0.05);
    };
    const round = (speed: number): number => {
      turn(1, speed);
      const from = brightest();
      r.run(0.2);
      return (brightest() - from + 16) % 16;
    };
    expect(round(900)).toBeGreaterThan(round(200));
    /** Which of red, green and blue there's most of in the brightest light. */
    const tint = (): number => {
      const { colors } = r.module<Pixels>('pixels-ws2812-16');
      const rgb = [...colors.slice(brightest() * 3, brightest() * 3 + 3)];
      return rgb.indexOf(Math.max(...rgb));
    };
    turn(0, 0);
    r.run(0.1);
    const first = tint();
    turn(0, 400);
    r.run(0.1);
    expect(tint()).not.toBe(first);
    expect(r.quiet).toBe(true);
  }, 60_000);

  it('shows the weather on its screen', async () => {
    usePico();
    const r = new Running(saved('weather-station'));
    const screen = (): Ssd1306 | undefined => r.module('oled-ssd1306');
    /** Dots lit in a stretch of the screen: eight rows a page. */
    const dots = (page: number, from: number, to: number): number =>
      [...screen()!.ram.slice(page * 128 + from, page * 128 + to)].reduce((n, byte) => {
        for (let b = byte; b; b &= b - 1) n++;
        return n;
      }, 0);
    // Its program loads by itself, in real time.
    for (let i = 0; i < 400 && screen()?.says() !== 'On'; i++) {
      r.run(0.01);
      await new Promise((done) => setTimeout(done, 5));
    }
    const graph = (): number => [4, 5, 6, 7].reduce((n, page) => n + dots(page, 0, 128), 0);
    const first = r.run(0.6) && graph();
    // Letters at the top left, and nothing between them and what's at the right.
    expect(dots(0, 0, 48)).toBeGreaterThan(40);
    expect(dots(0, 60, 86)).toBe(0);
    // The line grows, and climbs when it gets warmer.
    r.around('sensor-bme280', { temperature: 30 }).run(1.8);
    expect(graph()).toBeGreaterThan(first + 40);
    const pico = r.sim.snapshot().mcus.get(r.part('pico').id)!;
    expect(pico.serial).not.toContain('Traceback');
    expect(r.quiet).toBe(true);
  }, 60_000);

  it('is a lamp that its web page sets', async () => {
    useEsp32();
    const r = new Running(saved('wifi-lamp'));
    const board = r.part('esp32').id;
    const serial = (): string => r.sim.snapshot().mcus.get(board)?.serial ?? '';
    const lit = (): Uint8Array | undefined => r.module<Pixels>('pixels-ws2812-16')?.colors;
    /** Runs till `done`, letting what's promised happen. */
    const until = async (done: () => boolean, seconds: number): Promise<void> => {
      for (const end = r.sim.time + seconds; !done() && r.sim.time < end;) {
        r.run(0.004);
        await new Promise((next) => setTimeout(next));
      }
    };
    const get = async (path: string): Promise<string> => {
      let said = '';
      void r.sim
        .webOf(board)!
        .ask({ method: 'GET', path })
        .then((a) => (said = new TextDecoder().decode(a.body)));
      await until(() => said !== '', 20);
      return said;
    };
    await until(() => serial().includes('The lamp is at http://10.0.2.15'), 20);
    const first = [...lit()!];
    expect(first[0]).toBeGreaterThan(0);
    expect(await get('/')).toContain('<h1>Lamp</h1>');
    expect(await get('/set?bright=100')).toBe('On, at 100%');
    expect(await get('/set?colour=0000ff')).toBe('On, at 100%');
    r.run(0.05);
    expect([...lit()!]).toEqual(Array(16).fill([0, 0, 255]).flat());
    expect(await get('/set?on=other')).toBe('Off');
    r.run(0.05);
    expect([...lit()!]).toEqual(Array(48).fill(0));
    expect(serial()).not.toContain('Traceback');
    expect(r.quiet).toBe(true);
  }, 120_000);

  it('runs one light along ten LEDs and starts again, faster or slower by its knob', () => {
    /** Which LEDs are lit, one step after another, and how long a step takes. */
    const steps = (knob: number, seconds: number): { lit: number[][]; each: number } => {
      const doc = saved('running-light');
      doc.parts.find((p) => p.def === 'pot')!.state = knob;
      const r = new Running(doc).run(0.05);
      const leds = doc.parts.filter((p) => p.def === 'led-red');
      const on = (): number[] => {
        const now = r.sim.snapshot().leds;
        return leds.flatMap((led, i) => ((now.get(led.id)?.current ?? 0) > 0.003 ? [i] : []));
      };
      const lit = [on()];
      const from = r.sim.time;
      while (r.sim.time < from + seconds) {
        r.sim.advance(0.0005);
        const now = on();
        if (now.length && `${now}` !== `${lit.at(-1)}`) lit.push(now);
      }
      expect(r.quiet).toBe(true);
      return { lit, each: seconds / (lit.length - 1) };
    };
    const { lit, each } = steps(500, 1);
    lit.slice(1).forEach((now, i) => expect(now).toEqual([(lit[i][0] + 1) % 10]));
    expect(each).toBeGreaterThan(0.06);
    expect(each).toBeLessThan(0.1);
    const ends = [steps(0, 0.4).each, steps(1000, 0.4).each].sort((a, b) => a - b);
    expect(ends[0]).toBeLessThan(0.02);
    expect(ends[1]).toBeGreaterThan(0.1);
  });

  it('lets a wave at its corner through at 70 %, and one ten times as fast at a tenth', () => {
    const swing = (hz: number): number => {
      const doc = saved('low-pass-filter');
      doc.generators![0].hz = hz;
      const r = new Running(doc).run(0.02);
      const out = r.sim.netOf({ board: 'b1', hole: 'a32' });
      let [low, high] = [Infinity, -Infinity];
      for (let i = 0; i < 400; i++) {
        r.sim.advance(1 / hz / 97);
        const v = r.sim.netVolts(out);
        [low, high] = [Math.min(low, v), Math.max(high, v)];
      }
      return (high - low) / 4;
    };
    expect(swing(1000)).toBeCloseTo(0.705, 1);
    expect(swing(10_000)).toBeCloseTo(0.099, 1);
  });

  it('makes a fuzz of a guitar: louder, cut flat at both ends, and as much as its pots say', () => {
    /** What's at some holes with the pots so: how high and low each goes, and how much of the time it's near either. */
    const at = (fuzz: number, volume: number, ...holes: string[]): { swing: number; flat: number }[] => {
      const doc = saved('fuzz-pedal');
      doc.parts.filter((p) => p.def === 'pot').forEach((p, i) => (p.state = [fuzz, volume][i]));
      const r = new Running(doc);
      const ears = holes.map((hole) => ({ net: r.sim.netOf({ board: 'b1', hole }), ear: new Ear((v) => v) }));
      r.sim.ears = ears;
      r.run(1.4);
      expect(r.quiet).toBe(true);
      return ears.map(({ ear }) => {
        const heard = soundSince(ear, ear.written - 24_000)!.samples;
        const [low, high] = [heard.reduce((m, v) => Math.min(m, v)), heard.reduce((m, v) => Math.max(m, v))];
        const near = heard.filter((v) => v < low + (high - low) * 0.15 || v > high - (high - low) * 0.15).length;
        return { swing: high - low, flat: near / heard.length };
      });
    };
    const [guitar, full, loud] = at(0, 0, 'a9', 'd26', 'a37');
    const [less] = at(1000, 0, 'd26');
    const [down] = at(0, 900, 'a37');
    expect(guitar.swing).toBeLessThan(0.2);
    expect(guitar.flat).toBeLessThan(0.1);
    // At the second transistor's collector it goes nearly as far as the 9 V lets it, and stays there.
    expect(full.swing).toBeGreaterThan(7);
    expect(full.flat).toBeGreaterThan(0.75);
    expect(less.flat).toBeLessThan(0.6);
    expect(loud.swing).toBeGreaterThan(guitar.swing * 1.5);
    expect(down.swing).toBeLessThan(loud.swing / 5);
  }, 60_000);
});
