import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { View } from '../src/view/view';

// The camera is driven through the view itself, a frame at a time, with nothing drawn.
vi.mock('three', async (load) => {
  const three = await load<typeof import('three')>();
  class WebGLRenderer {
    shadowMap = {};
    capabilities = { getMaxAnisotropy: () => 1, maxTextureSize: 4096 };
    info = { render: { calls: 0, triangles: 0 } };
    private ratio = 1;
    getPixelRatio = (): number => this.ratio;
    setPixelRatio = (to: number): void => void (this.ratio = to);
    setSize(): void {}
    render(): void {}
  }
  class PMREMGenerator {
    fromScene = (): object => ({ texture: null });
    dispose(): void {}
  }
  return { ...three, WebGLRenderer, PMREMGenerator };
});

const [WIDE, HIGH] = [1024, 676];
const [ABOVE, FRONT, RIGHT, BEHIND, LEFT] = (
  [
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 0],
    [0, 0, -1],
    [-1, 0, 0],
  ] as const
).map((at) => new THREE.Vector3(...at));

let less = false;
let now = 0;
let next: ((now: number) => void) | null = null;
vi.stubGlobal('window', { devicePixelRatio: 1 });
vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
vi.stubGlobal('matchMedia', () => ({ matches: less }));
vi.stubGlobal('ResizeObserver', class { observe(): void {} }); // prettier-ignore
vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => void (next = fn));
afterAll(() => vi.unstubAllGlobals());

const canvas = (): HTMLCanvasElement =>
  Object.assign(new EventTarget(), {
    clientWidth: WIDE,
    clientHeight: HIGH,
    parentElement: { clientWidth: WIDE, clientHeight: HIGH },
    ownerDocument: document,
    getRootNode: () => document,
    style: {},
  }) as unknown as HTMLCanvasElement;

let view: View;
beforeEach(() => {
  less = false;
  view = new View(canvas(), { transparent: true });
});

/** Where the camera is from what it looks at, and which way on the desk is up the screen, degrees round from the back. */
const seen = (): { tilt: number; back: number; distance: number; at: THREE.Vector3 } => {
  const { camera, controls } = view;
  camera.updateMatrixWorld();
  const from = camera.position.clone().sub(controls.target);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  return {
    tilt: THREE.MathUtils.radToDeg(from.angleTo(new THREE.Vector3(0, 1, 0))),
    back: THREE.MathUtils.radToDeg(Math.atan2(-up.x, -up.z)),
    distance: from.length(),
    at: controls.target.clone(),
  };
};
/** Goes on for so long, and calls `each` after every frame. */
const run = (ms: number, each: () => void = () => {}): void => {
  for (const end = now + ms; now < end; each()) next!((now += 16));
};
/** The shortest way between two angles, degrees. */
const apart = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

