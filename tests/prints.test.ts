import { describe, expect, it } from 'vitest';
import { boardSpec, type BoardType } from '../src/engine/breadboard';
import { boardTopTexture, setTextureLimits } from '../src/view/textures';
import { usePage } from './helpers/page';

usePage();

describe('a board’s print', () => {
  // The 8-bit computer's bus is five of the longest rails: 6,350 pixels long at the detail every other board has.
  it('is never longer than the graphics card takes', () => {
    setTextureLimits(1, 4096);
    for (const type of ['rail-v-100', 'rail-100', 'bb830'] satisfies BoardType[]) {
      const { width, height } = boardTopTexture(boardSpec(type)).image as HTMLCanvasElement;
      expect(Math.max(width, height), type).toBeLessThanOrEqual(4096);
      expect(Math.max(width, height), type).toBeGreaterThan(3000);
    }
  });
});
