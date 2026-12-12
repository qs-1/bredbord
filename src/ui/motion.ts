// Small bits of motion shared by the website and the desk: a heart that pops, a number that rolls, a
// copy button that turns into a tick, and a grid whose cards move to their new places when a filter
// changes it. All short, and none at all for people who've asked for less motion.

import { pxSVG } from './px';

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Whether this person has asked for less motion. */
export const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A quick pop: a little smaller, then a little bigger, then as it was. For a heart that's just filled. */
export function pop(el: Element | null, big = 1.3): void {
  if (!el || still()) return;
  el.animate(
    { transform: ['scale(1)', 'scale(0.8)', `scale(${big})`, 'scale(1)'], offset: [0, 0.2, 0.55, 1] },
    {
      duration: 380,
      easing: 'ease-out',
    },
  );
}

/**
 * Puts `to` in `box` as a number that rolls from `from`: the old one slides up and out and the new one
 * comes up from below when it grows, the other way round when it shrinks.
 */
export function roll(box: HTMLElement, from: number, to: number): void {
  box.textContent = String(to);
  if (from === to || still()) return;
  const up = to > from;
  const run = { duration: 260, easing: EASE };
  const old = document.createElement('span');
  old.textContent = String(from);
  old.className = 'roll-old';
  old.setAttribute('aria-hidden', 'true');
  box.classList.add('rolling');
  box.append(old);
  old.animate({ transform: ['translateY(0)', `translateY(${up ? -100 : 100}%)`], opacity: [1, 0] }, run);
  const now = box.firstChild as Text;
  const shown = document.createElement('span');
  now.replaceWith(shown);
  shown.append(now);
  shown
    .animate({ transform: [`translateY(${up ? 100 : -100}%)`, 'translateY(0)'], opacity: [0, 1] }, run)
    .finished.then(
      () => {
        old.remove();
        shown.replaceWith(now);
        box.classList.remove('rolling');
      },
      () => undefined,
    );
}

const done = new WeakMap<HTMLElement, number>();
/**
 * A copy button that did its job: its icon turns into a tick (and its words, if it has any, say
 * Copied), then a moment later turns back the same way. It keeps its width throughout.
 */
export function copied(b: HTMLElement): void {
  if (!done.has(b)) {
    b.dataset.was = b.innerHTML;
    // Kept as wide as it was, so the tick and "Copied" don't move what's beside it.
    b.style.width = `${b.getBoundingClientRect().width}px`;
    b.style.justifyContent = 'center';
  }
  window.clearTimeout(done.get(b));
  const words = b.textContent?.trim() ? 'Copied' : '';
  const tick = `<span class="ic${words ? ' sm' : ''}">${pxSVG('check')}</span>`;
  void turn(b, tick + (words ? `<span>${words}</span>` : ''));
  b.classList.add('copied');
  done.set(
    b,
    window.setTimeout(() => {
      done.delete(b);
      b.classList.remove('copied');
      void turn(b, b.dataset.was ?? '').then(() => {
        if (done.has(b)) return;
        // As it was to begin with, unwrapped.
        b.innerHTML = b.dataset.was ?? '';
        b.style.width = b.style.justifyContent = '';
      });
    }, 1400),
  );
}

/**
 * Swaps what's in `b` for `html`: what's there fades and shrinks out, then the new grows in
 * (its words rising a little). Resolves once it's in.
 */
