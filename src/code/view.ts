// The Code editor as it's seen: the panel on the desktop and the whole page in the phone app (which shows
// it in a web view, embed/code.html). It shows what a CodeSession tells it and sends back what's done.

import './code.css';
import { SERIAL_KEEP, SOURCE_MAX } from '../engine/circuit';
import { select } from '../ui/card';
import { el, setText } from '../ui/dom';
import { icon, type PixelIcon } from '../ui/px';
import { Editor } from './editor';
import { SerialGraph } from './graph';
import { LANGUAGES } from './languages';
import type { Language } from './language';
import type { Choice, CodeRequest, CodeState } from './protocol';
import { TerminalView } from './terminal';
import { THEMES, themeOf } from './themes';

export interface CodeViewOptions {
  send(request: CodeRequest): void;
  /** The theme last chosen, by its id. */
  theme: string | null;
  onTheme(id: string): void;
  /** Adds a bar with the part to choose and a way to close it; the phone app has its own. */
  onClose?: () => void;
  /** Adds a button to that bar for the whole screen. */
  onFull?: (full: boolean) => void;
  /** What's around the page keeps it clear of the phone's keyboard (the phone app does). */
  keyboardKept?: boolean;
}

/** A file's bytes as base64. */
const toBase64 = (file: File): Promise<string> =>
  new Promise((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(file);
  });

export class CodeView {
  private readonly parts = el('div', 'code-part');
  private readonly tools = el('div', 'code-tools');
  private readonly language = el('div', 'code-lang');
  private readonly editing = el('div', 'code-icons');
  private readonly undoing = [
    this.tool('undo', 'Undo', () => this.editor.undo()),
    this.tool('redo', 'Redo', () => this.editor.redo()),
  ];
  private readonly examples = el('div', 'code-examples');
  private readonly act = el('button', 'code-act');
  private readonly full = this.tool('expand', 'Full screen', () => this.setFull(!this.isFull));
  private isFull = false;
  private readonly menu = el('div', 'code-menu');
  private readonly code = el('div', 'code-text');
  private readonly program = el('div', 'code-program');
  private readonly serialBox = el('div', 'code-serial');
  private readonly printed = el('pre');
  private readonly graph = new SerialGraph();
  /** The serial monitor as text or as a graph. */
  private readonly as = { text: el('button', '', 'Text'), graph: el('button', '', 'Graph') };
  private graphed = false;
  private readonly typing = el('input');
  private readonly terminal: TerminalView;
  private readonly status = el('div', 'code-status');
  private readonly keys = el('div', 'code-keys');
  private readonly picker = el('input');
  private readonly editor: Editor;

