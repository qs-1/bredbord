// The app's side of the Picos on the desk: a worker for each one while the simulation runs, the latest
// picture each has drawn, the sound it plays, what its program says about itself, and the keys typed to it.

import type { Id } from '../../engine/circuit';
import coreUrl from '../../engine/sim/pico/rp2040.wasm?url';
import { readProgram, type PicoProgram } from '../../engine/sim/pico/program';
import type { FromPico, PicoWires, ToPico } from './protocol';
import { PicoSound, type Loudness } from './sound';
// Inline, so it also runs in the phone app's desk, a single file opened from the phone's storage.
import PicoWorker from './worker?worker&inline';

interface Run {
  worker: Worker;
  frame: Uint8Array | null;
  /** Counts pictures, so a screen knows when to upload a new one. */
  seq: number;
  status: string;
  /** Why it isn't running, or ''. */
  fault: string;
  paused: boolean;
  wires: PicoWires;
  /** The screen's wires it started with: an ST7735 is set up once, when the program starts. */
  screen: string;
  loudness: Loudness | null;
  sound: PicoSound | null;
  down: Set<string>;
}

/** A Pico to run, with the modules wired to it. */
export interface PicoSetup {
  id: Id;
  wires: PicoWires;
  /** How the amplifiers on it mix the sound, or null for none playing. */
  loudness: Loudness | null;
}

/** A UF2 and what it says about itself. */
interface Image {
  uf2: ArrayBuffer;
  program: PicoProgram;
}

/** Doom built for the simulated Pico and its shareware WAD data, served beside the app. See firmware/pico-doom. */
const DOOM = { uf2: 'pico/doom.uf2', whx: 'pico/doom1.whx' };

/** The RP2040 core, compiled once and shared by every Pico's worker. */
let core: Promise<WebAssembly.Module> | null = null;
const loadCore = (): Promise<WebAssembly.Module> =>
  (core ??= fetch(coreUrl)
    .then((r) => r.arrayBuffer())
    .then((bytes) => WebAssembly.compile(bytes)));

const get = (path: string): Promise<ArrayBuffer> =>
  fetch(import.meta.env.BASE_URL + path).then((r) => {
    // A dev server answers with the app's page for a file that isn't there.
    if (!r.ok || r.headers.get('content-type')?.startsWith('text/html')) throw new Error(path);
    return r.arrayBuffer();
  });

/** Doom's program, fetched as soon as there's a Pico to say what it runs; its game data, when one starts. */
let doom: Image | 'missing' | null = null;
let doomImage: Promise<Image | null> | null = null;
const loadDoom = (): Promise<Image | null> =>
  (doomImage ??= get(DOOM.uf2)
    .then((uf2) => (doom = { uf2, program: readProgram(new Uint8Array(uf2)) }))
    .catch(() => {
      doom = 'missing';
      return null;
    }));
