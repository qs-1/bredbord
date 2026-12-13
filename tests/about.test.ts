import { describe, expect, it } from 'vitest';
import { PART_LIST } from '../src/engine/parts';
import { aboutPart } from '../src/ui/about';

describe('About', () => {
  it('explains every part in the parts list', () => {
    const missing = PART_LIST.filter((def) => !aboutPart(def)?.text).map((def) => def.id);
    expect(missing).toEqual([]);
  });

  it('links each datasheet over https', () => {
    for (const def of PART_LIST) {
      const sheet = aboutPart(def)?.datasheet;
      if (sheet) expect(new URL(sheet).protocol).toBe('https:');
    }
  });

  it('gives every chip but the two without a maker’s sheet a datasheet', () => {
    const without = PART_LIST.filter((def) => def.kind === 'dip' && !aboutPart(def)?.datasheet).map((def) => def.id);
    expect(without.sort()).toEqual(['62256', '74LS189']);
  });
});
