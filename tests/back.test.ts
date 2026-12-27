import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backShuts } from '../src/ui/back';

/** A page's history, one step into a visit. As in Chrome, going back takes a moment, and where to is settled at once. */
class Past {
  at = 1;
  steps = ['the page before', 'the desk'];
  heard: () => void = () => {};
  pushState(): void {
    this.steps = [...this.steps.slice(0, ++this.at), 'the desk, with something open'];
  }
  back(): void {
    const to = this.at - 1;
    setTimeout(() => {
      this.at = to;
      this.heard();
    }, 5);
  }
}

describe("Back on a phone's desk", () => {
  let past: Past;
  let open: string[];
  let look: () => void;
  const settle = (): void => void vi.advanceTimersByTime(50);
  beforeEach(() => {
    vi.useFakeTimers();
    past = new Past();
    open = [];
    vi.stubGlobal('history', past);
    vi.stubGlobal('window', { addEventListener: (_: string, heard: () => void) => (past.heard = heard) });
    look = backShuts(
      () => open.length > 0,
      () => void open.pop(),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const now = (...things: string[]): void => {
    open = things;
    look();
  };

  it('shuts one thing at a time, then leaves', () => {
    now('parts', 'menu');
    past.back();
    settle();
    expect(open).toEqual(['parts']);
    past.back();
    settle();
    expect(open).toEqual([]);
    expect(past.steps[past.at]).toBe('the desk');
    past.back();
    settle();
    expect(past.steps[past.at]).toBe('the page before');
  });

  it('stays on the page when something is opened while the last thing is still shutting', () => {
    now('parts');
    now();
    now('a resistor to put down');
    settle();
    now();
    settle();
    expect(past.steps[past.at]).toBe('the desk');
  });

  it('still shuts what was opened then', () => {
    now('parts');
    now();
    now('a card');
    settle();
    past.back();
    settle();
    expect(open).toEqual([]);
    expect(past.steps[past.at]).toBe('the desk');
  });
});
