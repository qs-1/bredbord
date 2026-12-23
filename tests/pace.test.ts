import { describe, expect, it } from 'vitest';
import { Pace } from '../src/app/pace';

const VSYNC = 1000 / 60;
/** Time goes on from one run to the next, as it does on a page. */
let clock = 0;

/**
 * A page with a screen at 60 Hz: showing the desk takes `desk` ms, and a second of the circuit `work` ms, both the
 * way they come on a real one, up and down. Runs `seconds` more and says how it went.
 */
function run(
  pace: Pace,
  seconds: number,
  { desk, work, moving = false }: { desk: number; work: number; moving?: boolean },
) {
  const start = clock;
  let [now, last, frames, draws, done, asked, blinks] = [start, start, 0, 0, 0, 0, 0];
  let pending = false;
  let longest = 0;
  let drawnAt = start;
  const wobble = (k: number): number => 1 + 0.35 * Math.sin(k * 1.7) + 0.2 * Math.sin(k * 0.31);
  while (now < start + seconds * 1000) {
    const gap = now - last;
    last = now;
    const drew = pending || moving;
    let spent = drew ? desk * wobble(frames) : 0;
    if (drew) {
      draws++;
      longest = Math.max(longest, now - drawnAt);
      drawnAt = now;
    }
    const { budget, show } = pace.frame(now, gap, drew);
    const want = gap / 1000;
    const need = want * work * wobble(frames * 0.7);
    const ran = Math.min(need, budget);
    const was = pace.behind;
    pace.ran(want, need ? want * (ran / need) : want, ran);
    if (pace.behind !== was) blinks++;
    done += need ? want * (ran / need) : want;
    asked += want;
    spent += ran + 0.5;
    if (show) pace.took(desk * wobble(frames));
    pending = show;
    frames++;
    now += Math.max(1, Math.ceil(spent / VSYNC)) * VSYNC;
  }
  clock = now;
  return { draws: draws / seconds, speed: done / asked, blinks, longest };
}

describe('sharing frames between the circuit and the desk', () => {
  it('draws every frame while the circuit keeps up', () => {
    const { draws, speed } = run(new Pace(), 10, { desk: 4, work: 300 });
    expect(draws).toBeGreaterThan(57);
    expect(speed).toBeGreaterThan(0.98);
  });

  it('gives a circuit that can’t keep up most of the time, and still draws the desk', () => {
    const pace = new Pace();
    run(pace, 3, { desk: 14, work: 3000 });
    const { draws, speed, longest } = run(pace, 10, { desk: 14, work: 3000 });
    // Drawn on every frame it had 3 ms of each 33.
    expect(speed * 3).toBeGreaterThan(0.6);
    expect(draws).toBeGreaterThan(11);
    expect(longest).toBeLessThan(130);
    expect(pace.behind).toBe(true);
  });

  it('has a circuit that’s being heard keep up, though frames keep coming late for some other reason', () => {
    // Every other one is, as on a laptop with a slow graphics card, so the circuit's share is learnt to be little.
    const share = (playing: boolean): number => {
      const pace = new Pace();
      pace.playing = playing;
      let [now, ran, all] = [0, 0, 0];
      for (let k = 0; k < 600; k++) {
        const gap = k % 2 ? VSYNC : 2 * VSYNC;
        now += gap;
        const { budget } = pace.frame(now, gap, false);
        pace.ran(gap / 1000, gap / 2000, budget);
        if (k > 300) [ran, all] = [ran + budget, all + VSYNC];
      }
      return ran / all;
    };
    expect(share(false)).toBeLessThan(0.5);
    expect(share(true)).toBeGreaterThan(0.8);
  });

  it('draws every frame while the view moves, however far behind the circuit is', () => {
    const pace = new Pace();
    run(pace, 3, { desk: 8, work: 3000 });
    const { draws } = run(pace, 5, { desk: 8, work: 3000, moving: true });
    expect(draws).toBeGreaterThan(50);
  });

  it('says a circuit is behind without going back and forth', () => {
    // About as much as there's time for: over and under by turns.
    for (const work of [700, 850, 950, 1050, 1200]) {
      const pace = new Pace();
      expect(run(pace, 60, { desk: 5, work }).blinks).toBeLessThanOrEqual(2);
    }
  });

  it('goes back to every frame once the circuit has less to do', () => {
    const pace = new Pace();
    run(pace, 5, { desk: 12, work: 3000 });
    expect(pace.behind).toBe(true);
    run(pace, 15, { desk: 12, work: 100 });
    expect(pace.gap).toBe(0);
    expect(pace.behind).toBe(false);
  });
});
