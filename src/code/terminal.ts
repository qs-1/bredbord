// The terminal at the end of a serial line, as it's seen in the Code panel: what the computer sends, with the cursor
// where the next letter goes, and every key going to the computer. What the codes it's sent mean is in the engine
// (engine/terminal.ts); this shows the letters that come of them.

import { select } from '../ui/card';
import { el, setText } from '../ui/dom';
import type { CodeRequest, TerminalState } from './protocol';

/** What the keys that aren't letters send. */
const KEYS: Readonly<Record<string, string>> = {
  Enter: '\r',
  Backspace: '\b',
  Tab: '\t',
  Escape: '\x1b',
  Delete: '\x7f',
  ArrowUp: '\x1b[A',
  ArrowDown: '\x1b[B',
  ArrowRight: '\x1b[C',
  ArrowLeft: '\x1b[D',
  Home: '\x1b[H',
  End: '\x1b[F',
};
/** What a phone's keyboard hasn't got. */
const TOUCH_KEYS: readonly (readonly [string, string])[] = [
  ['Esc', KEYS.Escape],
  ['Tab', KEYS.Tab],
  ['Ctrl-C', '\x03'],
  ['↑', KEYS.ArrowUp],
  ['↓', KEYS.ArrowDown],
  ['←', KEYS.ArrowLeft],
  ['→', KEYS.ArrowRight],
];
/** Always in the box that's typed in, so a phone's keyboard has something to rub out. */
const REST = '  ';

/** What was typed to make `now` of `was`: a backspace for each letter that's gone, and those that came. */
export function typed(was: string, now: string): string {
  let same = 0;
  while (same < was.length && was[same] === now[same]) same++;
  return '\b'.repeat(was.length - same) + now.slice(same);
}

/** Typed or pasted text as a keyboard would send it: Enter for a new line, and nothing it hasn't got a key for. */
export const asKeys = (text: string): string =>
  text
    .replace(/\r\n?|\n/g, '\r')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^\x00-\x7f]/g, '');

export class TerminalView {
  readonly root = el('div', 'code-term');
  private readonly bauds = el('div', 'term-baud');
  private readonly trouble = el('div', 'term-bad');
  private readonly screen = el('div', 'term-screen');
  private readonly page = el('pre');
  private readonly before = document.createTextNode('');
  private readonly cursor = el('span', 'term-cursor');
  private readonly after = document.createTextNode('');
  private readonly off = el('p', 'term-off', 'Turn the power on to use it');
  /** Where typing goes, unseen: a phone brings its keyboard up for it, and what's pasted lands in it. */
  private readonly box = el('textarea');
  private readonly keys = el('div', 'term-keys');
  private had = REST;
  private speeds = '';

  constructor(
    private readonly send: (request: CodeRequest) => void,
    touch: boolean,
  ) {
    const head = el('div', 'code-serial-head');
    const clear = el('button', 'term-clear', 'Clear');
    clear.addEventListener('click', () => {
      send({ do: 'clear' });
      this.focus();
    });
    head.append(el('h2', '', 'Terminal'), this.bauds, clear);
    this.trouble.setAttribute('role', 'status');

    const { box, screen } = this;
    box.setAttribute('aria-label', 'Terminal');
    box.autocapitalize = 'off';
    box.autocomplete = 'off';
    box.setAttribute('autocorrect', 'off');
    box.spellcheck = false;
    box.rows = 1;
    box.value = REST;
    this.page.append(this.before, this.cursor, this.after);
    screen.tabIndex = -1;
    screen.append(this.page, this.off, box);
    this.root.append(head, this.trouble, screen, this.keys);

    for (const [name, sends] of touch ? TOUCH_KEYS : []) {
      const b = el('button', '', name);
      b.tabIndex = -1;
      // The keyboard stays up.
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => this.type(sends));
      this.keys.append(b);
    }
    this.keys.hidden = !touch;

    screen.addEventListener('keydown', (e) => this.key(e));
    // A click puts the keyboard here; dragging over the text picks it out to copy.
    screen.addEventListener('mouseup', () => {
      if (!this.picked()) this.focus();
    });
    box.addEventListener('input', () => {
      const keys = asKeys(typed(this.had, box.value));
      this.had = box.value;
      if (keys) this.type(keys);
      if (!box.value.startsWith(REST) || box.value.length > 200 || /[\r\n]/.test(box.value)) this.rest();
    });
    box.addEventListener('compositionend', () => this.rest());
    box.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain');
      if (text) this.type(asKeys(text));
    });
  }

  focus(): void {
    if (this.off.hidden) this.box.focus({ preventScroll: true });
  }

  show(state: TerminalState): void {
    const { baud, bauds, screen, trouble } = state;
    const speeds = `${baud}|${bauds.join()}`;
    if (speeds !== this.speeds) {
      this.speeds = speeds;
      const all = bauds.includes(baud) ? bauds : [...bauds, baud].sort((a, b) => a - b);
      this.bauds.replaceChildren(
        bauds.length
          ? select(
              all.map((b) => [b, `${b} baud`] as const),
              baud,
              (b) => this.send({ do: 'baud', baud: b }),
              'Speed',
            )
          : `${baud} baud`,
      );
    }
    setText(this.trouble, trouble);
    this.trouble.hidden = !trouble;
    this.page.hidden = !screen;
    this.off.hidden = !!screen;
    this.root.classList.toggle('off', !screen);
    if (!screen) {
      this.before.data = this.after.data = '';
      return;
    }
    const { text, cursor } = screen;
    const [before, on, after] = [text.slice(0, cursor), text[cursor] ?? ' ', text.slice(cursor + 1)];
    if (before === this.before.data && after === this.after.data && on === this.cursor.textContent) return;
    const box = this.screen;
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    this.before.data = before;
    setText(this.cursor, on);
    this.after.data = after;
    if (atEnd) box.scrollTop = box.scrollHeight;
  }

  private type(text: string): void {
    // What's typed is looked at where it comes out.
    this.screen.scrollTop = this.screen.scrollHeight;
    this.send({ do: 'keys', text });
  }

  private rest(): void {
    this.box.value = this.had = REST;
  }

  /** Some of the text is picked out. */
  private picked(): boolean {
    const now = getSelection();
    return !!now && !now.isCollapsed && this.page.contains(now.anchorNode);
  }

  private key(e: KeyboardEvent): void {
    if (e.isComposing || e.metaKey) return;
    // The app's own keys are for the desk, not for here.
    e.stopPropagation();
    const letter = e.key.length === 1 ? e.key.toLowerCase() : '';
    if (e.ctrlKey && !e.altKey) {
      // Copying and pasting are the browser's to do; Ctrl-C with nothing picked out is the computer's.
      if (letter === 'v' || (letter === 'c' && (e.shiftKey || this.picked()))) return;
      if (letter >= 'a' && letter <= 'z') {
        e.preventDefault();
        this.type(String.fromCharCode(letter.charCodeAt(0) & 31));
      }
      return;
    }
    if (letter) return this.focus();
    const sends = KEYS[e.key];
    if (!sends || e.altKey) return;
    e.preventDefault();
    this.rest();
    this.type(sends);
  }
}
