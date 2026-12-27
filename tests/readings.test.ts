import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Readings, READING_MS } from '../src/ui/card';

describe('A number on a card', () => {
  let volts = 0;
  let shown = -1;
  let times = 0;
  let readings: Readings;
  beforeEach(() => {
    vi.useFakeTimers();
    [volts, shown, times] = [0, -1, 0];
    readings = new Readings(() => {
      shown = volts;
      times++;
    });
  });
  afterEach(() => vi.useRealTimers());
  const goes = (v: number): void => {
    volts = v;
    readings.changed(false);
  };

  it('ends up as what the circuit settled at, though that came right after another change', () => {
    goes(0);
    vi.advanceTimersByTime(20);
    goes(5);
    expect(shown).toBe(0);
    vi.advanceTimersByTime(READING_MS);
    expect(shown).toBe(5);
  });

  it('is left alone once it has', () => {
    goes(5);
    vi.advanceTimersByTime(READING_MS * 20);
    expect(times).toBe(2);
  });

  it('can be read while the circuit never settles', () => {
    for (let ms = 0; ms < 4000; ms += 16) {
      goes(ms);
      vi.advanceTimersByTime(16);
    }
    expect(times).toBeGreaterThan(7);
    expect(times).toBeLessThanOrEqual(4000 / READING_MS);
  });

  it('changes at once while paused', () => {
    goes(1);
    volts = 2;
    readings.changed(true);
    expect(shown).toBe(2);
  });
});
