// The first page of each feed last fetched (Community with its sort, tags and search; a person's
// circuits), kept in this browser, so a page shows them at once and only then asks for fresh ones,
// instead of grey cards on every visit. A few are kept, the newest. Small and dependency-free, so a
// page can read it before Supabase has loaded.

import type { Profile, RemoteCircuit } from './supabase';

const KEY = 'bredbord.feeds';
/** How many feeds are kept. */
const KEEP = 8;

export interface FeedAsk {
  sort: string;
  tags?: string[];
  search?: string;
  owner?: string;
}

type Kept = Record<string, { at: number; rows: RemoteCircuit[] }>;

const keyOf = (ask: FeedAsk): string =>
  JSON.stringify([ask.sort, [...(ask.tags ?? [])].sort(), ask.search?.trim().toLowerCase() ?? '', ask.owner ?? '']);

function read(): Kept {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Kept;
    return kept && typeof kept === 'object' ? kept : {};
  } catch {
    return {};
  }
}

/** The first page as last fetched, or null. */
export function keptFeed(ask: FeedAsk): RemoteCircuit[] | null {
  const hit = read()[keyOf(ask)];
  return hit && Array.isArray(hit.rows) ? hit.rows : null;
}

/** Keeps a freshly fetched first page. */
export function keepFeed(ask: FeedAsk, rows: RemoteCircuit[]): void {
  const kept = read();
  kept[keyOf(ask)] = { at: Date.now(), rows };
  const newest = Object.entries(kept)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, KEEP);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(newest)));
  } catch {
    // Storage full or blocked: it's only a head start.
  }
}

/** Whether two lists would draw the same cards. */
export const sameRows = (a: RemoteCircuit[], b: RemoteCircuit[]): boolean => JSON.stringify(a) === JSON.stringify(b);

const PEOPLE = 'bredbord.people';

/** Someone's profile as last fetched by name (for their page's head start), or null. */
export function keptPerson(name: string): Profile | null {
  try {
    const kept = JSON.parse(localStorage.getItem(PEOPLE) ?? '{}') as Record<string, Profile>;
    return kept[name.toLowerCase()] ?? null;
  } catch {
    return null;
  }
}

export function keepPerson(p: Profile): void {
  try {
    const kept = JSON.parse(localStorage.getItem(PEOPLE) ?? '{}') as Record<string, Profile>;
    // Moved to the end, as the newest.
    delete kept[p.username.toLowerCase()];
    kept[p.username.toLowerCase()] = p;
    // Only the most recent few.
    const names = Object.keys(kept);
    for (const n of names.slice(0, Math.max(0, names.length - KEEP))) delete kept[n];
    localStorage.setItem(PEOPLE, JSON.stringify(kept));
  } catch {
    // Only a head start.
  }
}
