// The text editor itself: CodeMirror, set up for one of our languages. It knows nothing of chips; view.ts
// puts it on the page. Colours come from the theme's CSS variables (themes.ts, code.css), so changing the
// theme changes nothing here.

import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  insertBracket,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import {
  cursorCharLeft,
  cursorCharRight,
  defaultKeymap,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  redo,
  undo,
} from '@codemirror/commands';
import {
  bracketMatching,
  getIndentation,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { countColumn, EditorSelection, EditorState, Prec, StateEffect, StateField, RangeSet } from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  GutterMarker,
  gutterLineClass,
  highlightActiveLine,
  keymap,
  lineNumbers,
  type Command,
  type DecorationSet,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { findPanel } from './find';
import type { Language } from './language';
import type { Problem } from './protocol';

const COLOURS = HighlightStyle.define([
  { tag: tags.comment, class: 'tk-comment' },
  { tag: [tags.keyword, tags.typeName], class: 'tk-keyword' },
  { tag: tags.meta, class: 'tk-meta' },
  { tag: [tags.labelName, tags.standard(tags.variableName), tags.definition(tags.variableName)], class: 'tk-name' },
  { tag: [tags.number, tags.atom], class: 'tk-number' },
  { tag: tags.string, class: 'tk-string' },
  { tag: tags.operator, class: 'tk-operator' },
  { tag: tags.invalid, class: 'tk-invalid' },
]);

// ---- problems, each on its line: the line tinted, its number marked, and what's wrong after its end ----

const setProblems = StateEffect.define<readonly Problem[]>();

const badNumber = new (class extends GutterMarker {
  elementClass = 'bad';
})();

/** The lines with something wrong. They move with the text as it's edited, until the next check. */
const problemLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(lines, tr) {
    lines = lines.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setProblems))
        lines = Decoration.set(
          e.value
            .filter((p) => p.line >= 1 && p.line <= tr.state.doc.lines)
            .map((p) =>
              // The words are drawn by the stylesheet, so the cursor and the keyboard never meet them.
              Decoration.line({ class: 'bad-line', attributes: { 'data-problem': p.text } }).range(
                tr.state.doc.line(p.line).from,
              ),
            ),
          true,
        );
    return lines;
  },
  provide: (field) => [
    EditorView.decorations.from(field),
    gutterLineClass.compute([field], (state) => {
      const marks = [];
      for (const it = state.field(field).iter(); it.value; it.next()) marks.push(badNumber.range(it.from));
      return RangeSet.of(marks);
    }),
  ],
});

// ---- Tab ----

/**
 * Tab at the start of a line goes to where the language would start it (under the instruction above);
 * anywhere else, on to the next stop. Over several lines it moves them all.
 */
const tab: Command = (view) => {
  const { state } = view;
  const { main } = state.selection;
  if (state.readOnly) return false;
  if (state.doc.lineAt(main.from).number !== state.doc.lineAt(main.to).number) return indentMore(view);
  const unit = state.facet(indentUnit).length;
  view.dispatch(
    state.changeByRange((range) => {
      const line = state.doc.lineAt(range.from);
      const before = line.text.slice(0, range.from - line.from);
      const column = countColumn(before, state.tabSize);
      const want = before.trim() ? 0 : (getIndentation(state, line.from) ?? 0);
      const insert = ' '.repeat(want > column ? want - column : unit - (column % unit));
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.cursor(range.from + insert.length),
      };
    }),
    { scrollIntoView: true, userEvent: 'input' },
  );
  return true;
};

const complete =
  (language: Language) =>
  (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const found = language.suggest(before, () => context.state.doc.toString());
    if (!found) return null;
    // Already spelled out: Enter should then start a new line, not pick it from a list.
    if (!context.explicit && found.options.some((o) => o.label === found.word)) return null;
    return { from: context.pos - found.word.length, options: found.options };
  };

export interface EditorEvents {
  changed(text: string): void;
  /** Ctrl+S or Ctrl+Enter. */
  write(): void;
  /** Something would have made the code longer than `max`. */
  full(): void;
}

export class Editor {
  readonly view: EditorView;

  constructor(
    parent: HTMLElement,
    private readonly max: number,
    private readonly events: EditorEvents,
    /** Used by touch: the phone's own selection handles are left to it. */
    private readonly touch: boolean,
  ) {
    this.view = new EditorView({ parent });
  }

  /** Puts code in it, with an undo history of its own; or only to read, find things in and copy from. */
  load(text: string, language: Language, readOnly = false): void {
    this.view.setState(
      EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          history(),
          highlightActiveLine(),
          bracketMatching(),
          indentOnInput(),
          closeBrackets(),
          autocompletion({ override: [complete(language)], icons: false }),
          search({ top: true, createPanel: findPanel }),
          this.touch ? [] : drawSelection(),
          StreamLanguage.define(language.grammar),
          syntaxHighlighting(COLOURS),
          indentUnit.of(' '.repeat(language.indent)),
          EditorState.tabSize.of(8),
          problemLines,
          EditorView.contentAttributes.of({ 'aria-label': 'Code', ...(readOnly ? { tabindex: '0' } : {}) }),
          // Not being editable keeps a tablet's keyboard down.
          readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : [],
          EditorState.transactionFilter.of((tr) => {
            if (!tr.docChanged || tr.newDoc.length <= this.max || tr.newDoc.length <= tr.startState.doc.length)
              return tr;
            this.events.full();
            return [];
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) this.events.changed(u.state.doc.toString());
          }),
          Prec.high(
            keymap.of(
              ['Mod-s', 'Mod-Enter'].map((key) => ({
                key,
                run: () => {
                  this.events.write();
                  return true;
                },
                preventDefault: true,
                stopPropagation: true,
              })),
            ),
          ),
          keymap.of([
            { key: 'Tab', run: acceptCompletion },
            { key: 'Tab', run: tab, shift: indentLess },
            ...closeBracketsKeymap,
            ...completionKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
          ]),
        ],
      }),
    );
  }

  /** Replaces all of the code as one edit that can be undone. */
  replace(text: string): void {
    const { state } = this.view;
    if (text === state.doc.toString()) return;
    const line = state.doc.lineAt(state.selection.main.head).number;
    this.view.dispatch({ changes: { from: 0, to: state.doc.length, insert: text }, userEvent: 'input' });
    this.goTo(line, false);
  }

  /** Types `key` at the cursor, as the keyboard would: a bracket brings its other half. */
  type(key: string): void {
    const { state } = this.view;
    this.view.dispatch(
      insertBracket(state, key) ??
        state.update(state.replaceSelection(key), { scrollIntoView: true, userEvent: 'input.type' }),
    );
  }

  problems(list: readonly Problem[]): void {
    this.view.dispatch({ effects: setProblems.of(list) });
  }

  goTo(line: number, focus = true): void {
    const at = this.view.state.doc.line(Math.max(1, Math.min(line, this.view.state.doc.lines)));
    this.view.dispatch({ selection: { anchor: at.to }, scrollIntoView: true });
    if (focus) this.view.focus();
  }

  undo = (): boolean => undo(this.view);
  redo = (): boolean => redo(this.view);
  tab = (): boolean => acceptCompletion(this.view) || tab(this.view);
  left = (): boolean => cursorCharLeft(this.view);
  right = (): boolean => cursorCharRight(this.view);
  find = (): boolean => openSearchPanel(this.view);
}
