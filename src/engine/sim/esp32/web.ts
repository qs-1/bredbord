// A web page served by a program on the ESP32: asks it for one over its own network, as a browser on the same WiFi would.

import type { Esp32Core } from './core';

/** The address the network gives the board. */
export const BOARD_ADDRESS = '10.0.2.15';
/** How long the board can say nothing before it's given up on, µs of its own time. */
const PATIENCE = 20e6;

export interface WebRequest {
  method: string;
  /** From the slash on, with what's asked after a "?". */
  path: string;
  port?: number;
  headers?: Record<string, string>;
  body?: Uint8Array;
}
export interface WebAnswer {
  status: number;
  /** By name in small letters; more than one of a name are lines of their own. */
  headers: Map<string, string>;
  body: Uint8Array;
}
/** Why there was no answer: nothing takes calls on that port, it stopped answering, or it went off. */
export class NoAnswer extends Error {
  constructor(readonly why: 'refused' | 'silent' | 'off') {
    super(why);
  }
}

interface Call {
  request: WebRequest;
  done: (answer: WebAnswer) => void;
  fail: (e: NoAnswer) => void;
  /** Its connection, once it's made; when anything last came, µs, and what has. */
  line: number;
  heard: number;
  got: Uint8Array;
}

/** A web browser's end of the board's network. Most programs answer one call at a time, so that's how they're made. */
export class BoardWeb {
  private calls: Call[] = [];

  constructor(private readonly chip: Esp32Core) {}

  /** Whether the board has joined the network. */
  get joined(): boolean {
    return this.chip.joined();
  }

  ask(request: WebRequest): Promise<WebAnswer> {
    return new Promise((done, fail) => {
      this.calls.push({ request, done, fail, line: 0, heard: 0, got: new Uint8Array() });
    });
  }

  /** The board has gone on a bit: takes what it has said. */
  poll(): void {
    const call = this.calls[0];
    if (!call) return;
    const { chip } = this;
    if (!call.line) {
      if (!chip.joined()) return this.end(new NoAnswer('off'));
      call.line = chip.dial(call.request.port ?? 80);
      call.heard = chip.now();
      chip.send(call.line, requestBytes(call.request));
      return;
    }
    // How the line is comes first: what was said before it closed is there by then.
    const line = chip.line(call.line);
    const more = chip.answer(call.line);
    if (more.length) {
      const got = new Uint8Array(call.got.length + more.length);
      got.set(call.got);
      got.set(more, call.got.length);
      call.got = got;
      call.heard = chip.now();
    }
    if (line === 'open' && !more.length) {
      if (chip.now() - call.heard > PATIENCE) this.end(new NoAnswer('silent'));
      return;
    }
    const answer = readAnswer(call.got, line !== 'open');
    if (answer) this.end(answer);
    else if (line !== 'open') this.end(new NoAnswer(call.got.length ? 'silent' : 'refused'));
  }

  /** The board went off, or started again. */
  drop(): void {
    const { calls } = this;
    this.calls = [];
    for (const call of calls) {
      if (call.line) this.chip.hangUp(call.line);
      call.fail(new NoAnswer('off'));
    }
  }

  private end(with_: WebAnswer | NoAnswer): void {
    const call = this.calls.shift()!;
    if (call.line) this.chip.hangUp(call.line);
    if (with_ instanceof NoAnswer) call.fail(with_);
    else call.done(with_);
  }
}

function requestBytes({ method, path, port = 80, headers, body }: WebRequest): Uint8Array {
  const lines = {
    Host: port === 80 ? BOARD_ADDRESS : `${BOARD_ADDRESS}:${port}`,
    Connection: 'close',
    Accept: '*/*',
    'User-Agent': 'Mozilla/5.0 (Bredbord)',
    ...headers,
    ...(body ? { 'Content-Length': String(body.length) } : {}),
  };
  // Nothing in a header can start another.
  const clean = (text: string): string => text.replace(/[\r\n]+/g, ' ');
  const head = [
    `${clean(method)} ${clean(path).replace(/ /g, '%20')} HTTP/1.1`,
    ...Object.entries(lines).map(([name, value]) => `${clean(name)}: ${clean(value)}`),
  ];
  const text = new TextEncoder().encode(`${head.join('\r\n')}\r\n\r\n`);
  const all = new Uint8Array(text.length + (body?.length ?? 0));
  all.set(text);
  if (body) all.set(body, text.length);
  return all;
}

/** The answer in `got`, or null if there's more to come. With no more coming (`over`), what there is has to do. */
export function readAnswer(got: Uint8Array, over: boolean): WebAnswer | null {
  if (!got.length) return null;
  const latin = (bytes: Uint8Array): string => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  if (!'HTTP/'.startsWith(latin(got.subarray(0, 5)))) {
    // A program that sends its page and nothing before it, which browsers show all the same.
    return over ? { status: 200, headers: new Map(), body: got } : null;
  }
  // Lines end in CR and LF, or in some programs LF alone.
  let head = -1;
  let start = 0;
  for (let i = 0; i < got.length && head < 0; i++) {
    if (got[i] !== 10) continue;
    const next = got[i + 1] === 13 ? i + 2 : i + 1;
    if (got[next] === 10) [head, start] = [i, next + 1];
  }
  if (head < 0) {
    if (!over) return null;
    head = start = got.length;
  }
  const [first, ...lines] = latin(got.subarray(0, head)).split(/\r?\n/);
  const headers = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers.set(name, headers.has(name) ? `${headers.get(name)}\n${value}` : value);
  }
  const status = Number(/^HTTP\/\S+\s+(\d+)/.exec(first)?.[1] ?? 200);
  const rest = got.subarray(start);
  if (/chunked/i.test(headers.get('transfer-encoding') ?? '')) {
    const body = unchunked(rest, over);
    return body && { status, headers, body };
  }
  const length = headers.get('content-length');
  const n = length && /^\d+$/.test(length) ? Number(length) : status === 204 || status === 304 ? 0 : Infinity;
  if (rest.length < n && !over) return null;
  return { status, headers, body: rest.slice(0, Math.min(n, rest.length)) };
}

function unchunked(from: Uint8Array, over: boolean): Uint8Array | null {
  const out: number[] = [];
  let at = 0;
  for (;;) {
    const end = from.indexOf(10, at);
    const size = end < 0 ? NaN : parseInt(String.fromCharCode(...from.subarray(at, end)), 16);
    if (size === 0) return Uint8Array.from(out);
    if (Number.isNaN(size) || (!over && end + 1 + size > from.length)) return over ? Uint8Array.from(out) : null;
    for (const b of from.subarray(end + 1, end + 1 + size)) out.push(b);
    at = end + 1 + size;
    while (from[at] === 13 || from[at] === 10) at++;
  }
}
