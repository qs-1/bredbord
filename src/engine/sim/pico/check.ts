// Checks MicroPython code the way a Pico would see it: MicroPython's own compiler, on a Pico of its own with
// nothing wired to it, talked to over its raw REPL the way the circuit's Picos are. It starts once, on the
// first check, and stays for the rest.

import { startPico } from './chip';
import { picoSerialOut, type PicoExports } from './core';
import type { Jit } from 'rp2040-wasm/jit';

export interface PicoProblem {
  /** Counted from 1; 0 when it isn't about one line. */
  line: number;
  text: string;
}

/** Chip time run between looks at what it said, µs, and the most a check may take of it. */
const SLICE = 2000;
const LIMIT = 5_000_000;

class Checker {
  private heard = '';
  private readonly text = new TextDecoder();

  constructor(
    private readonly x: PicoExports,
    private readonly jit: Jit,
  ) {
    x.rp_reset();
    x.rp_usb_plug(1);
  }

  /** Runs until it has said `what`; gives what it said up to there. */
  async until(what: string): Promise<string> {
    const { x } = this;
    const end = x.rp_now_us() + LIMIT;
    for (let n = 0; ; n++) {
      const at = this.heard.indexOf(what);
      if (at >= 0) {
        const said = this.heard.slice(0, at);
        this.heard = this.heard.slice(at + what.length);
        return said;
      }
      if (x.rp_now_us() > end) throw new Error('MicroPython didn’t answer');
      this.flush();
      x.rp_run(Math.round((SLICE * (x.rp_clk_sys() || 12e6)) / 1e6));
      this.jit.pump();
      this.heard += this.text.decode(picoSerialOut(x), { stream: true });
      // A moment for the page now and then.
      if (n % 8 === 7) await new Promise((r) => setTimeout(r));
    }
  }

  /** Bytes for its serial port, sent as it takes them. */
  private readonly queue: number[] = [];
  send(text: string): void {
    for (const b of new TextEncoder().encode(text)) this.queue.push(b);
    this.flush();
  }

  private flush(): void {
    while (this.queue.length && this.x.rp_serial_put(this.queue[0])) this.queue.shift();
  }

  /** Into the raw REPL, once its port is open. */
  async ready(): Promise<void> {
    const { x } = this;
    const end = x.rp_now_us() + LIMIT;
    while (!x.rp_serial_open()) {
      if (x.rp_now_us() > end) throw new Error('MicroPython didn’t start');
      x.rp_run(Math.round((SLICE * (x.rp_clk_sys() || 12e6)) / 1e6));
      this.jit.pump();
      await new Promise((r) => setTimeout(r));
    }
    this.send('\r\x03\x03\x01');
    await this.until('raw REPL; CTRL-B to exit\r\n>');
  }

  /** What MicroPython's compiler says about `source` as main.py. */
  async check(source: string): Promise<PicoProblem[]> {
    this.heard = '';
    this.send(`compile(${JSON.stringify(source)},'main.py','exec')\x04`);
    // OK, what it printed, Ctrl-D, its error, Ctrl-D, ">".
    await this.until('OK');
    await this.until('\x04');
    const error = await this.until('\x04');
    await this.until('>');
    if (!error.trim()) return [];
    // Input that ends too soon is put a line past the end.
    const problem = problemIn(error);
    return [{ ...problem, line: Math.min(problem.line, source.split('\n').length) }];
  }
}

/** The line and the last words of a MicroPython traceback about main.py. */
function problemIn(traceback: string): PicoProblem {
  const lines = [...traceback.matchAll(/File "main\.py", line (\d+)/g)];
  const text = traceback.trim().split(/\r?\n/).at(-1)!.trim();
  return { line: lines.length ? Number(lines.at(-1)![1]) : 0, text };
}

let checker: Promise<Checker> | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** What's wrong with `source` as MicroPython, one check at a time. */
export function checkMicroPython(source: string): Promise<PicoProblem[]> {
  const run = async (): Promise<PicoProblem[]> => {
    checker ??= startPico('micropython').then(async (chip) => {
      if (!chip) throw new Error('No MicroPython');
      const c = new Checker(chip.x, chip.jit);
      await c.ready();
      return c;
    });
    try {
      return await (await checker).check(source);
    } catch (err) {
      // Started again next time.
      checker = null;
      throw err;
    }
  };
  const done = queue.then(run, run);
  queue = done.catch(() => {});
  return done;
}
