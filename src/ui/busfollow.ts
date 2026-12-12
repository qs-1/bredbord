// Whether the bus trace follows the newest row, and how it moves when cycles come in. Pure, so it can be
// tested: the dock feeds it the scroll position and the rows that came and went.

/** Following the newest row, or scrolled back with `unseen` rows come in since. */
export interface Follow {
  following: boolean;
  unseen: number;
}

export const FOLLOWING: Follow = { following: true, unseen: 0 };

/**
 * The person scrolled (not the code): following again at the bottom, give or take a row, and not anywhere
 * else. `gap` is how far the view is from the bottom.
 */
export function scrolled(follow: Follow, gap: number, rowHeight: number): Follow {
  if (gap <= rowHeight) return FOLLOWING;
  return follow.following ? { following: false, unseen: 0 } : follow;
}

/**
 * Rows came in (`added`, at the end) and went (`dropped`, from the front, as the log makes room). Following:
 * to the bottom. Scrolled back: the same rows stay in view, so the view moves up by the rows that went.
 */
export function arrived(
  follow: Follow,
  change: { added: number; dropped: number; scrollTop: number; rowHeight: number },
): { follow: Follow; scrollTop: number | 'end' } {
  if (follow.following) return { follow, scrollTop: 'end' };
  return {
    follow: { following: false, unseen: follow.unseen + Math.max(0, change.added) },
    scrollTop: Math.max(0, change.scrollTop - change.dropped * change.rowHeight),
  };
}
