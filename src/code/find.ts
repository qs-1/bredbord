// Find and replace, over the code: our own panel on CodeMirror's search.

import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search';
import type { EditorView, Panel, ViewUpdate } from '@codemirror/view';
import { el } from '../ui/dom';
import { icon, type PixelIcon } from '../ui/px';

/** Counting stops here: past it, the exact number says nothing. */
const MANY = 999;

export function findPanel(view: EditorView): Panel {
  const dom = el('div', 'code-find');
  const field = (label: string): HTMLInputElement => {
    const input = el('input');
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('autocapitalize', 'off');
    return input;
  };
  const find = field('Find');
  const swap = field('Replace with');
  // What CodeMirror focuses when Find is asked for again.
  find.setAttribute('main-field', 'true');
  const count = el('span', 'n');

  const search = (): void =>
    view.dispatch({
      effects: setSearchQuery.of(new SearchQuery({ search: find.value, replace: swap.value, literal: true })),
    });
  const tell = (): void => {
    const query = getSearchQuery(view.state);
    let n = 0;
    let at = 0;
    if (query.valid) {
      const { from, to } = view.state.selection.main;
      const all = query.getCursor(view.state);
      for (let m = all.next(); !m.done && n < MANY; m = all.next()) {
        n++;
        if (m.value.from === from && m.value.to === to) at = n;
      }
    }
    count.textContent = !query.valid ? '' : !n ? 'None' : at ? `${at} of ${n}` : String(n);
  };
  const tool = (name: PixelIcon, label: string, run: () => void): HTMLElement => {
    const b = el('button', 'code-ib');
    b.setAttribute('aria-label', label);
    b.title = label;
    b.append(icon(name));
    b.addEventListener('click', run);
    return b;
  };
  const word = (label: string, run: () => void): HTMLElement => {
    const b = el('button', 'code-btn', label);
    b.addEventListener('click', run);
    return b;
  };

  const top = el('div', 'r');
  top.append(
    find,
    count,
    tool('chevl', 'Previous', () => findPrevious(view)),
    tool('chevr', 'Next', () => findNext(view)),
    tool('close', 'Close', () => {
      closeSearchPanel(view);
      view.focus();
    }),
  );
  const bottom = el('div', 'r');
  bottom.append(
    swap,
    word('Replace', () => replaceNext(view)),
    word('All', () => replaceAll(view)),
  );
  dom.append(top, bottom);
  // Going from match to match leaves the typing where it is, and a phone's keyboard up.
  dom.addEventListener('mousedown', (e) => {
    if (e.target !== find && e.target !== swap) e.preventDefault();
  });

  const was = getSearchQuery(view.state);
  find.value = was.search;
  swap.value = was.replace;
  find.addEventListener('input', search);
  swap.addEventListener('input', search);
  dom.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSearchPanel(view);
      view.focus();
    } else if (e.key === 'Enter' && e.target === find) (e.shiftKey ? findPrevious : findNext)(view);
    else if (e.key === 'Enter' && e.target === swap) replaceNext(view);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  return {
    dom,
    top: true,
    mount() {
      tell();
      find.select();
    },
    update(u: ViewUpdate) {
      const asked = u.transactions.some((tr) => tr.effects.some((e) => e.is(setSearchQuery)));
      if (asked) {
        const { search: text } = getSearchQuery(u.state);
        if (text !== find.value) find.value = text;
      }
      if (asked || u.docChanged || u.selectionSet) tell();
    },
  };
}
