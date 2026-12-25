// What's been done of the lessons, kept in this browser.

import { readJson, writeJson } from '../app/settings';
import { LESSONS } from './list';

export interface Progress {
  /** Steps done, from the first on. */
  done: number;
  /** It has been done to the end at least once. */
  finished?: true;
  /** The circuit it's being built in, once there is one in My circuits. */
  circuit?: string;
  /** Its panel was closed over that circuit: it stays closed till the lesson's opened again. */
  shut?: true;
}

/** Every lesson that has been begun, by id. Anything that isn't as it should be is left out. */
export function readProgress(): Record<string, Progress> {
  const kept = readJson('lessons', {});
  const out: Record<string, Progress> = {};
  if (typeof kept !== 'object' || kept === null) return out;
  for (const { id } of LESSONS) {
    const p = (kept as Record<string, Partial<Progress> | null>)[id];
    if (!p || typeof p !== 'object' || !Number.isInteger(p.done) || p.done! < 0) continue;
    out[id] = {
      done: p.done!,
      ...(p.finished === true ? { finished: true } : {}),
      ...(typeof p.circuit === 'string' && p.circuit ? { circuit: p.circuit } : {}),
      ...(p.shut === true ? { shut: true } : {}),
    };
  }
  return out;
}

/** Changes what's kept of one lesson. Read again first: another tab may have done another one. */
export function keepProgress(id: string, change: Partial<Progress>): Progress {
  const all = readProgress();
  const next: Progress = { ...(all[id] ?? { done: 0 }), ...change };
  // A circuit is for one lesson at a time.
  if (change.circuit)
    for (const other of Object.values(all)) if (other.circuit === change.circuit) delete other.circuit;
  writeJson('lessons', { ...all, [id]: next });
  return next;
}

/** A circuit that was emptied is used for something else: no lesson is being built in it any more. */
export function leaveCircuit(circuit: string): void {
  const all = readProgress();
  const there = Object.values(all).filter((p) => p.circuit === circuit);
  if (!there.length) return;
  for (const p of there) delete p.circuit;
  writeJson('lessons', all);
}

/** The lesson that's being built in a circuit, unless its panel was closed there. */
export function lessonIn(circuit: string): string | null {
  const [id] = Object.entries(readProgress()).find(([, p]) => p.circuit === circuit && !p.shut) ?? [];
  return id ?? null;
}
