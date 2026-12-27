// The page a board serves, open beside it: a small browser on the board's own network. It has an address, Back,
// Reload and the page (board-page.ts), and moves by its bar and sizes by its corner.

import type { Simulation } from '../app/simulation';
import type { Id } from '../engine/circuit';
import { ESP32_WIFI } from '../engine/sim/esp32/core';
import { BOARD_ADDRESS, NoAnswer, type WebAnswer, type WebRequest } from '../engine/sim/esp32/web';
import './page-window.css';
import { boardPage, type FetchedForPage, type FromPage } from './board-page';
import { el } from './dom';
import { icon } from './px';
import { readJson, writeJson } from '../app/settings';

const HOME = `http://${BOARD_ADDRESS}/`;
/** A program says it's on the network a moment before it takes calls: how often to try again, and how many times. */
const RETRY = 300;
const RETRIES = 20;
const HOPS = 10;
const MIN = { w: 240, h: 200 };

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Visit = Pick<WebRequest, 'method' | 'body'> & { type?: string };

export class PageWindow {
  private root: HTMLElement | null = null;
  private board: Id = '';
  private readonly address = el('input');
  private readonly back = button('chevl', 'Back');
  private readonly frame = el('iframe');
  private readonly says = el('p', 'webw-says');
  /** Over somebody else's page: whose it is, and a way to let it have what it asked for from the web. */
  private readonly whose = el('div', 'webw-whose');
  private readonly name = el('span');
  private readonly allow = el('button', '', 'Allow web content');
  /** The circuit whose page may have things from the web in it, as asked for here. */
  private allowed: string | null = null;
  private url = HOME;
  private readonly been: string[] = [];
  private cookies = new Map<string, string>();
  /** Counts each page gone to, so what comes back for one since left is dropped. */
  private turn = 0;
  private timer = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly sim: Simulation,
    /** A sheet across the bottom, as on a phone, and what to do when it opens or closes. */
    private readonly sheet = false,
    private readonly changed: () => void = () => {},
    /**
     * Somebody else's circuit, or one made from theirs: what's said of it, and which one it is. The program in it is
     * theirs, and so is what its page asks for. Null for the visitor's own.
     */
    private readonly theirs: () => { says: string; key: string } | null = () => null,
  ) {}

  get isOpen(): boolean {
    return this.root !== null;
  }

  /** How tall it is, in CSS pixels; 0 while it's shut. */
  get height(): number {
    return this.root?.offsetHeight ?? 0;
  }

  /** Shows the page of board `id`. */
  open(id: Id): void {
    if (!this.root) this.build();
    else if (id === this.board) return this.go(this.url);
    this.board = id;
    this.been.length = 0;
    this.cookies = new Map();
    this.go(HOME);
  }

  close(): void {
    this.turn++;
    clearTimeout(this.timer);
    window.removeEventListener('message', this.onMessage);
    if (!this.root) return;
    this.root.remove();
    this.root = null;
    this.changed();
  }

  /** Its board may be gone. */
  refresh(): void {
    if (this.root && !this.sim.hasPart(this.board)) this.close();
  }

  private build(): void {
    const root = el('section', this.sheet ? 'webw sheet' : 'webw');
    root.setAttribute('aria-label', 'Web page from the ESP32');
    const bar = el('div', 'webw-bar');
    const reload = button('rotate', 'Reload');
    const shut = button('close', 'Close');
    this.address.spellcheck = false;
    this.address.autocomplete = 'off';
    this.address.setAttribute('aria-label', 'Address');
    this.address.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.address.value = shown(this.url);
      if (e.key === 'Enter' || e.key === 'Escape') this.address.blur();
      if (e.key === 'Enter') this.typed();
    });
    this.address.addEventListener('focus', () => this.address.select());
    this.back.addEventListener('click', () => {
      const to = this.been.pop();
      if (to) this.go(to, {}, false);
    });
    reload.addEventListener('click', () => this.go(this.url, {}, false));
    shut.addEventListener('click', () => this.close());
    bar.append(this.back, reload, this.address, shut);
    // Nothing of Bredbord's is in reach of it: it's somebody's program, maybe one that came with a shared circuit.
    this.frame.setAttribute('sandbox', 'allow-scripts allow-forms');
    this.frame.setAttribute('referrerpolicy', 'no-referrer');
    this.frame.title = 'The page';
    this.says.setAttribute('role', 'status');
    this.allow.addEventListener('click', () => {
      this.allowed = this.theirs()?.key ?? null;
      this.go(this.url, {}, false);
    });
    this.whose.append(this.name, this.allow);
    const corner = el('div', 'webw-corner');
    root.append(bar, this.whose, this.frame, this.says, corner);
    this.whose.hidden = true;
    this.root = root;
    this.host.append(root);
    const box = readJson('pageWindow', null) as Box | null;
    if (box && !this.sheet && [box.x, box.y, box.w, box.h].every(Number.isFinite)) this.place(box);
    this.drags(bar, (b, dx, dy) => ({ ...b, x: b.x + dx, y: b.y + dy }));
    this.drags(corner, (b, dx, dy) => ({ ...b, w: b.w + dx, h: b.h + dy }));
    window.addEventListener('message', this.onMessage);
    this.changed();
  }

  /** Puts it somewhere on the desk, all of it in view. */
  private place({ x, y, w, h }: Box): void {
    const { clientWidth, clientHeight } = this.host;
    w = Math.max(MIN.w, Math.min(w, clientWidth - 16));
    h = Math.max(MIN.h, Math.min(h, clientHeight - 16));
    x = Math.max(8, Math.min(x, clientWidth - w - 8));
    y = Math.max(8, Math.min(y, clientHeight - h - 8));
    const { style } = this.root!;
    style.right = 'auto';
    for (const [name, px] of Object.entries({ left: x, top: y, width: w, height: h }))
      style.setProperty(name, `${px}px`);
  }

  private drags(by: HTMLElement, move: (box: Box, dx: number, dy: number) => Box): void {
    by.addEventListener('pointerdown', (e) => {
      const root = this.root;
      if (!root || (e.target !== by && by.className === 'webw-bar') || this.sheet) return;
      const from: Box = { x: root.offsetLeft, y: root.offsetTop, w: root.offsetWidth, h: root.offsetHeight };
      by.setPointerCapture(e.pointerId);
      // Over the page, the frame would have the pointer.
      root.classList.add('moving');
      const drag = (ev: PointerEvent): void => this.place(move(from, ev.clientX - e.clientX, ev.clientY - e.clientY));
      by.addEventListener('pointermove', drag);
      by.addEventListener(
        'lostpointercapture',
        () => {
          by.removeEventListener('pointermove', drag);
          root.classList.remove('moving');
          writeJson('pageWindow', { x: root.offsetLeft, y: root.offsetTop, w: root.offsetWidth, h: root.offsetHeight });
        },
        { once: true },
      );
    });
  }

  private typed(): void {
    const to = this.address.value.trim();
    try {
      const url = new URL(/^https?:\/\//i.test(to) ? to : to.startsWith('/') ? to : `http://${to}`, HOME);
      this.go(url.href);
    } catch {
      this.address.value = shown(this.url);
    }
  }

  private say(text: string): void {
    this.says.textContent = text;
    this.says.hidden = !text;
    this.frame.hidden = !!text;
  }

  /** Goes to `url`, with what a form sends if it's from one. `keep`: Back comes back to where it was. */
  private go(url: string, visit: Partial<Visit> = {}, keep = true): void {
    if (keep && this.root && url !== this.url) this.been.push(this.url);
    this.url = url;
    this.address.value = shown(url);
    this.back.disabled = !this.been.length;
    const turn = ++this.turn;
    clearTimeout(this.timer);
    void this.load(url, visit, turn);
  }

  private async load(url: string, visit: Partial<Visit>, turn: number): Promise<void> {
    const left = (): boolean => turn !== this.turn;
    if (!isBoard(url)) return this.say(`Only the board is on this network, at ${BOARD_ADDRESS}`);
    let how: Partial<Visit> = visit;
    for (let tries = 0, hops = 0; ;) {
      const wait = this.notYet();
      if (wait) {
        this.say(wait);
        await this.pause(RETRY);
        if (left()) return;
        continue;
      }
      try {
        const answer = await this.ask(url, how);
        if (left()) return;
        const to = answer.headers.get('location');
        if (to && answer.status >= 300 && answer.status < 400 && hops++ < HOPS) {
          url = new URL(to, url).href;
          if (answer.status < 307) how = {};
          this.url = url;
          this.address.value = shown(url);
          if (!isBoard(url)) return this.say(`It sends you on to ${url}, which isn’t on this network`);
          continue;
        }
        return await this.show(answer, url, turn);
      } catch (e) {
        if (left()) return;
        const why = e instanceof NoAnswer ? e.why : 'silent';
        if (why === 'silent') return this.say('The board took the call but never answered');
        // It has started again, or isn't quite ready.
        if (why === 'refused' && ++tries > RETRIES)
          return this.say(`No program is taking calls at ${shown(new URL(url).host)}`);
        await this.pause(RETRY);
        if (left()) return;
      }
    }
  }

  /** Why the board can't be asked just now, or ''. */
  private notYet(): string {
    if (!this.sim.isOn) return 'The power is off';
    if (!this.sim.webOf(this.board)?.joined) return 'Waiting for the board to join the WiFi';
    return '';
  }

  private pause(ms: number): Promise<void> {
    return new Promise((done) => (this.timer = window.setTimeout(done, ms)));
  }

  private ask(url: string, { method = 'GET', body, type }: Partial<Visit>, headers = {}): Promise<WebAnswer> {
    const web = this.sim.webOf(this.board);
    if (!web) return Promise.reject(new NoAnswer('off'));
    const { pathname, search, port } = new URL(url);
    const cookie = this.cookieLine();
    return web
      .ask({
        method,
        path: pathname + search,
        port: Number(port) || 80,
        body,
        headers: { ...(type ? { 'Content-Type': type } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      })
      .then((answer) => {
        for (const line of answer.headers.get('set-cookie')?.split('\n') ?? []) this.setCookie(line);
        return answer;
      });
  }

  private cookieLine(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  private setCookie(line: string): void {
    const [pair, ...rest] = line.split(';');
    const [name, ...value] = pair.split('=');
    const over = rest.some(
      (r) => /^\s*max-age\s*=\s*(0|-)/i.test(r) || Date.parse(/^\s*expires\s*=(.*)/i.exec(r)?.[1] ?? '') < Date.now(),
    );
    if (over) this.cookies.delete(name.trim());
    else this.cookies.set(name.trim(), value.join('=').trim());
  }

  private async show(answer: WebAnswer, url: string, turn: number): Promise<void> {
    const theirs = this.theirs();
    this.whose.hidden = !theirs;
    this.name.textContent = theirs?.says ?? '';
    this.allow.hidden = true;
    if (!answer.body.length) return this.say(`It answered ${answer.status}, with nothing to show`);
    const sent = { type: answer.headers.get('content-type') ?? '', body: answer.body };
    const page = await boardPage(
      sent,
      url,
      this.cookieLine(),
      async (part) => {
        if (turn !== this.turn || !isBoard(part)) return null;
        const got = await this.ask(part, {}).catch(() => null);
        return got && got.status < 400
          ? { status: got.status, type: got.headers.get('content-type') ?? '', body: got.body }
          : null;
      },
      !theirs || theirs.key === this.allowed,
    );
    if (turn !== this.turn) return;
    this.say('');
    this.frame.srcdoc = page.html;
    this.root?.setAttribute('aria-label', page.title || 'Web page from the ESP32');
    const { next } = page;
    if (next) this.timer = window.setTimeout(() => this.go(next.to, {}, false), Math.max(0.25, next.after) * 1000);
  }

  private readonly onMessage = (e: MessageEvent<FromPage>): void => {
    if (e.source !== this.frame.contentWindow || !e.data || typeof e.data !== 'object') return;
    const m = e.data;
    if ('go' in m) this.go(String(m.go), { method: m.method, type: m.type, body: m.body }, !m.again);
    else if ('cookie' in m) this.setCookie(String(m.cookie));
    else if ('kept' in m) this.allow.hidden = false;
    else if ('fetch' in m) void this.fetchFor(m);
  };

  private async fetchFor({
    fetch: id,
    url,
    method,
    headers,
    body,
  }: Extract<FromPage, { fetch: number }>): Promise<void> {
    const page = this.frame.contentWindow;
    const reply = (more: Partial<FetchedForPage>): void => page?.postMessage({ fetched: id, ...more }, '*');
    if (!isBoard(url)) return reply({});
    try {
      const { status, headers: got, body: bytes } = await this.ask(url, { method: String(method), body }, headers);
      const plain = [...got].filter(
        ([name]) => !['set-cookie', 'transfer-encoding', 'content-encoding'].includes(name),
      );
      reply({ status, headers: plain, body: bytes });
    } catch {
      reply({});
    }
  }
}

/** How board `id` is doing on its WiFi. */
export const wifiSays = (sim: Simulation, id: Id): string =>
  sim.webOf(id)?.joined ? `On ${ESP32_WIFI.ssid}, at ${BOARD_ADDRESS}` : 'Not on a network';

const isBoard = (url: string): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'http:' && hostname === BOARD_ADDRESS;
  } catch {
    return false;
  }
};
/** An address as browsers write it. */
const shown = (url: string): string => url.replace(/^http:\/\//, '').replace(/^([^/]+)\/$/, '$1');

function button(name: Parameters<typeof icon>[0], label: string): HTMLButtonElement {
  const b = el('button');
  b.append(icon(name));
  b.dataset.tip = label;
  b.setAttribute('aria-label', label);
  return b;
}
