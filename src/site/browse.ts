// Previous and next on a circuit's page: the list it was opened from. Opening a card in Community, on
// someone's page or on the landing page keeps that list (its rows and how to fetch more of it) for this
// tab, and the circuit's page steps through it. The rows are what the cards were drawn from, so the
// page draws a circuit from them straight away, without asking the server first.

import type { RemoteCircuit } from '../community/supabase';
import type { FeedSort } from '../community/community';

const KEY = 'bredbord-trail';

export interface Trail {
  rows: RemoteCircuit[];
  /** How to fetch more after the last row; absent when the list is all there. */
  feed?: { sort: FeedSort; tags?: string[]; search?: string; owner?: string };
}

export function readTrail(): Trail | null {
  try {
    const t = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Trail | null;
    return t && Array.isArray(t.rows) ? t : null;
  } catch {
    return null;
  }
}

export function saveTrail(t: Trail): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    // Full or blocked: the page works without arrows.
  }
}

/**
 * Keeps the grid's circuits as the trail when one of its cards is opened. `rows` gives the rows the
 * grid shows, in order; `feed` how to fetch more, or null when there's no more to fetch.
 */
export function keepTrail(grid: HTMLElement, rows: () => RemoteCircuit[], feed: () => Trail['feed'] | null): void {
  grid.addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a.ccard[href^="/c/"]');
    if (!a) return;
    saveTrail({ rows: rows(), feed: feed() ?? undefined });
  });
}

/** Fetches the trail's next page; false when there's nothing more. */
export async function moreOfTrail(t: Trail): Promise<boolean> {
  if (!t.feed) return false;
  const { feed, PAGE } = await import('../community/community');
  const page = Math.floor(t.rows.length / PAGE);
  const rows = await feed({ ...t.feed, page });
  const have = new Set(t.rows.map((r) => r.link_code));
  const fresh = rows.filter((r) => !have.has(r.link_code));
  t.rows.push(...fresh);
  if (rows.length < PAGE) t.feed = undefined;
  saveTrail(t);
  return fresh.length > 0;
}
