// What looks like a password or a key in the code of a circuit, to ask about before it's shared: whoever opens the
// circuit can read its programs. The app has a copy of this file (scripts/build-embed.mjs), so it imports nothing.

export interface Secret {
  /** The part whose program it's in. */
  part: string;
  /** Which part that is: 'esp32'. */
  def: string;
  /** The line it's on, from 1. */
  line: number;
  what: 'password' | 'key';
}

/** Keys that are known by how they begin or are put together, whatever they're called. */
const KEYS =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bAIza[\w-]{35}|\bAKIA[A-Z0-9]{16}\b|\bgh[pousr]_\w{36}|\bgithub_pat_\w{40}|\bsk-[\w-]{20}|\bxox[abprs]-[\w-]{10}|(?<!\d)\d{8,10}:[\w-]{35}(?![\w-])/;
/** A name given some text: password = "…", {"api_key": "…"}, #define WIFI_PASS "…", char pass[] = "…". */
const GIVEN = /([A-Za-z_]\w*)["']?\s*(?:\[\s*\d*\s*\]\s*)?(?::?=|:|\s)\s*(?:[bru]|F\()?\s*(["'])(.*?)\2/g;
/** Two texts for getting on a network: WiFi.begin("name", "password"), wlan.connect('name', 'password'). */
const JOINS = /\b(?:connect|begin|addAP|softAP)\s*\(\s*[bru]?(["'])[^"']*\1\s*,\s*[bru]?(["'])(.*?)\2/g;

const PASSWORD = new Set(['password', 'passwd', 'passphrase', 'pass', 'pwd', 'psk', 'pw']);
const KEY = new Set(['token', 'secret', 'apikey', 'appkey', 'authkey']);
const KEY_OF = new Set(['api', 'app', 'access', 'auth', 'private', 'secret', 'write', 'read']);

/** Put there for somebody to fill in, or the desk's own network's. */
const NOT_ONE =
  /^(?:.*(?:your|my)[\s_-]*(?:wi-?fi|network|net|router|pass|api|key|token|secret|auth|ssid).*|(?:.*[\s_-])?(?:password|passphrase|here)|changeme|change[\s_-]me|breadboard|12345678|(.)\1*|<.*>|\{.*\}|%.*%|\[.*\])$/i;
/** A WiFi password has 8 characters at least, and keys are longer. */
const isPassword = (text: string): boolean => text.length >= 8 && !NOT_ONE.test(text);
const isKey = (text: string): boolean => text.length >= 12 && !/\s/.test(text) && !NOT_ONE.test(text);

function kindOf(name: string): Secret['what'] | null {
  const words = name
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split('_');
  if (words.some((w) => PASSWORD.has(w) || /passw(?:or)?d$/.test(w))) return 'password';
  if (words.some((w, i) => KEY.has(w) || (w === 'key' && KEY_OF.has(words[i - 1])))) return 'key';
  return null;
}

/** What one line of code seems to have in it. */
export function secretIn(code: string): Secret['what'] | null {
  // The patterns above are for lines somebody typed: runs of spaces or a file all on one line would take them long.
  const line = code.slice(0, 1000).replace(/\s+/g, ' ');
  if (KEYS.test(line)) return 'key';
  for (const [, , , text] of line.matchAll(JOINS)) if (isPassword(text)) return 'password';
  for (const [, name, , text] of line.matchAll(GIVEN)) {
    const kind = kindOf(name);
    if (kind === 'password' ? isPassword(text) : kind && isKey(text)) return kind;
  }
  return null;
}

/** A saved program, or '' for something that isn't text. */
function textOf(base64: unknown): string {
  if (typeof base64 !== 'string' || base64.length > 400_000) return '';
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  } catch {
    return '';
  }
}

/** The passwords and keys there seem to be in the programs of `doc`, a circuit as it's saved, the first of each part. */
export function secretsIn(doc: unknown): Secret[] {
  const { parts } = (doc ?? {}) as { parts?: unknown };
  const found: Secret[] = [];
  for (const p of Array.isArray(parts) ? parts : []) {
    if (!p || typeof p !== 'object') continue;
    // As it was last typed, and as it's on the part: that can be older.
    for (const code of [p.source, textOf(p.data)]) {
      if (typeof code !== 'string' || !code) continue;
      const lines = code.split('\n');
      const at = lines.findIndex((line) => secretIn(line));
      if (at < 0) continue;
      found.push({ part: String(p.id), def: String(p.def), line: at + 1, what: secretIn(lines[at])! });
      break;
    }
  }
  return found;
}

/** What's asked before a circuit with `found` in it is shared. `nameOf` gives a part its name. */
export function aboutSecrets(found: readonly Secret[], nameOf: (def: string) => string): string {
  const where = found.map((s) => `a ${s.what} on line ${s.line} of the ${nameOf(s.def)}’s code`);
  const all = where.length > 1 ? `${where.slice(0, -1).join(', ')} and ${where.at(-1)}` : where[0];
  return `There seems to be ${all}. Whoever opens the circuit can read it.`;
}
