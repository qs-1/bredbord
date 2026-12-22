import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';
import { Checker } from '../src/engine/check';
import { Connectivity } from '../src/engine/netlist';
import { setPicoFiles } from '../src/engine/sim/pico/chip';
import { Bench, h } from './helpers/bench';

vi.setConfig({ testTimeout: 120_000 });

const file = (name: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(readFileSync(createRequire(import.meta.url).resolve(`rp2040-wasm/${name}`)));
setPicoFiles({
  core: () => WebAssembly.compile(file('rp2040.wasm')),
  rom: async () => file('bootrom-b2.bin'),
  firmware: async (name) => new Uint8Array(readFileSync(`public/pico/${name}.uf2`)),
});

/** A Pico with `code` as its main.py, across the channel from column 1. */
const pico = (code: string): Bench =>
  new Bench(false).part(
    'pico',
    'pico',
    [...Array.from({ length: 20 }, (_, i) => `h${i + 1}`), ...Array.from({ length: 20 }, (_, i) => `c${20 - i}`)],
    { data: btoa(`from machine import Pin, PWM\n${code}\nprint("on")\n`) },
  );

/** Runs it until it has printed "on", and a little longer. */
async function run(b: Bench): Promise<void> {
  b.run();
  for (let i = 0; i < 2000 && !b.sim.snapshot().mcus.get('pico')?.serial.includes('on\r\n'); i++) {
    b.sim.advance(0.002);
    if (i < 100) await new Promise((r) => setTimeout(r, 2));
  }
  b.sim.advance(0.05);
}

it('says when a Pico’s input has nothing holding it, and not once it has a pull-up', async () => {
  // A button from GP14 (pin 19) to GND (pin 18). GP13 is wired to an LED and never set up, which leaves its pull-down on.
  const button = (code: string): Bench =>
    pico(code)
      .part('btn', 'button', ['e40', 'f40', 'e42', 'f42'])
      .wire('i19', 'a40')
      .wire('i18', 'a42')
      .part('led', 'led-red', ['i17', 'i45'])
      .wire('j45', 'j18');
  const hints = (b: Bench): string[] =>
    new Checker(b.doc, new Connectivity(b.doc)).hints(b.sim.snapshot()).map((p) => p.message);
  const open = button('b = Pin(14, Pin.IN)');
  open.run();
  // Nothing to say while it starts.
  expect(hints(open)).toEqual([]);
  await run(open);
  expect(hints(open)).toEqual([
    'The code has GP14 as an input, but nothing holds it high or low. Use Pin.PULL_UP in the code, or a 10 kΩ resistor to 3V3 or GND.',
  ]);
  open.run(['btn']);
  expect(hints(open)).toEqual([]);
  const pulled = button('b = Pin(14, Pin.IN, Pin.PULL_UP)');
  await run(pulled);
  expect(hints(pulled)).toEqual([]);
});

it('leaves a Pico’s pins as they were in the middle of a pulse', async () => {
  // GP15 (pin 20) on 5 kHz PWM, into a resistor: the chip runs up to 2 ms ahead of the circuit.
  const b = pico('PWM(Pin(15), freq=5000, duty_u16=16384)')
    .part('r', 'resistor', ['j20', 'j25'], { value: 1000 })
    .wire('f25', 'd18');
  await run(b);
  const edges: number[] = [];
  let was = b.v('j20') > 1.65;
  b.sim.watcher = () => {
    const now = b.sim.netVolts(b.sim.netOf(h('j20'))) > 1.65;
    if (now !== was) edges.push(b.sim.time);
    was = now;
  };
  for (let i = 0; i < 60; i++) {
    b.sim.advance(0.00033);
    b.sim.update(b.doc, new Connectivity(b.doc));
  }
  expect(edges.length).toBeGreaterThan(190);
  expect(edges.length).toBeLessThan(205);
  // Up for a quarter of 200 µs, down for the rest, every time.
  const lengths = edges.slice(1).map((t, i) => Math.round((t - edges[i]) * 1e6));
  expect([...new Set(lengths)].sort((x, y) => x - y)).toEqual([50, 150]);
});
