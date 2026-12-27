// Preferences remembered in the browser. Reads and writes never throw: with storage blocked or full,
// the defaults are used and nothing is remembered.
//
// The keys keep their old `breadboard-sim/` prefix so existing preferences carry over. index.html
// reads `panel` itself before the app loads, so the page doesn't jump.

const KEYS = {
  snapping: 'breadboard-sim/snapping',
  panel: 'breadboard-sim/panel',
  aboutPanel: 'bredbord/about-panel',
  wireQuality: 'breadboard-sim/wire-quality',
  wireStyle: 'bredbord/wire-style',
  pinNames: 'breadboard-sim/pin-names',
  magnifier: 'bredbord/magnifier',
  selectFirst: 'bredbord/select-first',
  view: 'bredbord/view',
  wheel: 'bredbord/wheel',
  lampOff: 'bredbord/lamp-off',
  muted: 'bredbord/muted',
  electricity: 'bredbord/electricity',
  markPace: 'bredbord/mark-pace',
  recentParts: 'breadboard-sim/recent-parts',
  folded: 'breadboard-sim/folded',
  hideWires: 'breadboard-sim/hide-wires',
  dockHeight: 'breadboard-sim/dock-height',
  dockMin: 'breadboard-sim/dock-min',
  cardMin: 'bredbord/card-min',
  codeTheme: 'bredbord/code-theme',
  codeWidth: 'bredbord/code-width',
  pageWindow: 'bredbord/page-window',
  lessons: 'bredbord/lessons',
} as const;

export type Setting = keyof typeof KEYS;

export function readSetting(name: Setting): string | null {
  try {
    return localStorage.getItem(KEYS[name]);
  } catch {
    return null;
  }
}

export function writeSetting(name: Setting, value: string): void {
  try {
    localStorage.setItem(KEYS[name], value);
  } catch {
    // It just won't be remembered.
  }
}

/** An on/off setting, stored as '1' or '0'; `fallback` until it's first set. */
export function readFlag(name: Setting, fallback: boolean): boolean {
  const v = readSetting(name);
  return v === null ? fallback : v === '1';
}

/** 2D or 3D as it was last left. Before it has been switched, 2D where fingers do the work: one can't turn the desk. */
export function startsIn2D(): boolean {
  const was = readSetting('view');
  return was ? was === '2d' : matchMedia('(pointer: coarse)').matches;
}

export function writeFlag(name: Setting, on: boolean): void {
  writeSetting(name, on ? '1' : '0');
}

/** A setting stored as JSON, or `fallback` if it's missing or unreadable. The caller checks its shape. */
export function readJson(name: Setting, fallback: unknown): unknown {
  try {
    return JSON.parse(readSetting(name) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeJson(name: Setting, value: unknown): void {
  writeSetting(name, JSON.stringify(value));
}
