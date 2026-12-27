// What a played circuit is: its title and maker in the bar, and beside the desk what its maker wrote about it and its
// notes.

import { $, el } from '../ui/dom';
import { icon } from '../ui/px';
import type { PlayedCircuit } from './messages';

/** The way on: the visitor's own circuit opens itself, and anybody else's is remixed. */
function changeLink(a: HTMLAnchorElement, c: PlayedCircuit): void {
  a.href = c.changeHref;
  a.hidden = false;
  const label = c.own ? 'Edit' : 'Remix';
  a.replaceChildren(...(a.classList.contains('w') ? [icon(c.own ? 'edit' : 'remix')] : []), label);
}

/** Shown before the desk is there, and again when it turns out to be the visitor's own. */
export function showAbout(c: PlayedCircuit): void {
  $('#title').textContent = $('#about-t').textContent = c.title;
  $('#title').title = c.title;
  $('#maker').textContent = c.own ? '' : `by ${c.by}`;
  const by = $('#about-by');
  if (c.byHref) {
    const a = el('a', '', c.by);
    a.href = c.byHref;
    a.target = '_top';
    by.replaceChildren('By ', a);
  } else by.textContent = c.by ? `By ${c.by}` : '';
  if (c.when) by.append(by.textContent ? `, ${c.when}` : c.when[0].toUpperCase() + c.when.slice(1));
  const says = $('#about-says');
  says.textContent = c.description;
  says.hidden = !c.description;
  document.querySelectorAll<HTMLAnchorElement>('[data-change]').forEach((a) => changeLink(a, c));
}

/** Its notes, once the circuit is on the desk. `go` gets one's place in the list when it's clicked. */
export function listNotes(notes: readonly string[], go: (i: number) => void): void {
  $('#notes-list').replaceChildren(
    ...notes.map((text, i) => {
      const b = el('button', '', text);
      b.addEventListener('click', () => go(i));
      const li = el('li');
      li.append(b);
      return li;
    }),
  );
  $('#about-notes').hidden = !notes.length;
}