const turning = new WeakMap<HTMLElement, number>();
async function turn(b: HTMLElement, html: string): Promise<void> {
  const mine = (turning.get(b) ?? 0) + 1;
  turning.set(b, mine);
  let old = b.querySelector<HTMLElement>(':scope > .swap');
  // The first time, what the button had is wrapped, so it can turn away too.
  if (!old && b.childNodes.length) {
    old = document.createElement('span');
    old.className = 'swap';
    old.append(...b.childNodes);
    b.append(old);
  }
  if (old && !still()) {
    old.getAnimations().forEach((a) => a.finish());
    await old
      .animate(
        { transform: ['none', 'scale(0.6)'], opacity: [1, 0] },
        { duration: 140, easing: 'ease-in', fill: 'forwards' },
      )
      .finished.catch(() => undefined);
    // Another turn started meanwhile: that one has the button now.
    if (turning.get(b) !== mine) return;
  }
  const box = document.createElement('span');
  box.className = 'swap';
  box.innerHTML = html;
  b.replaceChildren(box);
  if (still()) return;
  const run = { duration: 260, easing: EASE };
  const icon = box.querySelector(':scope > .ic');
  const rest = [...box.childNodes].filter((n) => n !== icon);
  const anims = [icon?.animate({ transform: ['scale(0.6)', 'none'], opacity: [0, 1] }, run)];
  // Words, bare or in a span, rise in a little behind the icon.
  for (const n of rest) {
    const el = n instanceof HTMLElement ? n : null;
    if (el)
      anims.push(
        el.animate(
          { transform: ['translateY(40%)', 'none'], opacity: [0, 1] },
          { ...run, delay: 40, fill: 'backwards' },
        ),
      );
  }
  if (rest.some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
    anims.push(box.animate({ opacity: [0, 1], transform: ['translateY(3px)', 'none'] }, run));
  await Promise.all(anims.map((a) => a?.finished.catch(() => undefined)));
}

/**
 * Changes `grid`'s cards with `update`, moving each card that stays from where it was to where it is
 * now, fading new ones in and shrinking away the ones that went. Cards are matched by `key` (their link,
 * say), so a card drawn afresh for the same circuit still moves rather than flashing. Into an empty
 * grid the cards fade in only with `enter` (not when a page first draws them). Returns how long the
 * cards that went take to go, in milliseconds, so what takes their place can wait for them.
 */
export function moveCards(
  grid: HTMLElement,
  update: () => void,
  key: (el: Element) => string | null,
  enter = false,
): number {
  if (still() || (!grid.children.length && !enter)) {
    update();
    return 0;
  }
  const before = new Map<string, { el: Element; at: DOMRect }>();
  for (const el of grid.children) {
    const k = key(el);
    if (k) before.set(k, { el, at: el.getBoundingClientRect() });
  }
  update();
  const kept = new Set<string>();
  for (const el of grid.children) {
    const k = key(el);
    const was = k ? before.get(k) : undefined;
    if (!was) {
      el.animate(
        { opacity: [0, 1], transform: ['scale(0.96)', 'none'] },
        { duration: 260, easing: EASE, delay: 60, fill: 'backwards' },
      );
      continue;
    }
    kept.add(k!);
    const at = el.getBoundingClientRect();
    const dx = was.at.left - at.left;
    const dy = was.at.top - at.top;
    if (dx || dy) el.animate({ transform: [`translate(${dx}px, ${dy}px)`, 'none'] }, { duration: 300, easing: EASE });
  }
  // The ones that went: a copy where each was, shrinking away, on a layer of its own over the page (so
  // the grid's own children stay just its cards) that has the grid's class, for its colours.
  const gone = [...before].filter(([k, { el }]) => !kept.has(k) && !grid.contains(el));
  if (!gone.length) return 0;
  const layer = document.createElement('div');
  layer.className = grid.className;
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, { position: 'fixed', inset: '0', display: 'block', pointerEvents: 'none', zIndex: '1' });
  for (const [, { el, at }] of gone) {
    const ghost = el.cloneNode(true) as HTMLElement;
    Object.assign(ghost.style, {
      position: 'absolute',
      left: `${at.left}px`,
      top: `${at.top}px`,
      width: `${at.width}px`,
      height: `${at.height}px`,
      margin: '0',
      animation: 'none',
    });
    layer.append(ghost);
    ghost.animate(
      { opacity: [1, 0], transform: ['none', 'scale(0.9)'] },
      { duration: 200, easing: 'ease-in', fill: 'forwards' },
    );
  }
  document.body.append(layer);
  window.setTimeout(() => layer.remove(), 220);
  return 200;
}
