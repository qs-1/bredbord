// The phone layout's sheets, which come up from the foot of the desk: a panel (the parts list; what a played circuit
// is about) and the card of what's selected.

import { $ } from './dom';

/** The handle over a panel: dragged, it sets the sheet's height; tapped, it closes the sheet. */
export function panelSheet(work: HTMLElement, close: () => void): void {
  const panel = $('#parts');
  const fold = $('#fold');
  fold.addEventListener('pointerdown', (e) => {
    const top = work.getBoundingClientRect();
    let moved = false;
    fold.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent): void => {
      if (!moved && Math.abs(ev.clientY - e.clientY) < 6) return;
      moved = true;
      const share = (top.bottom - ev.clientY) / top.height;
      panel.style.setProperty('--sheet', `${Math.round(Math.min(0.95, Math.max(0.25, share)) * 100)}%`);
    };
    const up = (): void => {
      fold.removeEventListener('pointermove', move);
      fold.removeEventListener('pointerup', up);
      fold.removeEventListener('pointercancel', up);
      if (!moved) close();
    };
    fold.addEventListener('pointermove', move);
    fold.addEventListener('pointerup', up);
    fold.addEventListener('pointercancel', up);
  });
}

/**
 * The card starts open, showing what can be set, as in the phone app. Its header is the handle:
 * dragged up it shows as much as it's pulled to, dragged down it shuts to its header, and from shut
 * a drag down puts the selection away. A tap opens or shuts it. The state stays as parts are picked
 * one after another.
 */
export function cardSheet(work: HTMLElement, deselect: () => void): void {
  const card = $('#card');
  work.dataset.card = 'open';
  card.addEventListener('pointerdown', (e) => {
    const hd = (e.target as Element).closest<HTMLElement>('.hd');
    if (!hd || (e.target as Element).closest('button, input, select, a')) return;
    const area = work.getBoundingClientRect();
    const peek = hd.offsetHeight;
    const from = card.offsetHeight;
    let moved = false;
    card.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent): void => {
      if (!moved && Math.abs(ev.clientY - e.clientY) < 6) return;
      moved = true;
      const h = Math.min(area.height * 0.85, Math.max(peek, from + e.clientY - ev.clientY));
      work.dataset.card = 'open';
      work.style.setProperty('--card-max', `${Math.round(h)}px`);
    };
    const up = (ev: PointerEvent): void => {
      card.removeEventListener('pointermove', move);
      card.removeEventListener('pointerup', up);
      card.removeEventListener('pointercancel', up);
      if (!moved) {
        work.style.removeProperty('--card-max');
        work.dataset.card = work.dataset.card === 'peek' ? 'open' : 'peek';
      } else if (from <= peek + 2 && ev.clientY - e.clientY > 24) {
        work.dataset.card = 'peek';
        deselect();
      } else if (card.offsetHeight < peek + 32) work.dataset.card = 'peek';
    };
    card.addEventListener('pointermove', move);
    card.addEventListener('pointerup', up);
    card.addEventListener('pointercancel', up);
  });
  // How much of the desk's foot the card covers, so the hint and the problems button sit above it.
  const cover = (): void =>
    work.style.setProperty('--ch', `${card.classList.contains('open') ? card.offsetHeight : 0}px`);
  new ResizeObserver(cover).observe(card);
  new MutationObserver(cover).observe(card, { attributes: true, attributeFilter: ['class'] });
}
