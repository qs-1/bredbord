// A page a board has served, made to work in a frame here. The frame is shut off from Bredbord and has no way to the
// board, so what the page wants from it, a link, a form, a picture or a fetch(), is asked for by the window round it
// (page-window.ts): the pictures, styles and scripts before it's shown, and the rest by message as it runs.

/** What the frame sends up: somewhere to go, something to fetch, or a cookie. */
export type FromPage =
  | { go: string; method?: string; type?: string; body?: Uint8Array; again?: boolean }
  | { fetch: number; url: string; method: string; headers: Record<string, string>; body?: Uint8Array }
  | { cookie: string }
  /** Something from the web that it asked for was kept out. */
  | { kept: 'out' };
export interface FetchedForPage {
  fetched: number;
  status?: number;
  headers?: [string, string][];
  body?: Uint8Array;
}

export interface BoardPage {
  html: string;
  title: string;
  /** Where it asks to go on to by itself, and after how many seconds. */
  next?: { after: number; to: string };
}

type Get = (url: string) => Promise<{ status: number; type: string; body: Uint8Array } | null>;

/**
 * What the frame may use: its own content, and with `web` also scripts, styles and pictures from the web, as a real
 * page's would. Without, nothing that's typed into it can be sent anywhere in a picture's address.
 */
export const policyFor = (web: boolean): string => {
  const from = web ? ' https:' : '';
  return (
    `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:${from}; ` +
    `style-src 'unsafe-inline' data:${from}; img-src data: blob:${from}; font-src data:${from}; ` +
    `media-src data: blob:${from}; form-action 'none'; base-uri 'self'`
  );
};

/**
 * `code` with the page's address made ours: `location` can't be replaced in a browser, and programs' pages go places by
 * it. Only the name itself, not where it's a word in some text or a comment, nor a property or a key.
 */
