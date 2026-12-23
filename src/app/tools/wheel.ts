// What turning the wheel does in 2D. Two fingers sliding on a trackpad come to the page as a wheel too, and nothing in
// the event says which it was, though they mean different things: a slide moves the desk, a wheel's notch zooms where it
// points. So it's told from the numbers, which differ enough, and can be set by hand where that gets it wrong.

export type WheelSetting = 'auto' | 'zooms' | 'moves';
export type WheelDevice = 'mouse' | 'trackpad';

/** What's read of a wheel event. `wheelDeltaY` is older than `deltaY` and not in the types, but browsers all have it. */
export type WheelInput = Pick<
  WheelEvent,
  'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'timeStamp'
> & {
  readonly wheelDeltaX?: number;
  readonly wheelDeltaY?: number;
  /** The fingers are off the trackpad and it's gliding on. Only some browsers say. */
  readonly momentum?: boolean;
};

export type WheelMove =
  /** `misread`: this move of the hand began with what looked like a notch, and wasn't: the zoom it made is wrong. */
  | { does: 'move'; dx: number; dy: number; misread?: true }
  /** Zooms in for a factor over 1. `glides`: it came as one big step, so it's eased over a few frames. */
  | { does: 'zoom'; factor: number; glides: boolean };

/** Wheel events nearer together than this, ms, are one move of the hand. */
const ONE_MOVE_MS = 180;
/** How far a notch of a mouse's wheel zooms, and the most notches one event counts for. */
const NOTCH = 1.2;
const MOST_NOTCHES = 4;
/** The most a pinch zooms in one event, in hundredths of its log: no two events of real fingers are further apart. */
const MOST_PINCH = 25;
/** A notch in the older numbers, on every system. */
const NOTCH_DELTA = 120;
/** How far a line and a page are, px, where a browser counts in those. */
const LINE = 100 / 3;
const PAGE = 400;
/** On a Mac a plain mouse's wheel moves in steps of just over 4 px: 4 and 1/4096. A trackpad's are whole. */
const MAC_STEP = 4 + 1 / 4096;

/** How far a wheel event goes, px. The unit is read before the deltas: Firefox, asked for those first, says pixels for a mouse too. */
export function wheelPixels(e: Pick<WheelInput, 'deltaX' | 'deltaY' | 'deltaMode'>): [number, number] {
  const unit = [1, LINE, PAGE][e.deltaMode] ?? 1;
  return [e.deltaX * unit, e.deltaY * unit];
}

export class WheelReader {
  setting: WheelSetting = 'auto';
  /** What it was last turned with, as far as can be told. */
  device: WheelDevice = 'mouse';
  private last = -Infinity;
  private pinching = false;

  /** Whether an event carries on the move the one before it was part of. */
  carriesOn(e: Pick<WheelInput, 'timeStamp'>): boolean {
    return e.timeStamp - this.last < ONE_MOVE_MS;
  }

  read(e: WheelInput): WheelMove {
    const going = this.carriesOn(e);
    this.last = e.timeStamp;
    const [dx, dy] = wheelPixels(e);
    // Ctrl pressed while the desk still glides on from a slide doesn't make a pinch of the rest of it.
    const pinched = (e.ctrlKey || e.metaKey) && (!e.momentum || this.pinching);
    this.pinching = pinched;
    const notched = isNotched(e, this.device);
    // One hand's move is all from one device: a slide has odd events that look like a notch, and a wheel has none
    // that look like a slide. A pinch says it's a trackpad whichever way the desk is moved with it.
    const was = this.device;
    if (!(going && was === 'trackpad')) this.device = notched ? 'mouse' : 'trackpad';
    const misread = going && was !== this.device && this.setting === 'auto' && !pinched;
    if (pinched) return this.zoomed(e, dy, notched);
    const zooms = this.setting === 'zooms' || (this.setting === 'auto' && this.device === 'mouse');
    // Shift turns a mouse's wheel sideways; some browsers have swapped the two already. A wheel that tilts, or a second
    // one for the thumb, goes sideways by itself, and never zooms.
    if (this.device === 'mouse' && (e.shiftKey || !dy)) return { does: 'move', dx: -(dx || dy), dy: 0 };
    if (zooms && !dy) return { does: 'move', dx: -dx, dy: 0 };
    if (zooms) return this.zoomed(e, dy, notched);
    return { does: 'move', dx: -dx, dy: -dy, ...(misread ? { misread } : {}) };
  }

  private zoomed(e: WheelInput, dy: number, notched: boolean): WheelMove {
    // A pinch comes as the log of how far the fingers opened, in hundredths: this follows them exactly.
    if (!notched)
      return { does: 'zoom', factor: Math.exp(-Math.max(-MOST_PINCH, Math.min(MOST_PINCH, dy)) / 100), glides: false };
    const notches = e.wheelDeltaY ? -e.wheelDeltaY / NOTCH_DELTA : dy / 100;
    const most = Math.max(-MOST_NOTCHES, Math.min(MOST_NOTCHES, notches));
    return { does: 'zoom', factor: NOTCH ** -most, glides: true };
  }
}

/** Whether an event looks like a mouse's wheel going round by notches. */
function isNotched(e: WheelInput, before: WheelDevice): boolean {
  // Only a mouse's wheel is counted in lines or pages.
  if (e.deltaMode !== 0) return true;
  // Tilted by a notch.
  if (e.deltaX !== 0 && !e.shiftKey) return !e.deltaY && !!e.wheelDeltaX && e.wheelDeltaX % NOTCH_DELTA === 0;
  const step = Math.abs(e.deltaY || e.deltaX);
  if (!step) return before === 'mouse';
  const macSteps = step / MAC_STEP;
  if (Math.abs(macSteps - Math.round(macSteps)) < 1e-6 && step % 1 !== 0) return true;
  const older = Math.abs(e.wheelDeltaY ?? 0);
  if (!older) return step >= 50 && step % 1 === 0;
  if (older % NOTCH_DELTA !== 0) return false;
  // On a Mac a trackpad's slide comes to whole notches too, now and then: 40 px is one. Then it's as before.
  return older !== step * 3 || before === 'mouse';
}
