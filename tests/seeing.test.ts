import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Seeing } from '../src/app/seeing';
import { SceneSync } from '../src/app/scene-sync';
import { Simulation } from '../src/app/simulation';
import { Store } from '../src/app/store';
import type { CircuitDoc } from '../src/engine/circuit';
import { logicPins, markSpeed, onScale, scaleMarks, voltScale } from '../src/engine/electricity';
import { PARTS, pinCount } from '../src/engine/parts';
import { markText, wireReads } from '../src/ui/volt-key';
import { pinLightSpots } from '../src/view/components';
import { PinLights } from '../src/view/pin-lights';
import type { View } from '../src/view/view';
import { NOTHING_COLOR, VOLT_COLORS, voltColor, type WireLook } from '../src/view/wire-look';
import type { WireLayer } from '../src/view/wires';
import { Bench, h, pinHole, sameStrip } from './helpers/bench';
import { usePage } from './helpers/page';

describe('the scale of the wires’ colours', () => {
  it('fits what the circuit runs on', () => {
    expect(voltScale(0, 5)).toEqual({ low: 0, high: 5 });
    expect(voltScale(0, 5.1)).toEqual({ low: 0, high: 5 });
    expect(voltScale(0, 3.3)).toEqual({ low: 0, high: 3.3 });
    expect(voltScale(-0.1, 11.4)).toEqual({ low: 0, high: 12 });
    expect(voltScale(-9, 9)).toEqual({ low: -9, high: 9 });
    expect(voltScale(-5, 0)).toEqual({ low: -5, high: 0 });
    expect(voltScale(0, 0)).toEqual({ low: 0, high: 0.5 });
    expect(voltScale(0, 730).high).toBe(730);
  });

  it('is marked at its ends and at 0 V, or its middle', () => {
    expect(scaleMarks({ low: 0, high: 3.3 }).map(markText)).toEqual(['0 V', '1.65 V', '3.3 V']);
    expect(scaleMarks({ low: -9, high: 12 }).map(markText)).toEqual(['−9 V', '0 V', '12 V']);
  });

  it('has colours that get lighter all the way up, for whoever can’t tell them apart', () => {
    const light = (t: number): number => {
      const { r, g, b } = voltColor(t, new THREE.Color());
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (let k = 0; k < 40; k++) expect(light((k + 1) / 40)).toBeGreaterThan(light(k / 40));
    expect(voltColor(0, new THREE.Color()).getHexString()).toBe(VOLT_COLORS[0].slice(1));
    expect(voltColor(1, new THREE.Color()).getHexString()).toBe(VOLT_COLORS.at(-1)!.slice(1));
    expect(onScale(-3, { low: 0, high: 5 })).toBe(0);
    expect(onScale(9, { low: 0, high: 5 })).toBe(1);
  });
});

describe('the marks on a wire', () => {
  it('go the way of the current, faster for more, slow enough to follow an amp and seen to move for a milliamp', () => {
    expect(markSpeed(0)).toBe(0);
    expect(markSpeed(1e-7)).toBe(0);
    expect(markSpeed(-0.01)).toBe(-markSpeed(0.01));
    const speeds = [1e-5, 1e-4, 1e-3, 1e-2, 0.1, 1].map(markSpeed);
    for (let k = 1; k < speeds.length; k++) expect(speeds[k]).toBeGreaterThan(speeds[k - 1] * 1.5);
    expect(speeds[2]).toBeGreaterThan(5);
    expect(speeds[5]).toBeLessThan(50);
  });
});

describe('what’s said of a wire', () => {
  it('has its volts and amps, whichever way they go', () => {
    expect(wireReads({ volts: 5, amps: 0.0123 })).toBe('5.00 V, 12.3 mA');
    expect(wireReads({ volts: 3.3, amps: -0.5 })).toBe('3.30 V, 500 mA');
    expect(wireReads({ volts: 0, amps: 0 })).toBe('0 V, no current');
    expect(wireReads({ volts: NaN, amps: 0 })).toBe('Floating');
    expect(wireReads({ volts: 5, amps: NaN })).toBe('5.00 V, amps can’t be told');
    expect(wireReads({ volts: 2.5, amps: 0.01, average: true })).toBe('2.50 V, 10.0 mA on average');
    expect(wireReads({ volts: 0, amps: 0, average: true, unseen: { hz: 4e5, duty: 0.4 } })).toBe(
      'Switching, 400 kHz, 40 % high',
    );
    expect(wireReads({ volts: 2.5, amps: NaN, average: true })).toBe('2.50 V on average, amps can’t be told');
  });
});

describe('the pins that get a light', () => {
  const part = (def: string) => ({ id: 'p', def, pins: [] });
  it('are a chip’s inputs and outputs, not its supply', () => {
    expect(logicPins(part('74LS00'))).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13]);
    expect(logicPins(part('resistor'))).toEqual([]);
    expect(logicPins(part('LM358'))).toEqual([]);
  });

  it('are a board’s I/O pins', () => {
    const nano = logicPins(part('nano')).length;
    expect(nano).toBeGreaterThan(18);
    expect(nano).toBeLessThan(26);
  });

  it('all have a place for it, whatever they’re pins of', () => {
    for (const def of Object.values(PARTS)) {
      const many = logicPins(part(def.id)).length && pinCount(def);
      if (!many) continue;
      // Two rows of pins, as chips and boards have them.
      const half = Math.ceil(many / 2);
      const pins = Array.from({ length: many }, (_, i) =>
        i < half ? new THREE.Vector3(i * 2.54, 0, 7.62) : new THREE.Vector3((many - 1 - i) * 2.54, 0, 0),
      );
      const spots = pinLightSpots(def, pins);
      expect(spots.length, def.id).toBe(many);
      expect(
        spots.every((s) => [s.x, s.y, s.z].every(Number.isFinite)),
        def.id,
      ).toBe(true);
    }
  });
});