describe('the view ball looking from above', () => {
  it('stays in 3D, over the same spot and as far off, with the back of the desk up', () => {
    const was = seen();
    const told = vi.fn();
    view.onMode(told);
    view.lookFromSide(ABOVE);
    run(700);
    expect(view.is2D).toBe(false);
    expect(told).not.toHaveBeenCalled();
    const is = seen();
    expect(is.tilt).toBeLessThan(0.2);
    expect(apart(is.back, 0)).toBeLessThan(0.01);
    expect(is.distance).toBeCloseTo(was.distance, 6);
    expect(is.at.distanceTo(was.at)).toBeLessThan(1e-6);
  });

  it('gets there from every side with no jump or spin, and on to every side', () => {
    for (const side of [FRONT, RIGHT, BEHIND, LEFT]) {
      view.lookFromSide(side);
      run(700);
      for (const to of [ABOVE, side]) {
        let was = seen();
        let round = 0;
        const start = was.back;
        view.lookFromSide(to);
        run(700, () => {
          const is = seen();
          // 180° at most over 32 frames: twice the average pace is as fast as a gentle start and stop makes it.
          expect(apart(is.back, was.back)).toBeLessThan(10);
          expect(Math.abs(is.tilt - was.tilt)).toBeLessThan(6);
          round += apart(is.back, was.back);
          was = is;
        });
        expect(round).toBeCloseTo(apart(start, was.back), 3);
      }
    }
  });

  it('a second press on the way neither turns it past there nor stops it short', () => {
    for (const wait of [60, 200, 400, 480]) {
      view.lookFromSide(BEHIND);
      run(700);
      view.lookFromSide(ABOVE);
      run(wait);
      let was = apart(seen().back, 0);
      view.lookFromSide(ABOVE);
      run(700, () => {
        const is = apart(seen().back, 0);
        expect(is).toBeLessThan(was + 1e-6);
        was = is;
      });
      expect(was).toBeLessThan(0.01);
    }
  });

  it('turns on from there when dragged, with no jump, and never over the top', () => {
    view.lookFromSide(ABOVE);
    run(700);
    view.turn(-0.02, 0);
    expect(apart(seen().back, 0)).toBeCloseTo(THREE.MathUtils.radToDeg(0.02), 3);
    for (let i = 0; i < 20; i++) view.turn(0, -0.02);
    expect(apart(seen().back, 0)).toBeCloseTo(THREE.MathUtils.radToDeg(0.02), 3);
    for (let i = 0; i < 20; i++) view.turn(0, 0.02);
    expect(seen().tilt).toBeCloseTo(THREE.MathUtils.radToDeg(0.4), 1);
  });

  it('a drag of the desk still gliding to rest does not take it past there', () => {
    // What the controls hold on to after a quick drag with the right button.
    const { _sphericalDelta: left } = view.controls as unknown as { _sphericalDelta: THREE.Spherical };
    left.set(0, 0.4, 0.4);
    view.lookFromSide(ABOVE);
    // A slow computer, drawing five frames of it.
    for (let i = 0; i < 6; i++) next!((now += 110));
    run(200);
    expect(seen().tilt).toBeLessThan(0.2);
    expect(apart(seen().back, 0)).toBeLessThan(0.01);
  });

  it('goes nowhere in 2D', () => {
    view.set2D(true);
    run(700);
    const was = view.camera.position.clone();
    view.lookFromSide(ABOVE);
    run(700);
    expect(view.is2D).toBe(true);
    expect(view.camera.position.distanceTo(was)).toBeLessThan(1e-9);
  });

  it('to 2D and back from there, 3D is seen at an angle again', () => {
    view.lookFromSide(ABOVE);
    run(700);
    view.toggle2D();
    run(700);
    expect(view.is2D).toBe(true);
    view.toggle2D();
    run(700);
    expect(view.is2D).toBe(false);
    expect(seen().tilt).toBeGreaterThan(25);
    expect(apart(seen().back, 0)).toBeLessThan(0.01);
  });

  it('is there at once for whoever asked for less motion', () => {
    less = true;
    view.lookFromSide(ABOVE);
    expect(seen().tilt).toBeLessThan(0.2);
    expect(view.is2D).toBe(false);
  });
});

// The page isn't there to be measured, so this only sees that the rules are, and that they win.
it('the ball goes back to its corner, under the chip, when the card is folded', () => {
  const css = readFileSync('src/styles.css', 'utf8');
  const rule = (card: string): number => css.indexOf(`.desk:has(.card${card}.open) .gizmo {`);
  const folded = rule('.mini');
  expect(Math.min(rule(''), rule('.wide'), rule('.xwide'))).toBeGreaterThan(-1);
  expect(folded).toBeGreaterThan(Math.max(rule(''), rule('.wide'), rule('.xwide')));
  const said = css.slice(folded, css.indexOf('}', folded));
  expect(said).toContain('right: calc(var(--pw) + 12px)');
  expect(said).toMatch(/top: \d+px/);
});

describe('what’s been fitted to the screen', () => {
  const box = new THREE.Box3(new THREE.Vector3(-80, 0, -30), new THREE.Vector3(80, 20, 30));

  it('is fitted again beside a panel that opens', () => {
    view.fit(box, false);
    const whole = seen().distance;
    view.coveredRight = () => 400;
    less = true;
    view.refit();
    expect(seen().distance).toBeGreaterThan(whole * 1.2);
    view.coveredRight = () => 0;
    view.refit();
    expect(seen().distance).toBeCloseTo(whole, 3);
  });

  it('stays where somebody has gone since', () => {
    view.fit(box, false);
    view.centreOn(new THREE.Vector3(40, 0, 0));
    run(700);
    const { at, distance } = seen();
    view.coveredRight = () => 400;
    view.refit();
    run(700);
    expect(seen().at.distanceTo(at)).toBeLessThan(1e-6);
    expect(seen().distance).toBeCloseTo(distance, 6);
  });
});
