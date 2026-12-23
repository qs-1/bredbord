import { describe, expect, it } from 'vitest';
import { shadeReach, shadowReach } from '../src/view/grounding';
import { LIGHT_DIRECTION } from '../src/view/materials';

describe('the shade on the desk', () => {
  it('takes in the whole shadow of the tallest thing on it, which was cut off in a straight line', () => {
    const lean = Math.max(Math.abs(LIGHT_DIRECTION.x), Math.abs(LIGHT_DIRECTION.z)) / LIGHT_DIRECTION.y;
    // A board, a supply, a scope, and taller than anything there is. A tenth more for how soft its end is.
    for (const tall of [10, 60, 90, 150, 300]) expect(shadowReach(shadeReach(tall))).toBeGreaterThan(1.1 * lean * tall);
  });
});
