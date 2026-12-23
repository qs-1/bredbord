import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Simulation } from '../src/app/simulation';
import type { SceneSync } from '../src/app/scene-sync';
import { Store } from '../src/app/store';
import { HINT_AFTER } from '../src/engine/check';
import type { CircuitDoc, GeneratorDoc, MeterDoc, WireDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { LOGIC_HIGH, type ChipIO, type ChipState } from '../src/engine/sim/chips';
import type { View } from '../src/view/view';
import type { WireLevel } from '../src/view/wires';
import { Bench, h, pinHole, rail, railNear, sameStrip } from './helpers/bench';

/** The desk's running circuit, with nothing drawn: what's drawn is only asked where things are. */
function desk(doc: CircuitDoc): {
  store: Store;
  sim: Simulation;
  /** Picks a part or a wire up, or puts it down. */
  carry: (id: string | null) => void;
  levels: () => Map<string, WireLevel>;
} {
  const store = new Store(doc);
  let hidden: string | null = null;
  let level: ((w: WireDoc) => WireLevel) | null = null;
  const sync = {
    connectivity: new Connectivity(store.doc),
    layoutVersion: 0,
    onHiddenChange: null as (() => void) | null,
    setPressed: () => {},
    partMatrix: () => null,
    isHidden: (id: string) => id === hidden,
    wires: { showLevels: (fn: typeof level) => ((level = fn), false) },
    supplies: { show: () => {} },
    meters: { show: () => {} },
    scopes: { show: () => {} },
  };
  store.subscribe(() => (sync.connectivity = new Connectivity(store.doc)));
  const view = {
    world: new THREE.Group(),
    stats: { lastRender: 0, took: 0 },
    invalidate: () => {},
    onLamp: () => {},
  } as unknown as View;
  const sim = new Simulation(store, sync as unknown as SceneSync, view);
  return {
    store,
    sim,
    carry: (id) => {
      hidden = id;
      sync.onHiddenChange!();
    },
    levels: () => new Map(store.doc.wires.map((w) => [w.id, level!(w)])),
  };
}

const lamp = (): Bench =>
  new Bench()
    .wire(rail('T+', 9), 'b10')
    .part('led', 'led-red', ['a10', 'a11'])
    .part('r', 'resistor', ['b11', 'b14'], { value: 470 })
    .wire('a14', rail('T-', 14));

/** Lets this much real time go by, a frame at a time. */
const wait = (seconds: number): void => void vi.advanceTimersByTime(seconds * 1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (fn: (t: number) => void) =>
    setTimeout(() => fn((now = Math.max(now + 1, performance.now()))), 16),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the running circuit on the desk', () => {
  it('is only put together again for a change that’s something to it', () => {
    const { store, sim } = desk(lamp().doc);
    sim.setRunning(true);
    const inner = (sim as unknown as { sim: { generation: number } }).sim;
    const was = inner.generation;
    const heard = vi.fn();
    sim.onChange(heard);
    store.update((d) => (d.name = 'Lamp'));
    store.update((d) => (d.notes = [{ id: 'n', at: h('a10'), text: 'Here' }]));
    store.update((d) => (d.wires[0].color = 'green'));
    store.update((d) => (d.boards[0].x = 20));
    store.update((d) => (d.parts[1].source = 'void loop() {}'));
    expect(inner.generation).toBe(was);
    // The panels still hear of each.
    expect(heard).toHaveBeenCalledTimes(5);
    store.update((d) => (d.parts.find((p) => p.id === 'r')!.value = 1000));
    expect(inner.generation).toBe(was + 1);
    expect(sim.result.leds.get('led')!.current).toBeLessThan(0.004);
    store.update((d) => d.wires.pop());
    expect(inner.generation).toBe(was + 2);
  });

  it('reads a probe put on while it runs, with nothing put together again', () => {
    const { store, sim } = desk(lamp().doc);
    sim.setRunning(true);
    store.update((d) => (d.probes = [{ id: 'p', at: h('c10') }]));
    expect(sim.traces.get('p')!.v.at(-1)).toBeCloseTo(5);
  });

  describe('with a signal generator', () => {
    const played = (set: object) => {
      const b = new Bench();
      b.doc.parts = [];
      b.doc.generators = [
        { id: 'g', x: 0, z: -90, wave: 'sine', hz: 1000, volts: 4, offset: 1, ...set } as GeneratorDoc,
      ];
      b.doc.meters = [{ id: 'm', x: 0, z: 90, mode: 'dcv' }];
      b.doc.wires = [
        { id: 'a', a: { board: 'g', hole: 'OUT' }, b: h('a10'), color: 'red' },
        { id: 'b', a: { board: 'g', hole: 'GND' }, b: h('a20'), color: 'black' },
        { id: 'c', a: { board: 'm', hole: 'V' }, b: h('b10'), color: 'red' },
        { id: 'd', a: { board: 'm', hole: 'COM' }, b: h('b20'), color: 'black' },
      ];
      const { store, sim } = desk(b.doc);
      expect(sim.setRunning(true)).toBe(true);
      const read = (mode: MeterDoc['mode']) => {
        store.update((d) => (d.meters![0].mode = mode));
        wait(0.4);
        return sim.meterInputs(store.doc.meters![0]);
      };
      return { store, sim, read };
    };

    it('has a meter show its average, its RMS and its frequency', () => {
      const { read, sim } = played({});
      expect(read('dcv').volts).toBeCloseTo(1, 2);
      expect(read('acv').volts).toBeCloseTo(Math.SQRT2, 2);
      expect(read('hz').hertz).toBeCloseTo(1000, 0);
      expect(sim.switching(h('a10'))).toEqual({
        hz: expect.closeTo(1000, 3),
        duty: 0.5,
        swing: { low: expect.closeTo(-1, 5), high: expect.closeTo(3, 5) },
      });
      // One too slow for that is read as it goes.
      expect(played({ hz: 0.5, wave: 'triangle', offset: 2 }).read('dcv').volts).not.toBeCloseTo(2, 1);
    });

    it('says a pin switches or doesn’t, not first one and then the other, however fast it is', () => {
      for (const hz of [0.5, 1.5, 3, 5, 8, 12, 17, 30]) {
        const { sim } = played({ wave: 'square', volts: 5, offset: 2.5, hz });
        wait(1.2);
        const said: boolean[] = [];
        for (let i = 0; i < 20; i++) {
          wait(0.13);
          said.push(sim.switching(h('a10')) !== null);
        }
        expect(new Set(said).size, `${hz} Hz: ${said}`).toBe(1);
        expect(said[0], `${hz} Hz`).toBe(hz > 2);
      }
    });

    it('lists what’s wrong at the top of every wave all the while, and not once that’s put right', () => {
      const { store, sim } = played({ hz: 2, volts: 4, offset: 2 });
      // An amplifier following it, asked for more current than it has.
      const more = new Bench()
        .part('u', 'LM358', ['e30', 'e31', 'e32', 'e33', 'f33', 'f32', 'f31', 'f30'])
        .part('r', 'resistor', ['b30', 'b40'], { value: 47 })
        .wire('a30', 'a31')
        .wire('c10', 'a32');
      for (const hole of ['a33', 'c20', 'a40']) more.toRail(hole, 'T-', 20);
      more.toRail('j30', 'T+');
      store.update((d) => {
        d.parts.push(...more.doc.parts);
        d.wires.push(...more.doc.wires);
      });
      const listed = (): boolean => sim.result.problems.some((p) => p.partId === 'u');
      wait(1);
      for (let i = 0; i < 15; i++) {
        wait(0.1);
        expect(listed()).toBe(true);
      }
      store.update((d) => (d.parts.find((p) => p.id === 'r')!.value = 1e5));
      expect(listed()).toBe(false);
    });

    it('stops where a breakpoint’s level is reached, on a wave', () => {
      const { store, sim } = played({ hz: 100 });
      store.update((d) => (d.probes = [{ id: 'p', at: h('c10'), break: 'rise' }]));
      const hit = vi.fn();
      sim.onBreak(hit);
      wait(0.1);
      expect(sim.isPaused).toBe(true);
      expect(hit).toHaveBeenCalledOnce();
      expect(sim.result.volts(h('a10'))).toBeCloseTo(LOGIC_HIGH, 2);
    });
  });

  it('says why nothing happens once that has held, with nothing in the circuit ticking', () => {
    const { store, sim } = desk(lamp().doc);
    const turn = (): void =>
      store.update((d) => {
        const led = d.parts.find((p) => p.id === 'led')!;
        led.pins = [led.pins[1], led.pins[0]];
      });
    const listed = (): string[] => sim.result.problems.map((p) => p.message);
    turn();
    wait(HINT_AFTER / 1000 + 1);
    // Not with the power off.
    expect(listed()).toEqual([]);
    sim.setRunning(true);
    wait(HINT_AFTER / 1000 - 0.1);
    expect(listed()).toEqual([]);
    const heard = vi.fn();
    sim.onChange(heard);
    wait(0.2);
    expect(listed()).toEqual(['LED is in backwards. Turn it round with Rotate.']);
    expect(heard).toHaveBeenCalled();
    turn();
    expect(listed()).toEqual([]);
    wait(HINT_AFTER / 1000 + 1);
    expect(listed()).toEqual([]);
  });

  it('keeps quiet while a part or a wire is being carried, and with the power off', () => {
    const b = lamp();
    b.doc.wires[1].a = h('a15');
    const { sim, carry } = desk(b.doc);
    sim.setRunning(true);
    wait(HINT_AFTER / 1000 + 0.1);
    expect(sim.result.problems.map((p) => p.wireId)).toEqual(['w1']);
    for (const id of ['w1', 'led']) {
      carry(id);
      expect(sim.result.problems).toEqual([]);
      wait(1);
      expect(sim.result.problems).toEqual([]);
      carry(null);
      expect(sim.result.problems).toHaveLength(1);
    }
    sim.setRunning(false);
    expect(sim.result.problems).toEqual([]);
  });

  it('lists what harms a part first, then what else is wrong, then the hints', () => {
    const b = lamp()
      .chip('u', '74LS00', 20, false)
      .part('burn', 'led-red', [railNear('T+', 40), railNear('T-', 40)])
      .wire(rail('T+', 50), 'a60');
    const { sim } = desk(b.doc);
    sim.setRunning(true);
    wait(HINT_AFTER / 1000 + 0.1);
    expect(sim.result.problems.map((p) => p.message.split(/[ .:]/)[0])).toEqual(['Too', 'No', 'The']);
    expect(sim.result.problems.map((p) => !!p.hint)).toEqual([false, false, true]);
  });

  it('shows a TTL output lighting an LED straight off it as high, on wires and at a breakpoint', () => {
    // One gate drives an LED with no resistor, which holds its output at 1.8 V.
    const b = new Bench().chip('u', '74LS04', 20);
    const at = (pin: number): string => sameStrip(pinHole('74LS04', 20, pin));
    b.part('btn', 'button', ['e40', 'f40', 'e42', 'f42']).toRail('a42', 'T-', 42);
    b.wire(at(1), 'a40');
    b.wire(at(2), 'a50').part('led', 'led-red', ['b50', railNear('T-', 50)]);
    b.toRail(at(3), 'B-', 30);
    const line = b.doc.wires.find((w) => w.b.hole === 'a50')!.id;
    const { store, sim, levels } = desk(b.doc);
    sim.setRunning(true);
    sim.setWireLevels(true);
    expect(sim.result.volts(h('a50'))).toBeLessThan(0.5);
    expect(levels().get(line)).toBe('L');
    sim.press('btn');
    expect(sim.result.volts(h('a50'))).toBeGreaterThan(1.75);
    expect(sim.result.volts(h('a50'))).toBeLessThan(1.95);
    expect(levels().get(line)).toBe('H');
    // An open input sits at 1.6 V: neither.
    store.update((d) => d.wires.push({ id: 'open', a: h(at(9)), b: h('j55'), color: 'blue' }));
    expect(levels().get('open')).toBe('Z');
  });

  it('says what’s wrong once it has lasted, with nothing in the circuit ticking', () => {
    const { sim } = desk(
      new Bench().part('r', 'resistor', ['a10', 'a15'], { value: 33 }).toRail('b10', 'T+').toRail('b15', 'T-').doc,
    );
    const says = (): string[] => sim.result.problems.map((p) => p.message);
    sim.setRunning(true);
    wait(0.1);
    expect(says()).toEqual([]);
    wait(0.5);
    expect(says()).toEqual(['Too hot: 0.8 W in a resistor made for ¼ W.']);
    expect(sim.running).toBe(false);

    // 0.83 A from the power module, in resistors that stay cool.
    const b = new Bench();
    for (let i = 0; i < 20; i++)
      b.part(`r${i}`, 'resistor', [`${i % 2 ? 'a' : 'b'}${10 + Math.floor(i / 2) * 2}`, `${i % 2 ? 'c' : 'd'}40`], {
        value: 120,
      });
    for (let i = 0; i < 10; i++) b.toRail(`e${10 + i * 2}`, 'T+');
    b.toRail('e40', 'T-');
    const much = desk(b.doc).sim;
    much.setRunning(true);
    wait(0.6);
    expect(much.result.problems.map((p) => p.message).join()).toMatch(/^Too much current from the power module/);
  });

  it('keeps what an EEPROM was sent in the circuit it was sent in, not in the next one opened', () => {
    const with28C16 = (first: number): CircuitDoc => {
      const b = new Bench().chip('u', '28C16', 20);
      b.doc.parts.at(-1)!.data = btoa(String.fromCharCode(first));
      return b.doc;
    };
    const { store, sim } = desk(with28C16(1));
    const first = (): number => atob(store.doc.parts.find((p) => p.id === 'u')!.data!).charCodeAt(0);
    const write = (value: number): void => {
      const { chips } = (sim as unknown as { sim: { chips: { part: { id: string }; state: ChipState }[] } }).sim;
      const chip = chips.find((c) => c.part.id === 'u')! as unknown as ChipIO & { state: ChipState };
      chip.state.mem![0] = value;
      chip.wrote();
    };
    sim.setRunning(true);
    wait(0.2);
    write(99);
    sim.setRunning(false);
    expect(first()).toBe(99);
    store.replace(with28C16(77));
    wait(1);
    expect(first()).toBe(77);
    // And with the power left on.
    sim.setRunning(true);
    wait(0.2);
    write(99);
    store.replace(with28C16(55));
    wait(1);
    expect(first()).toBe(55);
  });

  it('stops at a breakpoint as a loaded TTL output goes high', () => {
    // A Schmitt inverter's clock, through a gate with an LED straight on it.
    const b = new Bench().chip('u', '74LS14', 20);
    const [osc, clock, input, out] = [1, 2, 3, 4].map((pin) => sameStrip(pinHole('74LS14', 20, pin)));
    const more = (hole: string, row: string): string => `${row}${hole.slice(1)}`;
    const side = osc[0] === 'j' ? 'ih' : 'bc';
    b.part('r', 'resistor', [more(osc, side[0]), more(clock, side[0])], { value: 330 });
    b.part('c', 'cap-electrolytic', [osc, railNear('B-', 45)], { value: 100e-6 });
    b.wire(clock, input).part('led', 'led-red', [out, railNear('B-', 50)]);
    b.doc.probes = [{ id: 'p', at: h(more(out, side[0])), break: 'rise' }];
    const { sim } = desk(b.doc);
    const hits: string[] = [];
    sim.onBreak((hit) => hits.push(hit.edge));
    sim.setRunning(true);
    wait(0.5);
    expect(hits).toEqual(['rise']);
    expect(sim.isPaused).toBe(true);
  });
});