let doomData: Promise<ArrayBuffer | null> | null = null;
const loadDoomData = (): Promise<ArrayBuffer | null> => (doomData ??= get(DOOM.whx).catch(() => null));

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
  private readonly own = new Map<Id, Image & { name: string }>();

  /** `changed` is called when a picture (`picture` true) or a status arrives. */
  constructor(private readonly changed: (picture: boolean) => void) {}

  /** Runs exactly these Picos; `paused` holds them still. */
  sync(setups: readonly PicoSetup[], paused: boolean): void {
    for (const id of [...this.runs.keys()]) if (!setups.some((s) => s.id === id)) this.stop(id);
    for (const setup of setups) {
      let run = this.runs.get(setup.id);
      const screen = setup.wires.screen;
      // A screen that has just been wired up shows nothing till the program starts again and sets it up.
      if (run && screen && String(screen) !== run.screen) {
        this.stop(setup.id);
        run = undefined;
      }
      run ??= this.start(setup);
      run.loudness = setup.loudness;
      if (String([run.wires.screen, run.wires.sound]) !== String([screen, setup.wires.sound])) {
        run.wires = setup.wires;
        this.send(run, { t: 'wires', wires: setup.wires });
      }
      if (run.paused !== paused) {
        run.paused = paused;
        this.send(run, { t: 'pause', on: paused });
      }
    }
  }

  /** What Pico `id`'s program says about itself, or null while that isn't known. */
  program(id: Id): PicoProgram | null {
    const own = this.own.get(id);
    if (own) return own.program;
    if (!doom) void loadDoom().then(() => this.changed(false));
    return doom && doom !== 'missing' ? doom.program : null;
  }

  /** Why Pico `id` isn't running though it's on, or ''. */
  fault(id: Id): string {
    return this.runs.get(id)?.fault ?? '';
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
    if (bytes) this.own.set(id, { uf2: bytes.slice().buffer, program: readProgram(bytes), name });
    else this.own.delete(id);
    const run = this.runs.get(id);
    if (run) {
      this.stop(id);
      const { wires, loudness, paused } = run;
      const again = this.start({ id, wires, loudness });
      if (paused) {
        again.paused = true;
        this.send(again, { t: 'pause', on: true });
      }
    }
    this.changed(false);
  }

  /**
   * A key (its `KeyboardEvent.code`) going down or up for Pico `id`: true if it went to the program, which
   * it only does if the program says it takes keys. `any` sends it those it doesn't name as well.
   */
  key(id: Id, key: string, down: boolean, any: boolean): boolean {
    const run = this.runs.get(id);
    const code = SCANCODES[key];
    if (!run || code === undefined) return false;
    const keys = this.program(id)?.keys ?? [];
    if (!run.down.has(key) && !(any ? keys.length : keys.some((k) => k.code === key))) return false;
    // Held keys repeat in the browser; the firmware only wants the edges.
    if (down === run.down.has(key)) return true;
    if (down) run.down.add(key);
    else run.down.delete(key);
    this.send(run, { t: 'key', code, down });
    return true;
  }

  private stop(id: Id): void {
    const run = this.runs.get(id);
    run?.worker.terminate();
    run?.sound?.close();
    this.runs.delete(id);
  }

  private send(run: Run, m: ToPico, transfer: Transferable[] = []): void {
    run.worker.postMessage(m, transfer);
  }

  private start({ id, wires, loudness }: PicoSetup): Run {
    const worker = new PicoWorker();
    const run: Run = {
      worker,
      frame: null,
      seq: 0,
      status: 'Starting',
      fault: '',
      paused: false,
      wires,
      screen: String(wires.screen),
      loudness,
      sound: null,
      down: new Set(),
    };
    this.runs.set(id, run);
    worker.onmessage = (e: MessageEvent<FromPico>) => {
      const m = e.data;
      if (m.t === 'frame') {
        run.frame = new Uint8Array(m.rgba);
        run.seq++;
      } else if (m.t === 'sound') {
        if (run.loudness) (run.sound ??= new PicoSound()).play(new Int16Array(m.pcm), m.hz, run.loudness);
        return;
      } else if (m.t === 'stats') {
        run.status = `Running at ${m.speed.toFixed(2)}× · ${Math.round(m.fps)} frames a second`;
      } else run.status = run.fault = m.message;
      this.changed(m.t === 'frame');
    };
    const own = this.own.get(id);
    if (!own) run.status = 'Loading Doom';
    void Promise.all([loadCore(), own ?? loadDoom(), own ? null : loadDoomData()]).then(([core, image, data]) => {
      if (this.runs.get(id) !== run) return;
      if (!image || (!own && !data)) {
        run.status = run.fault = "This site doesn't have Doom's files";
        this.changed(false);
        return;
      }
      const uf2 = image.uf2.slice(0);
      const whx = data?.slice(0);
      this.send(run, { t: 'start', core, uf2, whx, wires: run.wires }, whx ? [uf2, whx] : [uf2]);
    });
    return run;
  }
}