/** The desk running, with the real scene and nothing drawn. */
function desk(doc: CircuitDoc) {
  const store = new Store(doc);
  const drawn = vi.fn();
  const view = new Proxy(
    { world: new THREE.Group(), overlay: new THREE.Group(), stats: { lastRender: 0, took: 0 }, invalidate: drawn },
    { get: (t, k) => (k in t ? t[k as keyof typeof t] : () => {}) },
  ) as unknown as View;
  const sync = new SceneSync(view, store);
  const sim = new Simulation(store, sync, view);
  const seeing = new Seeing(store, sync, view, sim);
  const { look, pins } = seeing as unknown as { look: WireLook; pins: PinLights };
  const { merged } = sync.wires as unknown as { merged: Map<string, THREE.Mesh> };
  const inner = (sim as unknown as { sim: { between: unknown } }).sim;
  const hex = (id: string): string => {
    const { r, g, b } = look.toneOf(id);
    return `#${new THREE.Color(r, g, b).getHexString()}`;
  };
  return { store, sync, sim, seeing, look, pins, merged, inner, hex, drawn, wires: sync.wires as WireLayer };
}

const lamp = (): Bench =>
  new Bench()
    .wire('T+10', 'a10')
    .part('r', 'resistor', ['b10', 'b14'], { value: 220 })
    .part('led', 'led-red', ['c14', 'c15'])
    .wire('a15', 'T-15')
    .wire('a30', 'a35');

/** Lets what was asked for in the background come through, then this much real time go by. */
const wait = async (seconds: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(seconds * 1000));

