// The desk in the phone app (embed.ts) sends its circuit a moment after each change, and must not let a
// newer version from the account take the place of a change the app hasn't saved.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeskDocs } from '../src/embed-docs';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('sends once the changes stop, counting what it sends', () => {
  const sent: number[] = [];
  const docs = new DeskDocs((n) => sent.push(n));
  docs.changed();
  vi.advanceTimersByTime(300);
  docs.changed();
  vi.advanceTimersByTime(300);
  expect(sent).toEqual([]);
  vi.advanceTimersByTime(100);
  expect(sent).toEqual([1]);
  docs.changed();
  docs.sendNow();
  docs.sendNow();
  expect(sent).toEqual([1, 2]);
});

it('sends every few seconds when the changes don’t stop', () => {
  const sent: number[] = [];
  const docs = new DeskDocs((n) => sent.push(n));
  // A circuit writing its EEPROM for as long as it runs.
  for (let i = 0; i < 40; i++) {
    docs.changed();
    vi.advanceTimersByTime(300);
  }
  expect(sent.length).toBeGreaterThanOrEqual(2);
});

it('keeps a change the app hasn’t seen, and lets it have it', () => {
  const sent: number[] = [];
  const docs = new DeskDocs((n) => sent.push(n));
  expect(docs.changedSince(0)).toBe(false);
  docs.changed();
  expect(docs.changedSince(0)).toBe(true);
  expect(sent).toEqual([1]);
  // Sent, and the app decided before it had saved it.
  expect(docs.changedSince(0)).toBe(true);
  expect(docs.changedSince(1)).toBe(false);
});

it('forgets what was waiting once another circuit is on the desk', () => {
  const sent: number[] = [];
  const docs = new DeskDocs((n) => sent.push(n));
  docs.changed();
  docs.drop();
  vi.advanceTimersByTime(5000);
  expect(sent).toEqual([]);
});
