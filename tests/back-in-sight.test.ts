import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { whenBackInSight } from '../src/view/view';

afterEach(() => vi.unstubAllGlobals());

it('the desk is drawn again each time the page is back in sight, and not as it goes', () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
  const draw = vi.fn();
  whenBackInSight(draw);
  const turn = (hidden: boolean): void => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  turn(true);
  expect(draw).toHaveBeenCalledTimes(0);
  turn(false);
  expect(draw).toHaveBeenCalledTimes(1);
  turn(true);
  turn(false);
  expect(draw).toHaveBeenCalledTimes(2);
});

it('the view asks for it', () => {
  expect(readFileSync('src/view/view.ts', 'utf8')).toContain('whenBackInSight(() => this.invalidate());');
});
