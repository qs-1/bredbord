// The app's side of the Picos on the desk: a worker for each one while the simulation runs, the
// latest picture each has drawn, and the keys typed while one (or the screen it drives) is selected.

import type { Id } from '../../engine/circuit';
import coreUrl from '../../engine/sim/pico/rp2040.wasm?url';
import type { FromPico, ToPico } from './protocol';
// Inline, so it also runs in the phone app's desk, a single file opened from the phone's storage.
import PicoWorker from './worker?worker&inline';

interface Run {
  worker: Worker;
  key: string;
  frame: Uint8Array | null;
  /** Counts pictures, so a screen knows when to upload a new one. */
  seq: number;
  status: string;
  paused: boolean;
}

/** Doom built for the simulated Pico and its shareware WAD data, served beside the app. See firmware/pico-doom. */
const DOOM = { uf2: 'pico/doom.uf2', whx: 'pico/doom1.whx' };

/** The RP2040 core, compiled once and shared by every Pico's worker. */
let core: Promise<WebAssembly.Module> | null = null;
const loadCore = (): Promise<WebAssembly.Module> =>
  (core ??= fetch(coreUrl)
    .then((r) => r.arrayBuffer())
    .then((bytes) => WebAssembly.compile(bytes)));

let doom: Promise<{ uf2: ArrayBuffer; whx: ArrayBuffer } | null> | null = null;
function loadDoom(): Promise<{ uf2: ArrayBuffer; whx: ArrayBuffer } | null> {
  const get = (path: string): Promise<ArrayBuffer> =>
    fetch(import.meta.env.BASE_URL + path).then((r) => {
      if (!r.ok) throw new Error(path);
      return r.arrayBuffer();
    });
  doom ??= Promise.all([get(DOOM.uf2), get(DOOM.whx)])
    .then(([uf2, whx]) => ({ uf2, whx }))
    .catch(() => {
      doom = null;
      return null;
    });
  return doom;
}

/** Browser key codes to SDL scancodes, which the firmware's serial keyboard sends on. */
const SCANCODES: Record<string, number> = {
  Enter: 40,
  Escape: 41,
  Backspace: 42,
  Tab: 43,
  Space: 44,
  Minus: 45,
  Equal: 46,
  ArrowRight: 79,
  ArrowLeft: 80,
  ArrowDown: 81,
  ArrowUp: 82,
  ControlLeft: 224,
  ShiftLeft: 225,
  AltLeft: 226,
  ControlRight: 228,
  ShiftRight: 229,
  AltRight: 230,
  Comma: 54,
  Period: 55,
};
for (let i = 0; i < 26; i++) SCANCODES[`Key${String.fromCharCode(65 + i)}`] = 4 + i;
for (let i = 1; i <= 9; i++) SCANCODES[`Digit${i}`] = 29 + i;
SCANCODES.Digit0 = 39;
for (let i = 1; i <= 12; i++) SCANCODES[`F${i}`] = 57 + i;

export class PicoHost {
  private readonly runs = new Map<Id, Run>();
  /** UF2 files loaded for a Pico this session, instead of Doom. */
  private readonly own = new Map<Id, { bytes: Uint8Array; name: string }>();
  private readonly down = new Set<string>();

  /** `changed` is called when a picture (`picture` true) or a status arrives. */
  constructor(private readonly changed: (picture: boolean) => void) {}

  /** Runs exactly these Picos; `paused` holds them still. */
  sync(ids: readonly Id[], paused: boolean): void {
    for (const [id, run] of this.runs)
      if (!ids.includes(id) || run.key !== this.keyOf(id)) {
        run.worker.terminate();
        this.runs.delete(id);
      }
    for (const id of ids) if (!this.runs.has(id)) this.start(id);
    for (const run of this.runs.values())
      if (run.paused !== paused) {
        run.paused = paused;
        this.send(run, { t: 'pause', on: paused });
      }
  }

  frame(id: Id): { rgba: Uint8Array; seq: number } | null {
    const run = this.runs.get(id);
    return run?.frame ? { rgba: run.frame, seq: run.seq } : null;
  }

  status(id: Id): string {
    return this.runs.get(id)?.status ?? '';
  }

  firmwareName(id: Id): string | null {
    return this.own.get(id)?.name ?? null;
  }

  /** A UF2 to run instead of Doom, or null to go back to Doom. Restarts it if it's running. */
  setFirmware(id: Id, bytes: Uint8Array | null, name: string): void {
    if (bytes) this.own.set(id, { bytes, name });
    else this.own.delete(id);
    const run = this.runs.get(id);
    if (run) {
      run.worker.terminate();
      this.runs.delete(id);
      this.start(id);
    }
    this.changed(false);
  }

  /** A key (its `KeyboardEvent.code`) going down or up for Pico `id`: true if it went to the firmware. */
  key(id: Id, key: string, down: boolean): boolean {
    const run = this.runs.get(id);
    const code = SCANCODES[key];
    if (!run || code === undefined) return false;
    // Held keys repeat in the browser; the firmware only wants the edges.
    if (down === this.down.has(key)) return true;
    if (down) this.down.add(key);
    else this.down.delete(key);
    this.send(run, { t: 'key', code, down });
    return true;
  }

  private keyOf(id: Id): string {
    return this.own.get(id)?.name ?? 'doom';
  }

  private send(run: Run, m: ToPico, transfer: Transferable[] = []): void {
    run.worker.postMessage(m, transfer);
  }

  private start(id: Id): void {
    const worker = new PicoWorker();
    const run: Run = { worker, key: this.keyOf(id), frame: null, seq: 0, status: 'Starting', paused: false };
    this.runs.set(id, run);
    worker.onmessage = (e: MessageEvent<FromPico>) => {
      const m = e.data;
      if (m.t === 'frame') {
        run.frame = new Uint8Array(m.rgba);
        run.seq++;
      } else if (m.t === 'stats') {
        run.status = `Running at ${m.speed.toFixed(2)}× · ${Math.round(m.fps)} frames a second`;
      } else run.status = m.message;
      this.changed(m.t === 'frame');
    };
    const own = this.own.get(id);
    if (!own) run.status = 'Loading Doom';
    void Promise.all([loadCore(), own ? null : loadDoom()]).then(([core, files]) => {
      if (this.runs.get(id) !== run) return;
      if (own) {
        const uf2 = own.bytes.slice().buffer;
        this.send(run, { t: 'start', core, uf2 }, [uf2]);
        return;
      }
      if (!files) {
        run.status = 'Doom files not found (see firmware/pico-doom)';
        this.changed(false);
        return;
      }
      const uf2 = files.uf2.slice(0);
      const whx = files.whx.slice(0);
      this.send(run, { t: 'start', core, uf2, whx }, [uf2, whx]);
    });
  }
}