describe('seeing the electricity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usePage();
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

  it('colours every wire by its voltage, grey where nothing gives it one, in one mesh', async () => {
    const d = desk(lamp().doc);
    d.sim.setRunning(true);
    d.seeing.set(true);
    await wait(0.1);
    expect(d.seeing.isShown).toBe(true);
    expect(d.seeing.scale).toEqual({ low: 0, high: 5 });
    expect(['w0', 'w1', 'w2'].map(d.hex)).toEqual([VOLT_COLORS.at(-1), VOLT_COLORS[0], NOTHING_COLOR]);
    expect([...d.merged.keys()].sort()).toEqual(['bare', 'look']);
    expect(d.look.toneOf('w0').speed).toBeGreaterThan(5);
    expect(d.look.toneOf('w1').speed).toBeCloseTo(d.look.toneOf('w0').speed, 6);
    expect(d.look.toneOf('w2').speed).toBe(0);
    const reading = d.seeing.reading('w0')!;
    expect(reading.volts).toBeCloseTo(5, 6);
    expect(reading.amps).toBeGreaterThan(0.005);
  });

  it('moves the marks while the circuit runs, though nothing in it changes, and not while it’s paused', async () => {
    const d = desk(lamp().doc);
    d.sim.setRunning(true);
    d.seeing.set(true);
    await wait(0.1);
    const { gone, speed } = d.look.toneOf('w0');
    d.drawn.mockClear();
    await wait(0.32);
    expect(d.drawn).toHaveBeenCalled();
    // As far as that takes them, counted from one mark to the next, 6 mm.
    expect((d.look.toneOf('w0').gone - gone + 60) % 6).toBeCloseTo((0.32 * speed) % 6, 0);
    d.sim.setPaused(true);
    const held = d.look.toneOf('w0').gone;
    d.drawn.mockClear();
    await wait(0.3);
    expect(d.look.toneOf('w0').gone).toBe(held);
    expect(d.drawn).not.toHaveBeenCalled();
  });

  it('goes faster or slower as it’s told', async () => {
    const d = desk(lamp().doc);
    d.sim.setRunning(true);
    d.seeing.set(true);
    await wait(0.1);
    const went = async (): Promise<number> => {
      const from = d.look.toneOf('w0').gone;
      await wait(0.16);
      return (d.look.toneOf('w0').gone - from + 6) % 6;
    };
    d.seeing.setPace('slow');
    const slow = await went();
    d.seeing.setPace('normal');
    expect(slow).toBeGreaterThan(0);
    expect(await went()).toBeGreaterThan(slow * 2);
  });

  it('costs nothing while it’s off, and leaves the wires as they were', async () => {
    const d = desk(lamp().doc);
    d.sim.setRunning(true);
    await wait(0.1);
    expect(d.inner.between).toBeNull();
    const before = [...d.merged.keys()].sort();
    d.drawn.mockClear();
    await wait(0.5);
    expect(d.drawn).not.toHaveBeenCalled();
    d.seeing.set(true);
    await wait(0.1);
    expect(d.inner.between).not.toBeNull();
    d.seeing.set(false);
    expect(d.inner.between).toBeNull();
    expect([...d.merged.keys()].sort()).toEqual(before);
    for (const mesh of d.merged.values()) expect(mesh.geometry.hasAttribute('aWire')).toBe(false);
    expect(d.seeing.reading('w0')).toBeNull();
  });

  it('shows the wires as they are with the power off, and comes back with it', async () => {
    const d = desk(lamp().doc);
    d.seeing.set(true);
    await wait(0.1);
    expect(d.seeing.isShown).toBe(false);
    expect(d.merged.has('look')).toBe(false);
    d.sim.setRunning(true);
    await wait(0.1);
    expect(d.merged.has('look')).toBe(true);
    d.sim.setRunning(false);
    expect(d.merged.has('look')).toBe(false);
    expect(d.merged.has('red')).toBe(true);
  });

  it('goes on through edits: wires put in, recoloured and taken out, and undone', async () => {
    const d = desk(lamp().doc);
    d.sim.setRunning(true);
    d.seeing.set(true);
    await wait(0.1);
    d.store.update((doc) => doc.wires.push({ id: 'new', a: h('T+20'), b: h('a30'), color: 'blue' }));
    await wait(0.2);
    expect(d.hex('new')).toBe(VOLT_COLORS.at(-1));
    expect(d.hex('w2')).toBe(VOLT_COLORS.at(-1));
    d.store.update((doc) => (doc.wires[0].color = 'green'));
    d.store.update((doc) => (doc.wires = doc.wires.filter((w) => w.id !== 'w0')));
    await wait(0.2);
    expect(d.look.toneOf('w1').speed).toBe(0);
    expect([...d.merged.keys()].sort()).toEqual(['bare', 'look']);
    d.store.undo();
    d.store.undo();
    d.store.undo();
    await wait(0.2);
    expect(d.hex('w2')).toBe(NOTHING_COLOR);
    expect(d.look.toneOf('w1').speed).toBeGreaterThan(0);
    // Every wire still has its number in the mesh.
    const mark = d.merged.get('look')!.geometry.getAttribute('aWire');
    const numbers = new Set(Array.from({ length: mark.count }, (_, i) => mark.getX(i)));
    expect([...numbers].sort()).toEqual([0, 1, 2]);
  });

  it('keeps a picture of the circuit free of it', async () => {
    const d = desk(lamp().doc);
    d.sim.setRunning(true);
    d.seeing.set(true);
    await wait(0.1);
    expect(d.seeing.aside(() => [...d.merged.keys()].sort())).toEqual(['bare', 'red']);
    expect(d.merged.has('look')).toBe(true);
  });

  it('lights a chip’s pins, high, low and in between, where the chip is', async () => {
    const b = new Bench().chip('u', '74LS04', 20);
    const [input, output, spare] = [1, 2, 3].map((n) => sameStrip(pinHole('74LS04', 20, n)));
    b.wire(input, 'T-40').wire(output, 'a50').wire(spare, 'a55');
    const d = desk(b.doc);
    d.sim.setRunning(true);
    d.seeing.set(true);
    await wait(0.1);
    // Pins 1 to 6 and 8 to 13, in that order.
    expect(d.pins.levels).toHaveLength(12);
    expect(d.pins.levels.slice(0, 2)).toEqual(['low', 'high']);
    const { lights } = d.pins as unknown as { lights: THREE.InstancedMesh };
    const at = new THREE.Matrix4();
    lights.getMatrixAt(0, at);
    const light = new THREE.Vector3().setFromMatrixPosition(at);
    const pin = d.sync.holeWorld(d.store.doc.parts.find((p) => p.id === 'u')!.pins[0])!;
    expect(light.x).toBeCloseTo(pin.x, 3);
    expect(Math.abs(light.z - pin.z)).toBeLessThan(2);
    expect(light.y).toBeGreaterThan(pin.y + 3);
    // Picked up, it takes them with it.
    d.sync.setHidden('u');
    expect(d.pins.levels).toHaveLength(0);
    d.sync.setHidden(null);
    expect(d.pins.levels).toHaveLength(12);
  });

  it('half lights a pin that changes faster than can be seen, its wire halfway up the scale', async () => {
    const b = new Bench()
      .part('osc', 'oscillator', ['e20', 'e26', 'f26', 'f20'], { value: 1e5 })
      .toRail('j20', 'B+', 20)
      .toRail('a26', 'T-', 26)
      .chip('u', '74LS04', 40)
      .wire('j26', sameStrip(pinHole('74LS04', 40, 1)));
    const d = desk(b.doc);
    d.sim.setRunning(true);
    d.seeing.set(true);
    await wait(1);
    expect(d.pins.levels[0]).toBe('half');
    const { volts, average } = d.seeing.reading('w4')!;
    expect(average).toBe(true);
    expect(volts).toBeGreaterThan(1.5);
    expect(volts).toBeLessThan(3.5);
  });
});

describe('the switch for it', () => {
  const page = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  it('is in Settings, and its key is in the list of shortcuts', () => {
    const settings = page.slice(page.indexOf('aria-label="Settings"'), page.indexOf('id="sub-keys"'));
    expect(settings).toMatch(/role="checkbox"[^>]* id="electricity">\s*<i><\/i>Show voltage and current/);
    expect(page.match(/id="electricity"/g)).toHaveLength(1);
    expect(page).toMatch(/<span class="keycap">E<\/span><\/dt>\s*<dd>Show voltage and current/);
  });
});
