import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Grounding, GROUNDING, groundUniforms, shadeReach, shadowReach } from '../src/view/grounding';
import { LIGHT_DIRECTION } from '../src/view/materials';

describe('the shade on the desk', () => {
  it('takes in the whole shadow of the tallest thing on it, which was cut off in a straight line', () => {
    const lean = Math.max(Math.abs(LIGHT_DIRECTION.x), Math.abs(LIGHT_DIRECTION.z)) / LIGHT_DIRECTION.y;
    // A board, a supply, a scope, and taller than anything there is. A tenth more for how soft its end is.
    for (const tall of [10, 60, 90, 150, 300]) expect(shadowReach(shadeReach(tall))).toBeGreaterThan(1.1 * lean * tall);
  });
});

describe('the shade as the instruments lie down for 2D and stand up again', () => {
  const u = groundUniforms;
  const scene = new THREE.Scene();
  let now = 0;
  beforeEach(() => void vi.spyOn(performance, 'now').mockImplementation(() => now));
  afterEach(() => void vi.restoreAllMocks());

  /** The pictures with nothing to paint them: when they're painted and what's drawn with is all that's asked about. */
  function desk() {
    const renderer = {
      extensions: { has: () => true },
      shadowMap: {},
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      getClearColor: (c: THREE.Color) => c,
      getClearAlpha: () => 1,
      setClearColor: () => {},
      clear: () => {},
    };
    const g = new Grounding(renderer as unknown as THREE.WebGLRenderer, scene, GROUNDING.high);
    Object.assign(g, { draw: () => {}, drawHeights: () => {} });
    g.setBounds(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 50, 100)));
    const frame = (k: number | null = null): void => {
      now += 16;
      if (k !== null) g.tip(k);
      g.step(scene, { moving: k !== null, wait: k !== null && k < 1 });
    };
    const still = (): void => {
      for (let i = 0; i < 200; i++) frame();
    };
    const over = (lying: boolean): void => g.turnOver(lying, 0, () => g.invalidate());
    still();
    return { g, frame, still, over };
  }
  /** How much of the lamp's shadows is seen, between the two pictures. */
  const lamp = (): number =>
    u.uGroundFade.value * u.uGroundLamp.value + (1 - u.uGroundFade.value) * u.uGroundWasLamp.value;

  it('never brings the lamp’s shadows back at once, turned back while the new ones are coming', () => {
    const { frame, over } = desk();
    over(true);
    for (let k = 0.1; k < 1; k += 0.1) frame(k);
    frame(1);
    for (let i = 0; i < 200 && u.uGroundFade.value === 1; i++) frame();
    frame();
    const was = lamp();
    expect(was).toBeLessThan(0.5);
    over(false);
    let last = lamp();
    expect(Math.abs(last - was)).toBeLessThan(0.05);
    for (let k = 0.02; k < 1; k += 0.02) {
      frame(k);
      expect(Math.abs(lamp() - last)).toBeLessThan(0.1);
      last = lamp();
    }
    frame(1);
    expect(lamp()).toBe(1);
  });

  it('draws with no picture that’s gone, sent to Low graphics on the way', () => {
    const { g, frame, still, over } = desk();
    over(true);
    frame(1);
    still();
    over(false);
    for (const k of [0.1, 0.3]) frame(k);
    expect(u.uGroundFade.value).toBeLessThan(1);
    g.setQuality(GROUNDING.low);
    for (const k of [0.5, 0.7, 0.9, 1]) {
      frame(k);
      expect(u.uGroundFade.value).toBe(1);
    }
  });
});
