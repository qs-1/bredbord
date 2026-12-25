// Fetches a lesson when it's opened. Each is in a file of its own, so the desk opens no slower for them.

import type { Lesson } from './lesson';

const FILES: Readonly<Record<string, () => Promise<{ default: Lesson }>>> = {
  light: () => import('./all/light'),
  button: () => import('./all/button'),
  brightness: () => import('./all/brightness'),
  'two-lights': () => import('./all/two-lights'),
  dimmer: () => import('./all/dimmer'),
  fade: () => import('./all/fade'),
  transistor: () => import('./all/transistor'),
  blink: () => import('./all/blink'),
  lock: () => import('./all/lock'),
  nano: () => import('./all/nano'),
};

/** The lesson called `id`, with a circuit of its own to start from; null if there's none. */
export async function loadLesson(id: string): Promise<Lesson | null> {
  if (!Object.hasOwn(FILES, id)) return null;
  const lesson = (await FILES[id]()).default;
  return { ...lesson, start: structuredClone(lesson.start) };
}
