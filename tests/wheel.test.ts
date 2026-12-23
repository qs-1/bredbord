import { beforeEach, describe, expect, it } from 'vitest';
import { WheelReader, type WheelInput } from '../src/app/tools/wheel';

let now = 0;
beforeEach(() => void (now = 1000));
/** A wheel event so many ms after the last. */
const wheel = (e: Partial<WheelInput>, after = 16): WheelInput => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  timeStamp: (now += after),
  ...e,
});

// As browsers really send them.
const chromeMouse = (notches: number) => wheel({ deltaY: 100 * notches, wheelDeltaY: -120 * notches }, 90);
const firefoxMouse = (notches: number) => wheel({ deltaY: 3 * notches, deltaMode: 1, wheelDeltaY: -120 * notches }, 90);
const macMouse = (steps: number) => wheel({ deltaY: 4.000244140625 * steps, wheelDeltaY: -12 * steps });
const macSlide = (dx: number, dy: number) => wheel({ deltaX: dx, deltaY: dy, wheelDeltaY: -3 * dy });
const windowsSlide = (dx: number, dy: number) => wheel({ deltaX: dx, deltaY: dy, wheelDeltaY: -dy });
const pinch = (dy: number) => wheel({ deltaY: dy, wheelDeltaY: -3 * dy, ctrlKey: true });

describe('the wheel in 2D', () => {
  it('zooms with a mouse, in for a turn away from you and out for one towards you', () => {
    for (const turn of [chromeMouse, firefoxMouse, macMouse]) {
      const reader = new WheelReader();
      const away = reader.read(turn(-1));
      const back = reader.read(turn(1));
      expect(reader.device).toBe('mouse');
      expect(away).toMatchObject({ does: 'zoom', glides: true });
      expect(away.does === 'zoom' && away.factor).toBeGreaterThan(1);
      expect(back.does === 'zoom' && back.factor).toBeLessThan(1);
    }
  });

  it('goes as far for a notch in every browser, and the page zoomed in or out makes no difference', () => {
    const factor = (e: WheelInput) => {
      const m = new WheelReader().read(e);
      return m.does === 'zoom' ? m.factor : 0;
    };
    const one = factor(chromeMouse(-1));
    expect(one).toBeCloseTo(1.2, 5);
    expect(factor(firefoxMouse(-1))).toBeCloseTo(one, 5);
    expect(factor(wheel({ deltaY: -90.909, wheelDeltaY: 120 }))).toBeCloseTo(one, 5);
  });

  it('moves the desk with two fingers on a trackpad, exactly as far as they went', () => {
    for (const slide of [macSlide, windowsSlide]) {
      const reader = new WheelReader();
      for (const [dx, dy] of [
        [0, 1],
        [-3, 14],
        [0, 40],
        [7, 0],
        [0, 120],
      ])
        expect(reader.read(slide(dx, dy))).toEqual({ does: 'move', dx: -dx, dy: -dy });
      expect(reader.device).toBe('trackpad');
    }
  });

  it('zooms by a pinch exactly as far as the fingers opened', () => {
    const reader = new WheelReader();
    let zoomed = 1;
    // Opened to twice as far apart, in 20 steps.
    for (let i = 0; i < 20; i++) {
      const m = reader.read(pinch((-100 * Math.log(2)) / 20));
      if (m.does === 'zoom') zoomed *= m.factor;
    }
    expect(zoomed).toBeCloseTo(2, 5);
    expect(reader.device).toBe('trackpad');
  });

  it('zooms by notches with a mouse while Ctrl is down, not to twice as near at every one', () => {
    const m = new WheelReader().read({ ...chromeMouse(-1), ctrlKey: true });
    expect(m).toMatchObject({ does: 'zoom', glides: true });
    expect(m.does === 'zoom' && m.factor).toBeCloseTo(1.2, 5);
  });

  it('changes over from a trackpad to a mouse, once the fingers are off it', () => {
    const reader = new WheelReader();
    reader.read(windowsSlide(2, 9));
    expect(reader.read(chromeMouse(1)).does).toBe('move');
    now += 400;
    expect(reader.read(chromeMouse(1)).does).toBe('zoom');
  });

  it('says so when a slide began with what looked like a notch, so its zoom can be taken back', () => {
    const reader = new WheelReader();
    expect(reader.read(wheel({ deltaY: 120, wheelDeltaY: -120 })).does).toBe('zoom');
    expect(reader.read(windowsSlide(0, 87))).toEqual({ does: 'move', dx: -0, dy: -87, misread: true });
    expect(reader.read(windowsSlide(0, 61))).toEqual({ does: 'move', dx: -0, dy: -61 });
    // The rest of the slide, and a new one after a pause, are no misreading.
    now += 400;
    expect(reader.read(windowsSlide(0, 5))).toEqual({ does: 'move', dx: -0, dy: -5 });
  });

  it('goes sideways with Shift and a mouse, whichever way round the browser says it', () => {
    const reader = new WheelReader();
    expect(reader.read(wheel({ deltaX: 100, shiftKey: true }))).toMatchObject({ does: 'move', dx: -100, dy: 0 });
    expect(reader.read(wheel({ deltaY: 100, wheelDeltaY: -120, shiftKey: true }))).toMatchObject({
      does: 'move',
      dx: -100,
      dy: 0,
    });
  });

  it('goes sideways with a wheel that tilts, and zooms again at the next notch', () => {
    const reader = new WheelReader();
    const tilt = () => wheel({ deltaX: 100, wheelDeltaX: -120 }, 60);
    for (let i = 0; i < 3; i++) {
      expect(reader.read(tilt())).toEqual({ does: 'move', dx: -100, dy: 0 });
      expect(reader.read(chromeMouse(-1)).does).toBe('zoom');
    }
    reader.setting = 'zooms';
    expect(reader.read(wheel({ deltaX: 7 }, 60))).toEqual({ does: 'move', dx: -7, dy: 0 });
  });

  it('never zooms by the glide left over from a slide, though Ctrl goes down meanwhile', () => {
    const reader = new WheelReader();
    reader.read(macSlide(0, 30));
    expect(reader.read({ ...macSlide(0, 20), momentum: true, ctrlKey: true }).does).toBe('move');
    expect(reader.read(pinch(-3)).does).toBe('zoom');
    expect(reader.read({ ...pinch(-2), momentum: true }).does).toBe('zoom');
  });

  it('does as it was set to, whatever it is turned with, and still zooms by a pinch', () => {
    const reader = new WheelReader();
    reader.setting = 'zooms';
    expect(reader.read(macSlide(0, 12)).does).toBe('zoom');
    reader.setting = 'moves';
    now += 400;
    expect(reader.read(chromeMouse(1))).toEqual({ does: 'move', dx: -0, dy: -100 });
    expect(reader.read(pinch(-4)).does).toBe('zoom');
  });
});
