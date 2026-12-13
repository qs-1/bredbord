import { describe, expect, it } from 'vitest';
import { arrived, FOLLOWING, scrolled } from '../src/ui/busfollow';

const ROW = 23;

describe('the bus trace following the newest row', () => {
  it('follows to the bottom as cycles come in', () => {
    const r = arrived(FOLLOWING, { added: 12, dropped: 0, scrollTop: 400, rowHeight: ROW });
    expect(r.scrollTop).toBe('end');
    expect(r.follow).toEqual(FOLLOWING);
  });
  it('stops following once scrolled away from the bottom, and keeps the rows in view still', () => {
    const up = scrolled(FOLLOWING, 5 * ROW, ROW);
    expect(up.following).toBe(false);
    const r = arrived(up, { added: 12, dropped: 0, scrollTop: 400, rowHeight: ROW });
    expect(r.scrollTop).toBe(400);
    expect(r.follow).toEqual({ following: false, unseen: 12 });
  });
  it('moves up by the rows that left the front, so the same rows stay in view', () => {
    const up = { following: false, unseen: 3 };
    const r = arrived(up, { added: 4100, dropped: 4096, scrollTop: 100000, rowHeight: ROW });
    expect(r.scrollTop).toBe(100000 - 4096 * ROW);
    expect(r.follow.unseen).toBe(4103);
    // Rows it was showing that have gone: as far up as it goes.
    expect(arrived(up, { added: 10, dropped: 50, scrollTop: 230, rowHeight: ROW }).scrollTop).toBe(0);
  });
  it('follows again when scrolled back to the bottom, give or take a row', () => {
    const up = { following: false, unseen: 40 };
    expect(scrolled(up, ROW, ROW)).toEqual(FOLLOWING);
    expect(scrolled(up, 0, ROW)).toEqual(FOLLOWING);
    expect(scrolled(up, ROW * 2, ROW)).toBe(up);
  });
  it('keeps counting what came in while scrolled about', () => {
    let f = scrolled(FOLLOWING, 400, ROW);
    f = arrived(f, { added: 7, dropped: 0, scrollTop: 10, rowHeight: ROW }).follow;
    f = scrolled(f, 800, ROW);
    expect(f).toEqual({ following: false, unseen: 7 });
  });
});