export function withLocation(code: string): string {
  const NAME = /(?:(?:window|document|self|top|parent|globalThis)\s*\.\s*)?location(?![\w$])(?!\s*:(?!:))/y;
  let out = '';
  let i = 0;
  // How deep in braces, for each `${ }` it's inside of.
  const nested: number[] = [];
  const text = (from: number, end: string): number => {
    let j = from;
    while (j < code.length && code[j] !== end) {
      if (code[j] === '\\') j++;
      else if (end === '`' && code[j] === '$' && code[j + 1] === '{') {
        nested.push(0);
        return j + 2;
      } else if (end !== '`' && code[j] === '\n') break;
      j++;
    }
    return Math.min(code.length, j + 1);
  };
  while (i < code.length) {
    const c = code[i];
    let to = i + 1;
    if (c === '"' || c === "'" || c === '`') to = text(i + 1, c);
    else if (c === '/' && code[i + 1] === '/') to = (code.indexOf('\n', i) + 1 || code.length + 1) - 1;
    else if (c === '/' && code[i + 1] === '*') to = (code.indexOf('*/', i + 2) + 1 || code.length - 1) + 1;
    else if (c === '{' && nested.length) nested[nested.length - 1]++;
    else if (c === '}' && nested.length && nested[nested.length - 1]-- === 0) {
      nested.pop();
      to = text(i + 1, '`');
    } else if (/[\w$]/.test(c)) {
      NAME.lastIndex = i;
      const name = NAME.exec(code);
      const before = /(?:\.|\b(?:var|let|const|function|class))\s*$/.test(code.slice(Math.max(0, i - 12), i));
      if (name && !before) {
        out += '__board.location';
        i += name[0].length;
        continue;
      }
      while (to < code.length && /[\w$]/.test(code[to])) to++;
    }
    out += code.slice(i, to);
    i = to;
  }
  return out;
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
function dataUrl(type: string, bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:${type || 'application/octet-stream'};base64,${btoa(binary)}`;
}
/** Text for inside an element whose end it mustn't have in it. */
const inside = (code: string, tag: string): string => code.replaceAll(new RegExp(`</(${tag})`, 'gi'), '<\\/$1');

/**
 * What the board sent at `url`, as a page. `get` gets what's on the board that it has in it, and null for the rest. `web`:
 * it may have things from the web in it.
 */
export async function boardPage(
  sent: { type: string; body: Uint8Array },
  url: string,
  cookies: string,
  get: Get,
  web = true,
): Promise<BoardPage> {
  const type = sent.type.split(';')[0].trim().toLowerCase();
  const plain = new DOMParser().parseFromString('<!doctype html><body></body>', 'text/html');
  if (type.startsWith('image/') && type !== 'image/svg+xml') {
    const img = plain.createElement('img');
    img.src = dataUrl(type, sent.body);
    plain.body.append(img);
    return { html: plain.documentElement.outerHTML, title: '' };
  }
  if (type && type !== 'text/html' && type !== 'application/xhtml+xml') {
    const pre = plain.createElement('pre');
    pre.style.whiteSpace = 'pre-wrap';
    pre.textContent = text(sent.body);
    plain.body.append(pre);
    return { html: plain.documentElement.outerHTML, title: '' };
  }

  const doc = new DOMParser().parseFromString(text(sent.body), 'text/html');
  const quirks = doc.compatMode === 'BackCompat';
  const at = (to: string): string => {
    try {
      return new URL(to, url).href;
    } catch {
      return '';
    }
  };
  let next: BoardPage['next'];
  for (const meta of doc.querySelectorAll('meta[http-equiv]')) {
    const what = meta.getAttribute('http-equiv')!.toLowerCase();
    if (what === 'refresh') {
      const [, after, to] =
        /^\s*([\d.]+)\s*(?:[;,]\s*(?:url\s*=)?\s*['"]?([^'"]*))?/i.exec(meta.getAttribute('content') ?? '') ?? [];
      if (after) next = { after: Number(after), to: at(to || url) };
    }
    if (what === 'refresh' || what === 'content-security-policy') meta.remove();
  }
  // (Those last few would tell another site's address something, and no policy stops them.)
  const ahead = web ? '' : ', link[rel~=dns-prefetch], link[rel~=preconnect], link[rel~=prefetch]';
  for (const icon of doc.querySelectorAll(`link[rel~=icon], link[rel=manifest], base${ahead}`)) icon.remove();

  // One after another, as the board answers one at a time.
  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~=stylesheet][href]')) {
    const got = await get(at(link.getAttribute('href')!));
    if (!got) continue;
    const style = doc.createElement('style');
    if (link.media) style.media = link.media;
    style.textContent = inside(text(got.body), 'style');
    link.replaceWith(style);
  }
  for (const el of doc.querySelectorAll('img[src], source[src], audio[src], video[src], input[type=image][src]')) {
    const got = await get(at(el.getAttribute('src')!));
    if (got) el.setAttribute('src', dataUrl(got.type, got.body));
  }
  const last: Element[] = [];
  for (const script of doc.querySelectorAll('script')) {
    if (script.type && !/javascript|module|babel/.test(script.type)) continue;
    const src = script.getAttribute('src');
    if (src !== null) {
      const got = await get(at(src));
      if (!got) continue;
      script.removeAttribute('src');
      script.textContent = text(got.body);
      // One of its own file can wait for the page; written into it, it can't.
      if (script.defer || script.async) last.push(script);
    }
    script.textContent = inside(withLocation(script.textContent ?? ''), 'script');
  }
  doc.body?.append(...last);
  for (const el of doc.querySelectorAll('*'))
    for (const { name, value } of [...el.attributes]) {
      if (name.startsWith('on')) el.setAttribute(name, withLocation(value));
      else if (name === 'href' && /^\s*javascript:/i.test(value))
        el.setAttribute(name, `javascript:${withLocation(value.replace(/^\s*javascript:/i, ''))}`);
    }

  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = policyFor(web);
  const shim = doc.createElement('script');
  shim.textContent = inside(
    `(${inTheFrame.toString()})(${JSON.stringify(url)}, ${JSON.stringify(cookies)}, ${web})`,
    'script',
  );
  const base = doc.createElement('base');
  base.href = url;
  doc.head.prepend(policy, base, shim);
  return {
    html: `${quirks ? '' : '<!doctype html>'}${doc.documentElement.outerHTML}`,
    title: doc.title,
    ...(next ? { next } : {}),
  };
}

/**
 * Runs in the frame before anything of the page's: gives it the address it thinks it's at, and sends what it asks the
 * board for up to the window. It goes there as text, so nothing out here can be used in it.
 */
function inTheFrame(url: string, cookies: string, web: boolean): void {
  type Any = any;
  const w = window as Any;
  const here = new URL(url);
  const NativeRequest = Request;
  const up = (message: Any): void => parent.postMessage(message, '*');
  const go = (to: string, more: Any = {}): void => up({ go: new URL(to, here).href, ...more });
  if (!web) {
    // A call to another computer isn't something a policy covers.
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) delete w[name];
    let told = false;
    document.addEventListener('securitypolicyviolation', (e) => {
      if (told || !/^https?:/.test(e.blockedURI)) return;
      told = true;
      up({ kept: 'out' });
    });
  }
  const toHash = (hash: string): void => {
    here.hash = hash;
    const id = decodeURIComponent(here.hash.slice(1));
    if (id) (document.getElementById(id) ?? document.getElementsByName(id)[0])?.scrollIntoView();
    else scrollTo(0, 0);
    dispatchEvent(new Event('hashchange'));
  };
  const visit = (to: string): void => {
    const next = new URL(to, here);
    if (next.hash && next.href.split('#')[0] === here.href.split('#')[0]) toHash(next.hash);
    else go(to);
  };

  const location = {
    assign: visit,
    replace: visit,
    reload: () => go(here.href, { again: true }),
    toString: () => here.href,
  };
  for (const name of ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin'] as const)
    Object.defineProperty(location, name, {
      get: () => here[name],
      set: (value: string) => {
        if (name === 'href') return visit(value);
        const next = new URL(here);
        if (name !== 'origin') next[name] = value;
        visit(next.href);
      },
    });
  w.__board = Object.defineProperty({}, 'location', { get: () => location, set: (to) => visit(String(to)) });

  const store = (): Any => {
    const kept = new Map<string, string>();
    return {
      getItem: (k: string) => kept.get(String(k)) ?? null,
      setItem: (k: string, v: string) => void kept.set(String(k), String(v)),
      removeItem: (k: string) => void kept.delete(String(k)),
      clear: () => kept.clear(),
      key: (i: number) => [...kept.keys()][i] ?? null,
      get length() {
        return kept.size;
      },
    };
  };
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(w, name, { value: store() });
  Object.defineProperty(document, 'cookie', {
    get: () => cookies,
    set: (line: string) => {
      const [name] = String(line).split('=');
      const pair = String(line).split(';')[0].trim();
      const others = cookies.split('; ').filter((c) => c && c.split('=')[0] !== name.trim());
      cookies = [...others, pair].join('; ');
      up({ cookie: String(line) });
    },
  });

  addEventListener('click', (e) => {
    const link = (e.target as Element | null)?.closest?.('a[href], area[href]');
    if (e.defaultPrevented || !link) return;
    const to = link.getAttribute('href')!;
    if (/^\s*javascript:/i.test(to)) return;
    e.preventDefault();
    visit(to);
  });
  const submit = async (form: HTMLFormElement, by: HTMLElement | null): Promise<void> => {
    const from = (name: string): string => by?.getAttribute(`form${name}`) ?? form.getAttribute(name) ?? '';
    const data = new FormData(form, by);
    const to = new URL(from('action') || here.href, here);
    const method = from('method').toUpperCase() === 'POST' ? 'POST' : 'GET';
    const fields = new URLSearchParams([...data].map(([k, v]) => [k, typeof v === 'string' ? v : v.name]));
    if (method === 'GET') {
      to.search = fields.toString();
      return go(to.href);
    }
    const request = new NativeRequest('https://board.invalid/', {
      method,
      body: from('enctype').toLowerCase() === 'multipart/form-data' ? data : fields,
    });
    const body = new Uint8Array(await request.arrayBuffer());
    go(to.href, { method, type: request.headers.get('content-type') ?? '', body });
  };
  addEventListener('submit', (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    void submit(e.target as HTMLFormElement, e.submitter);
  });
  HTMLFormElement.prototype.submit = function () {
    void submit(this, null);
  };

  const waiting = new Map<number, (answer: Any) => void>();
  let asked = 0;
  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data || typeof e.data.fetched !== 'number') return;
    waiting.get(e.data.fetched)?.(e.data);
    waiting.delete(e.data.fetched);
  });
  const ask = async (to: string, options: Any): Promise<Response> => {
    const method = String(options.method ?? 'GET').toUpperCase();
    const none = method === 'GET' || method === 'HEAD';
    const request = new NativeRequest('https://board.invalid/', {
      method,
      headers: options.headers,
      ...(none ? {} : { body: options.body }),
    });
    const id = ++asked;
    const answered = new Promise<Any>((done) => waiting.set(id, done));
    const body = none ? undefined : new Uint8Array(await request.arrayBuffer());
    up({ fetch: id, url: new URL(to, here).href, method, headers: Object.fromEntries(request.headers), body });
    const a = await answered;
    if (!a.status) throw new TypeError('Failed to fetch');
    const response = new Response([204, 304].includes(a.status) ? null : a.body, {
      status: a.status,
      headers: a.headers,
    });
    Object.defineProperty(response, 'url', { value: new URL(to, here).href });
    return response;
  };
  w.fetch = (to: Any, options: Any = {}) => {
    const from = to instanceof NativeRequest ? to : null;
    return ask(
      from ? from.url : String(to),
      from ? { method: from.method, headers: from.headers, ...options } : options,
    );
  };

  const STATES = { UNSENT: 0, OPENED: 1, HEADERS_RECEIVED: 2, LOADING: 3, DONE: 4 };
  w.XMLHttpRequest = class extends EventTarget {
    readyState = 0;
    status = 0;
    statusText = '';
    responseText = '';
    responseType = '';
    response: Any = '';
    responseURL = '';
    timeout = 0;
    withCredentials = false;
    upload = new EventTarget();
    private how = { method: 'GET', to: '', headers: {} as Record<string, string> };
    private back: Headers | null = null;
    private turn = 0;
    open(method: string, to: string): void {
      this.how = { method, to: String(to), headers: {} };
      this.turn++;
      this.state(1);
    }
    setRequestHeader(name: string, value: string): void {
      this.how.headers[name] = value;
    }
    overrideMimeType(): void {}
    getResponseHeader(name: string): string | null {
      return this.back?.get(name) ?? null;
    }
    getAllResponseHeaders(): string {
      return [...(this.back ?? [])].map(([k, v]) => `${k}: ${v}\r\n`).join('');
    }
    abort(): void {
      this.turn++;
    }
    private state(n: number): void {
      this.readyState = n;
      this.tell('readystatechange');
    }
    private tell(name: string): void {
      const e = new ProgressEvent(name);
      (this as Any)[`on${name}`]?.call(this, e);
      this.dispatchEvent(e);
    }
    send(body?: Any): void {
      const turn = this.turn;
      const { method, to, headers } = this.how;
      if (this.timeout)
        setTimeout(() => {
          if (turn !== this.turn || this.readyState === 4) return;
          this.turn++;
          this.state(4);
          this.tell('timeout');
          this.tell('loadend');
        }, this.timeout);
      ask(to, { method, headers, body }).then(
        async (r) => {
          const bytes = await r.arrayBuffer();
          if (turn !== this.turn) return;
          this.back = r.headers;
          [this.status, this.statusText, this.responseURL] = [r.status, r.statusText, r.url];
          const words = new TextDecoder().decode(bytes);
          const kind = this.responseType;
          if (kind === 'arraybuffer') this.response = bytes;
          else if (kind === 'blob') this.response = new Blob([bytes], { type: r.headers.get('content-type') ?? '' });
          else if (kind === 'json') {
            try {
              this.response = JSON.parse(words);
            } catch {
              this.response = null;
            }
          } else this.response = this.responseText = words;
          this.state(2);
          this.state(3);
          this.state(4);
          this.tell('load');
          this.tell('loadend');
        },
        () => {
          if (turn !== this.turn) return;
          this.state(4);
          this.tell('error');
          this.tell('loadend');
        },
      );
    }
  };
  Object.assign(w.XMLHttpRequest, STATES);
  Object.assign(w.XMLHttpRequest.prototype, STATES);
}