  private state: CodeState | null = null;
  /** What the panel round the code was last built for. */
  private shape = '';
  /** Which circuit's part is in the editor. */
  private loaded = '';
  private lang: Language | null = null;
  /** The last code sent, and the last that came. */
  private seq = 0;
  private source = '';
  /** Write was asked for: if the code can't be written, the cursor goes to why. */
  private writing = false;
  private note = '';
  /** The last thing said; what was said before this view was made isn't said again. */
  private noted = -1;
  private noteTimer = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly options: CodeViewOptions,
  ) {
    root.classList.add('code-view');
    const touch = matchMedia('(pointer: coarse)').matches;
    root.classList.toggle('touch', touch);

    if (options.onClose) {
      const head = el('div', 'code-head');
      head.append(this.parts, ...(options.onFull ? [this.full] : []), this.tool('close', 'Close', options.onClose));
      root.append(head);
    }

    const more = this.tool('more', 'More', () => this.toggleMenu(this.editing, () => this.moreItems()));
    more.setAttribute('aria-haspopup', 'menu');
    this.editing.append(
      ...this.undoing,
      this.tool('search', 'Find', () => this.editor.find()),
      more,
    );
    const examples = el('button', 'code-examples-b', 'Examples');
    examples.setAttribute('aria-haspopup', 'menu');
    examples.append(icon('chev', true));
    examples.addEventListener('click', () => this.toggleMenu(this.examples, () => this.exampleItems()));
    this.examples.append(examples);
    this.menu.hidden = true;
    this.menu.setAttribute('role', 'menu');
    this.act.addEventListener('click', () => (this.state?.editor ? this.write() : this.pickFile()));
    this.tools.append(this.language, this.examples, this.editing, this.act);

    this.picker.type = 'file';
    this.picker.hidden = true;
    this.picker.addEventListener('change', () => {
      const file = this.picker.files?.[0];
      this.picker.value = '';
      if (file) void toBase64(file).then((data) => options.send({ do: 'file', name: file.name, data }));
    });

    this.typing.setAttribute('aria-label', 'Send');
    this.typing.placeholder = 'Send';
    this.typing.enterKeyHint = 'send';
    this.typing.autocapitalize = 'off';
    this.typing.autocomplete = 'off';
    this.typing.spellcheck = false;
    this.typing.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !this.typing.value) return;
      options.send({ do: 'serial', text: `${this.typing.value}\n` });
      this.typing.value = '';
    });
    const head = el('div', 'code-serial-head');
    const views = el('div', 'code-as');
    views.append(this.as.text, this.as.graph);
    head.append(el('h2', '', 'Serial monitor'), views);
    this.as.text.addEventListener('click', () => this.showAs(false));
    this.as.graph.addEventListener('click', () => this.showAs(true));
    this.serialBox.append(head, this.printed, this.graph.root, this.typing);
    this.showAs(false);
    this.terminal = new TerminalView(options.send, touch);
    root.append(
      this.tools,
      this.code,
      this.program,
      this.serialBox,
      this.status,
      this.terminal.root,
      this.keys,
      this.picker,
    );
    this.editor = new Editor(
      this.code,
      SOURCE_MAX,
      {
        changed: (text) => this.changed(text),
        write: () => this.write(),
        full: () => this.say(`Code can’t be longer than ${SOURCE_MAX.toLocaleString('en')} characters`),
      },
      touch,
    );

    // A press on a button mustn't take the cursor out of the code: that would put the phone's keyboard away.
    for (const bar of [this.tools, this.keys]) bar.addEventListener('mousedown', (e) => e.preventDefault());
    // Nor a tap on the serial monitor or a problem, on a phone, unless it's in the box to type in.
    if (touch)
      for (const row of [this.serialBox, this.status])
        row.addEventListener('mousedown', (e) => {
          if (e.target !== this.typing) e.preventDefault();
        });
    document.addEventListener('pointerdown', (e) => {
      if (!this.menu.hidden && !this.menu.parentElement?.contains(e.target as Node)) this.menu.hidden = true;
    });
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.menu.hidden) return;
      this.menu.hidden = true;
      e.stopPropagation();
    });
    this.setTheme(options.theme);
    if (!options.keyboardKept) this.stayOverKeyboard();
  }

  setTheme(id: string | null): void {
    const theme = themeOf(id);
    for (const [name, color] of Object.entries(theme.colors)) this.root.style.setProperty(`--code-${name}`, color);
    this.code.style.colorScheme = theme.dark ? 'dark' : 'light';
    this.root.dataset.theme = theme.id;
  }

  setFull(full: boolean): void {
    if (full === this.isFull) return;
    this.isFull = full;
    const label = full ? 'Leave full screen' : 'Full screen';
    this.full.setAttribute('aria-label', label);
    this.full.title = label;
    this.full.replaceChildren(icon(full ? 'shrink' : 'expand'));
    this.options.onFull?.(full);
  }

  show(state: CodeState): void {
    this.state = state;
    const { editor, choices, file, facts, parts, part } = state;
    const shape = JSON.stringify([
      parts,
      part,
      editor && [editor.language, editor.action],
      choices,
      file,
      facts,
      state.missing,
    ]);
    if (shape !== this.shape) {
      this.shape = shape;
      this.build(state);
    }
    if (editor) this.showCode(state, editor);
    else this.loaded = '';
    this.showSerial(state.serial);
    this.terminal.root.hidden = !state.terminal;
    if (state.terminal) this.terminal.show(state.terminal);
    if (this.noted >= 0 && state.note.n !== this.noted) this.say(state.note.text);
    this.noted = state.note.n;
    this.showStatus();
  }

  /** Puts the cursor in the code or the terminal, where a keyboard is at hand anyway. */
  focus(): void {
    if (this.root.classList.contains('touch')) return;
    if (this.state?.editor) this.editor.view.focus();
    else if (this.state?.terminal) this.terminal.focus();
  }

  // ---- what's round the code ----

  private tool(name: PixelIcon, label: string, run: () => void): HTMLButtonElement {
    const b = el('button', 'code-ib');
    b.setAttribute('aria-label', label);
    b.title = label;
    b.append(icon(name));
    b.addEventListener('click', run);
    return b;
  }

  private build(state: CodeState): void {
    const { editor, choices, file, facts, parts, part } = state;
    this.lang = editor ? LANGUAGES[editor.language] : null;
    this.parts.replaceChildren(
      part && parts.length > 1
        ? select(
            parts.map((p) => [p.id, p.label] as const),
            part,
            (id) => this.options.send({ do: 'open', part: id }),
            'Part',
          )
        : el('b', '', parts.find((p) => p.id === part)?.label ?? 'Code'),
    );
    this.tools.hidden = !editor && !file;
    this.editing.hidden = !editor;
    this.examples.hidden = !this.lang?.examples || !!state.readOnly;
    this.act.hidden = !!state.readOnly;
    for (const b of this.undoing) b.hidden = !!state.readOnly;
    // A part that can run something else than the code has it to choose from where the language is named.
    if (editor && choices) {
      const b = el('button', 'code-examples-b', this.lang!.name);
      b.setAttribute('aria-haspopup', 'menu');
      b.setAttribute('aria-label', `${choices.label}: ${this.lang!.name}`);
      b.append(icon('chev', true));
      b.addEventListener('click', () => this.toggleMenu(this.language, () => this.choiceItems()));
      this.language.replaceChildren(b);
    } else setText(this.language, this.lang?.name ?? choices?.label ?? '');
    setText(this.act, editor?.action ?? file?.label ?? '');
    // A phone's file picker goes by the type it gives a file, and it has none for most of these (.uf2, .hex),
    // so it would grey them out: there it shows every file, and what's picked is checked when it's loaded.
    this.picker.accept = this.root.classList.contains('touch') ? '' : (file?.accept ?? '');
    this.code.hidden = !editor;
    this.menu.hidden = true;

    this.program.hidden = !!editor || (!!state.terminal && !state.missing);
    this.program.replaceChildren();
    if (!part) this.program.append(el('p', '', 'Nothing on the desk runs a program yet.'));
    if (state.missing) this.program.append(el('p', '', state.missing));
    for (const c of choices?.list ?? []) this.program.append(this.choice(c));
    for (const f of facts) {
      const list = el('dl');
      for (const [name, value] of f.rows) list.append(el('dt', '', name), el('dd', '', value));
      this.program.append(el('h2', '', f.title), list);
    }
    this.buildKeys();
  }

  private choice(c: Choice): HTMLElement {
    const b = el('button', 'code-choice');
    b.setAttribute('aria-pressed', String(c.on));
    b.append(el('b', '', c.title), el('span', '', c.note));
    b.addEventListener('click', () => {
      if (c.file) this.pickFile();
      else if (!c.on) this.options.send({ do: 'pick', id: c.id });
    });
    return b;
  }

  private choiceItems(): HTMLElement[] {
    return (this.state?.choices?.list ?? []).map((c) =>
      this.item(
        c.title,
        () => {
          if (c.file) this.pickFile();
          else if (!c.on) this.options.send({ do: 'pick', id: c.id });
        },
        c.on,
      ),
    );
  }

  private pickFile(): void {
    this.picker.click();
  }

  /** Opens the menu under a button, or closes it if that's where it was. */
  private toggleMenu(under: HTMLElement, items: () => HTMLElement[]): void {
    const { menu } = this;
    menu.hidden = !menu.hidden && menu.parentElement === under;
    if (menu.hidden) return;
    menu.replaceChildren(...items());
    under.append(menu);
    menu.scrollTop = 0;
  }

  private item(label: string, run: () => void, on?: boolean): HTMLElement {
    const b = el('button');
    b.setAttribute('role', on === undefined ? 'menuitem' : 'menuitemradio');
    if (on !== undefined) {
      b.setAttribute('aria-checked', String(on));
      const mark = el('i');
      if (on) mark.append(icon('check', true));
      b.append(mark);
    }
    b.append(label);
    b.addEventListener('click', () => {
      this.menu.hidden = true;
      run();
    });
    return b;
  }

  private moreItems(): HTMLElement[] {
    const { format, examples } = this.state?.readOnly ? {} : (this.lang ?? {});
    const file = this.state?.file;
    const touch = this.root.classList.contains('touch');
    const choices = this.state?.choices;
    return [
      // A phone has no room for the language's menu.
      ...(touch && choices ? [el('h2', '', choices.label), ...this.choiceItems()] : []),
      ...(format
        ? [this.item('Format', () => this.editor.replace(format(this.editor.view.state.doc.toString())))]
        : []),
      ...(file ? [this.item(file.label, () => this.pickFile())] : []),
      // A phone has no room for their own button.
      ...(examples && touch
        ? [this.item('Examples', () => this.toggleMenu(this.editing, () => this.exampleItems()))]
        : []),
      el('h2', '', 'Theme'),
      ...THEMES.map((t) =>
        this.item(
          t.name,
          () => {
            this.setTheme(t.id);
            this.options.onTheme(t.id);
          },
          t.id === this.root.dataset.theme,
        ),
      ),
    ];
  }

  private exampleItems(): HTMLElement[] {
    return (this.lang?.examples ?? []).map((e) => this.item(e.title, () => this.editor.replace(e.source)));
  }

  /** The bar over a phone's keyboard: what the language uses and the keyboard hides. */
  private buildKeys(): void {
    const key = (label: string | HTMLElement, name: string, run: () => void): HTMLElement => {
      const b = el('button');
      b.tabIndex = -1;
      b.setAttribute('aria-label', name);
      b.append(label);
      b.addEventListener('click', run);
      return b;
    };
    const rows = (this.state?.readOnly ? [] : (this.lang?.symbols ?? [])).map((row) => {
      const r = el('div');
      r.append(...row.map((s) => key(s, s, () => this.editor.type(s))));
      return r;
    });
    rows.at(-1)?.prepend(
      key('Tab', 'Tab', () => this.editor.tab()),
      key(icon('chevl'), 'Left', () => this.editor.left()),
      key(icon('chevr'), 'Right', () => this.editor.right()),
    );
    this.keys.replaceChildren(...rows);
  }

  // ---- the code ----

  private showCode(state: CodeState, e: NonNullable<CodeState['editor']>): void {
    const which = `${state.circuit}/${state.part}`;
    // Something other than typing here changed it (another tab, a newer copy from the account).
    const elsewhere = e.seq === this.seq && e.source !== this.source;
    if (which !== this.loaded || elsewhere) {
      this.loaded = which;
      this.seq = e.seq;
      this.source = e.source;
      this.writing = false;
      this.editor.load(e.source, this.lang!, state.readOnly);
    }
    if (e.checked !== this.seq) return;
    this.editor.problems(e.stopped ? [...e.problems, e.stopped] : e.problems);
    if (this.writing && e.problems[0]?.line) this.editor.goTo(e.problems[0].line);
    this.writing = false;
  }

  private changed(text: string): void {
    const { state } = this;
    if (!state?.part) return;
    this.source = text;
    this.seq++;
    this.options.send({ do: 'source', circuit: state.circuit, part: state.part, seq: this.seq, source: text });
  }

  private write(): void {
    if (this.state?.readOnly) return;
    this.writing = true;
    const first = this.state?.editor?.checked === this.seq ? this.state.editor.problems[0] : undefined;
    if (first?.line) this.editor.goTo(first.line);
    else this.options.send({ do: 'write' });
  }

  // ---- what it says ----

  private say(text: string): void {
    this.note = text;
    window.clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => {
      this.note = '';
      this.showStatus();
    }, 4000);
    this.showStatus();
  }

  private showStatus(): void {
    const e = this.state?.editor;
    this.status.hidden = !e && !this.note;
    const rows: HTMLElement[] = [];
    if (this.note) rows.push(this.line('warn', this.note));
    for (const p of e ? (e.stopped ? [...e.problems, e.stopped] : e.problems) : []) {
      const row = this.line('warn', p.text, p.line ? `Line ${p.line}` : '');
      if (p.line) row.addEventListener('click', () => this.editor.goTo(p.line));
      rows.push(row);
    }
    if (this.state?.readOnly && !rows.length && !e?.status) this.status.hidden = true;
    else if (e && !rows.length) rows.push(this.line(e.written ? 'check' : 'edit', e.status));
    const now = rows.map((r) => r.textContent).join('\n');
    if (now === this.status.dataset.now) return;
    this.status.dataset.now = now;
    this.status.replaceChildren(...rows);
  }

  private line(mark: PixelIcon, text: string, where = ''): HTMLElement {
    const row = el(where ? 'button' : 'div', mark === 'warn' ? 'bad' : '');
    row.append(icon(mark, true));
    if (where) row.append(el('b', '', where));
    row.append(el('span', '', text));
    return row;
  }

  private showAs(graph: boolean): void {
    this.graphed = graph;
    this.as.text.setAttribute('aria-pressed', String(!graph));
    this.as.graph.setAttribute('aria-pressed', String(graph));
    if (this.state) this.showSerial(this.state.serial);
  }

  private showSerial(serial: string | null | undefined): void {
    this.serialBox.hidden = serial === undefined;
    if (serial === undefined) return;
    const off = serial === null;
    this.typing.disabled = off;
    const box = this.printed;
    const graph = this.graphed && !off;
    box.hidden = graph;
    this.graph.root.hidden = !graph;
    if (graph) return this.graph.show(serial, serial.length >= SERIAL_KEEP);
    const text = off ? 'Turn the power on to see what it prints' : serial;
    if (box.textContent === text) return;
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    box.classList.toggle('off', off);
    this.serialBox.classList.toggle('off', off);
    box.textContent = text;
    if (atEnd) box.scrollTop = box.scrollHeight;
  }

  /** Where the phone's keyboard lies over the page instead of shrinking it, the panel ends at its top. */
  private stayOverKeyboard(): void {
    const seen = window.visualViewport;
    if (!seen) return;
    const fit = (): void => {
      this.root.style.paddingBottom = '';
      const covered = this.root.getBoundingClientRect().bottom - (seen.offsetTop + seen.height);
      // A pixel or two is rounding, and a page pinched bigger isn't a keyboard.
      this.root.style.paddingBottom = covered > 2 && seen.scale < 1.01 ? `${covered}px` : '';
    };
    seen.addEventListener('resize', fit);
    seen.addEventListener('scroll', fit);
  }
}
