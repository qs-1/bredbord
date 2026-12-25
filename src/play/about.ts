// What a played circuit is: its title and maker in the bar, and beside the desk what its maker wrote about it, what
// there is to try, and its notes.

import { $, el } from '../ui/dom';
import { icon } from '../ui/px';
import type { PlayedCircuit } from './messages';
import type { Playable, ToTry } from './playables';

/** The way on: the visitor's own circuit opens itself, and anybody else's opens as a copy. */
function changeLink(a: HTMLAnchorElement, c: PlayedCircuit): void {
  a.href = c.changeHref;
  a.hidden = false;
  const label = c.own ? 'Edit' : 'Open a copy';
  a.replaceChildren(...(a.classList.contains('w') ? [icon(c.own ? 'edit' : 'remix')] : []), label);
  a.dataset.tip = c.own ? 'Open it to change it' : 'A copy of your own to change. This one stays as it is';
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
  $('#about-keeps').textContent = c.own
    ? 'Nothing you do here changes it. Edit opens it to be changed.'
    : 'Nothing you do here changes it. Open a copy to change it: the copy is yours, and this one stays as it is.';
  document.querySelectorAll<HTMLAnchorElement>('[data-change]').forEach((a) => changeLink(a, c));
}

export interface AboutEvents {
  /** Pointed at in the list, or not any more. */
  point(things: readonly Playable[]): void;
  /** Clicked. */
  go(things: readonly Playable[]): void;
  /** A note was clicked, by its place in the list. */
  note(i: number): void;
}

/** What there is to try and the notes, once the circuit is on the desk. */
export function listAbout(tries: readonly ToTry[], notes: readonly string[], on: AboutEvents): void {
  const row = (text: string, small: string, run: () => void): HTMLButtonElement => {
    const b = el('button', '', text);
    if (small) b.append(el('small', '', small));
    b.addEventListener('click', run);
    const li = el('li');
    li.append(b);
    return b;
  };
  $('#tries').replaceChildren(
    ...tries.map((t) => {
      const b = row(t.text, t.things.map((x) => x.ref).join(', '), () => on.go(t.things));
      // A finger that goes on to scroll the list isn't pointing at anything.
      b.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && on.point(t.things));
      b.addEventListener('pointerleave', () => on.point([]));
      return b.parentElement!;
    }),
  );
  $('#about-try').hidden = false;
  const does = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
  $('#about-click').textContent = `${does} any part to see what it is and how it’s doing.`;
  $('#notes-list').replaceChildren(...notes.map((text, i) => row(text, '', () => on.note(i)).parentElement!));
  $('#about-notes').hidden = !notes.length;
}
