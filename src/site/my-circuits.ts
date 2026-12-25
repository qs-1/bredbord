// My circuits as cards (/mine): every one you have, kept in this browser or in your account. A card
// opens the circuit's page; its ⋯ menu has Open (in the simulator), Edit details, Share, Duplicate
// and Delete. Edit and Share are the desk's own dialogs (circuits-ui.ts). Signed in, the account's
// circuits come down as on the desk. Deleted, the last filter, shows the bin: what was deleted in this
// browser in the last 30 days, with Restore and Delete forever. Liked (signed in) is other people's
// circuits you've liked.

import { button, card as sharedCard, dialog, h, iconHTML, placeholders, showWhenLoaded, toast } from './site';
import { keepTrail } from './browse';
import { likedCircuits } from '../community/community';
import { onAccountChange } from '../community/account';
import type { RemoteCircuit } from '../community/supabase';
import { moveCards } from '../ui/motion';
import {
  BIN_DAYS,
  deleteCircuit,
  deleteForever,
  duplicateCircuit,
  listBin,
  listCircuits,
  restoreCircuit,
  type Binned,
  moveDeskOff,
  onCircuitsChange,
  renameCircuit,
  type CircuitInfo,
} from '../app/circuits';
import { tellOfCopied } from '../app/copied-gone';
import { startSync, syncNow } from '../community/sync';
import { CircuitsUI } from '../ui/circuits-ui';
import type { AccountUI } from '../ui/account-ui';
import { partPictureBody, partsInOrder } from '../ui/part-picture';
import { readPicture } from '../app/pictures';
import { pxSVG, type PixelIcon } from '../ui/px';
import { syncSelect } from '../ui/dropdowns';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const at = (id: string, more = ''): string => `/app/?open=${encodeURIComponent(id)}${more}`;

let circuits: CircuitsUI;

type Show = 'all' | 'shared' | 'remixes' | 'liked' | 'deleted';
const SHOW: [Show, string][] = [
  ['all', 'All'],
  ['shared', 'Shared'],
  ['remixes', 'Remixes'],
  ['liked', 'Liked'],
  ['deleted', 'Deleted'],
];
let show: Show = 'all';
let query = '';

/** The order of the cards, kept for next time. */
type Order = 'changed' | 'created' | 'name';
const ORDER_KEY = 'bredbord/mine-order';
let order: Order =
  (['changed', 'created', 'name'] as const).find((o) => o === localStorage.getItem(ORDER_KEY)) ?? 'changed';
const ORDERS: Record<Order, (a: CircuitInfo, b: CircuitInfo) => number> = {
  changed: (a, b) => b.changed - a.changed,
  created: (a, b) => b.created - a.created,
  name: (a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || b.changed - a.changed,
};

const VIS: Record<CircuitInfo['visibility'], [PixelIcon, string]> = {
  me: ['lock', 'Only me'],
  link: ['link', 'Anyone with the link'],
  public: ['globe', 'Public'],
};

/** "today", "yesterday", "3 days ago", then the date. */
function changed(t: number): string {
  const days = Math.floor((Date.now() - t) / 86_400_000);
  if (days < 1) return 'Changed today';
  if (days < 2) return 'Changed yesterday';
  if (days < 30) return `Changed ${days} days ago`;
  return `Changed ${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/**
 * A card's picture. Kept from one drawing of the list to the next, so a change elsewhere (sharing it,
 * say) doesn't make it load and fade in again; a new picture is loaded first and then swapped in.
 */
interface Pic {
  box: HTMLElement;
  /** What it shows: the picture's address, or the drawing's part. */
  shows: string;
}
const pics = new Map<string, Pic>();

/**
 * A card's picture: the one this browser took of it, else the account's, else its biggest part drawn
 * (a circuit never yet open on this desk, or on any).
 */
function picture(c: CircuitInfo): HTMLElement {
  let p = pics.get(c.id);
  if (!p) {
    p = { box: h('div', { className: 'cpic' }), shows: '' };
    pics.set(c.id, p);
  }
  const pic = p;
  const drawing = (): void => {
    const first = partsInOrder(c.parts)[0];
    const shows = `part:${first?.id ?? ''}`;
    if (pic.shows === shows) return;
    pic.shows = shows;
    const body = first ? partPictureBody(first.id) : '';
    pic.box.innerHTML = body ? `<svg class="part" viewBox="0 0 64 48" aria-hidden="true">${body}</svg>` : '';
  };
  const show = (src: string, shows: string, otherwise: () => void): void => {
    if (pic.shows === shows) return;
    pic.shows = shows;
    const old = pic.box.querySelector('img');
    if (old) {
      // One is showing: the new one is loaded first, then takes its place with no fade.
      const next = new Image();
      next.onload = () => void (pic.shows === shows && (old.src = src));
      next.src = src;
      return;
    }
    const img = h('img', { alt: '', decoding: 'async', loading: 'lazy' });
    showWhenLoaded(img);
    img.onerror = () => {
      if (pic.shows !== shows) return;
      pic.shows = '';
      otherwise();
    };
    img.src = src;
    pic.box.replaceChildren(img);
  };
  const fromAccount = (): void => {
    if (!c.picturePath) return drawing();
    void import('../community/supabase').then(({ pictureUrl }) => {
      const src = pictureUrl(c.picturePath, c.synced ?? undefined);
      if (src) show(src, src, drawing);
      else drawing();
    });
  };
  if (c.picture) {
    const shows = `here:${c.picture}`;
    if (pic.shows !== shows)
      void readPicture(c.id).then((jpeg) => (jpeg ? show(jpeg, shows, fromAccount) : fromAccount()));
  } else fromAccount();
  return pic.box;
}

/** A card opens the circuit's page: a shared one's link page, or your own drawn from this browser. */
const pageOf = (c: CircuitInfo): string =>
  c.remote && c.visibility !== 'me' ? `/c/${c.remote.code}` : `/c/?mine=${encodeURIComponent(c.id)}`;

function askDelete(c: CircuitInfo): void {
  let cancel: HTMLButtonElement | null = null;
  dialog((close) => [
    h('h3', {}, `Delete “${c.name}”?`),
    h('p', {}, deleteNote(c)),
    h(
      'div',
      { className: 'dlg-b' },
      h('span', { className: 'grow' }),
      (cancel = button('Cancel', 'btn', close)),
      button('Delete', 'primary bad', () => {
        close();
        deleteCircuit(c.id);
        moveDeskOff(c.id);
        void syncNow();
        toast('Moved to Deleted');
      }),
    ),
  ]);
  // Enter mustn't delete: the safe choice has the focus (the dialog gives it to Delete at first).
  requestAnimationFrame(() => requestAnimationFrame(() => cancel?.focus()));
}

/** What deleting it does, in the confirm: where it goes, and that a shared one's link stops working. */
export function deleteNote(c: CircuitInfo): string {
  const back = `It stays in Deleted, in My circuits, for ${BIN_DAYS} days`;
  return c.remote && c.visibility !== 'me'
    ? `${back}. Its link stops working now, and likes don't come back with it.`
    : `${back}.`;
}

/** A copy beside it, "Name copy"; the list shows its card. */
async function duplicate(c: CircuitInfo): Promise<void> {
  const copy = await duplicateCircuit(c.id);
  toast(copy ? `Duplicated as “${copy.name}”` : 'There’s no room in this browser for a copy');
}

/** "Deleted today", "Deleted 3 days ago". */
function deletedWhen(t: number): string {
  const days = Math.floor((Date.now() - t) / 86_400_000);
  return days < 1 ? 'Deleted today' : days < 2 ? 'Deleted yesterday' : `Deleted ${days} days ago`;
}
function goneIn(t: number): string {
  const days = Math.max(1, BIN_DAYS - Math.floor((Date.now() - t) / 86_400_000));
  return `Gone for good in ${days} ${days === 1 ? 'day' : 'days'}`;
}

function askForever(c: CircuitInfo): void {
  let cancel: HTMLButtonElement | null = null;
  dialog((close) => [
    h('h3', {}, `Delete “${c.name}” for good?`),
    h('p', {}, 'This can’t be undone.'),
    h(
      'div',
      { className: 'dlg-b' },
      h('span', { className: 'grow' }),
      (cancel = button('Cancel', 'btn', close)),
      button('Delete forever', 'primary bad', () => {
        close();
        deleteForever(c.id);
      }),
    ),
  ]);
  requestAnimationFrame(() => requestAnimationFrame(() => cancel?.focus()));
}

function restore(c: CircuitInfo): void {
  if (restoreCircuit(c.id)) toast(`“${c.name}” is back in My circuits`);
  else toast('There’s no room in this browser to bring it back');
}

/** A card in Deleted: not a link; Restore on the picture while pointed at, and in its ⋯ menu with Delete forever. */
const binCards = new Map<string, { el: HTMLElement; update: (b: Binned) => void }>();
function binCard(b: Binned): HTMLElement {
  const kept = binCards.get(b.info.id);
  if (kept) {
    kept.update(b);
    return kept.el;
  }
  const c = b.info;
  const title = h('h3', {}, c.name);
  const meta = h('p', { className: 'cmeta' });
  const sub = h('p', { className: 'cmeta' });
  const body = h('div', { className: 'ccard binned' }, picture(c), title, meta, sub);
  const back = h('button', { className: 'copen', type: 'button', innerHTML: iconHTML('undo', true) }, 'Restore');
  back.setAttribute('aria-label', `Restore ${c.name}`);
  back.addEventListener('click', () => restore(c));
  const name = `b-${c.id}`;
  const more = h('button', { className: 'cmore', type: 'button', innerHTML: pxSVG('more') });
  more.dataset.menu = name;
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-label', `More for ${c.name}`);
  const item = (icon: PixelIcon, text: string, fn: () => void, bad = false): HTMLButtonElement => {
    const it = h('button', { className: `mi${bad ? ' bad' : ''}`, type: 'button', innerHTML: iconHTML(icon, true) });
    it.append(text);
    it.setAttribute('role', 'menuitem');
    it.addEventListener('click', fn);
    return it;
  };
  const menu = h(
    'div',
    { className: 'menu right card-menu', id: `menu-${name}` },
    item('undo', 'Restore', () => restore(c)),
    item('trash', 'Delete forever', () => askForever(c), true),
  );
  menu.setAttribute('role', 'menu');
  const el = h('div', { className: 'ccard-w mw' }, body, back, more, menu);
  const update = (next: Binned): void => {
    meta.textContent = deletedWhen(next.deleted);
    sub.textContent = goneIn(next.deleted);
  };
  update(b);
  binCards.set(c.id, { el, update });
  return el;
}

/** Cards kept from one drawing of the list to the next, changed in place, so none of them flashes. */
const cards = new Map<string, { el: HTMLElement; update: (c: CircuitInfo) => void }>();

function card(c: CircuitInfo): HTMLElement {
  const kept = cards.get(c.id);
  if (kept) {
    kept.update(c);
    return kept.el;
  }
  let cur = c;
  const title = h('h3', {});
  const meta = h('p', {});
  const sub = h('p', { className: 'cmeta' });
  const link = h('a', { className: 'ccard' }, picture(c), title, meta, sub);
  const open = h('a', { className: 'copen' }, 'Open');
  open.href = at(c.id);

  const name = `c-${c.id}`;
  const more = h('button', { className: 'cmore', type: 'button', innerHTML: pxSVG('more') });
  more.dataset.menu = name;
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  const item = (icon: PixelIcon, text: string, fn: () => void, bad = false): HTMLButtonElement => {
    const b = h('button', { className: `mi${bad ? ' bad' : ''}`, type: 'button', innerHTML: iconHTML(icon, true) });
    b.append(text);
    b.setAttribute('role', 'menuitem');
    b.addEventListener('click', fn);
    return b;
  };
  const menu = h(
    'div',
    { className: 'menu right card-menu', id: `menu-${name}` },
    item('launch', 'Open', () => location.assign(at(cur.id))),
    item('edit', 'Details', () => circuits.openEdit(cur.id)),
    item('share', 'Share', () => circuits.openShare(cur.id)),
    item('duplicate', 'Duplicate', () => void duplicate(cur)),
    item('trash', 'Delete', () => askDelete(cur), true),
  );
  menu.setAttribute('role', 'menu');
  const el = h('div', { className: 'ccard-w mw' }, link, open, more, menu);

  let shown = '';
  const update = (next: CircuitInfo): void => {
    cur = next;
    picture(next);
    const [icon, word] = VIS[next.visibility];
    const when = changed(next.changed);
    const now = [next.name, next.visibility, when, next.remote?.code ?? ''].join('\n');
    if (now === shown) return;
    shown = now;
    link.href = pageOf(next);
    title.textContent = next.name;
    meta.className = `cmeta vis-${next.visibility}`;
    meta.innerHTML = `<span class="vis">${iconHTML(icon, true)}${word}</span>`;
    sub.textContent = when;
    more.setAttribute('aria-label', `More for ${next.name}`);
    open.setAttribute('aria-label', `Open ${next.name} in the simulator`);
  };
  update(c);
  cards.set(c.id, { el, update });
  return el;
}

/** The circuits you've liked, with their cards; null until they've been fetched. */
let likes: { row: RemoteCircuit; el: HTMLElement }[] | null = null;
let likesFailed = false;
let likesAsked = 0;
const likesWait = placeholders(4);

/** Reads them again each time Liked is opened; the ones already here stay up meanwhile. */
function loadLikes(): void {
  const n = ++likesAsked;
  likesFailed = false;
  likedCircuits().then(
    (rows) => {
      if (n !== likesAsked) return;
      const had = new Map(likes?.map((l) => [JSON.stringify(l.row), l.el]));
      likes = rows.map((row) => ({ row, el: had.get(JSON.stringify(row)) ?? sharedCard(row) }));
      render();
    },
    () => {
      if (n !== likesAsked) return;
      likesFailed = true;
      render();
    },
  );
}

const likesShown = (): { row: RemoteCircuit; el: HTMLElement }[] => {
  const q = query.trim().toLowerCase();
  return (likes ?? []).filter((l) => !q || l.row.title.toLowerCase().includes(q));
};

let fresh: HTMLElement | null = null;
function newCard(): HTMLElement {
  if (fresh) return fresh;
  const box = h('div', { className: 'cpic', innerHTML: iconHTML('plus') });
  return (fresh = h('a', { className: 'ccard cnew', href: '/app/?new' }, box, h('h3', {}, 'New circuit')));
}

function render(): void {
  const q = query.trim().toLowerCase();
  const binned = show === 'deleted';
  const liking = show === 'liked';
  const bin = listBin();
  const inBin = new Set(bin.map((b) => b.info.id));
  for (const id of [...binCards.keys()]) if (!inBin.has(id)) binCards.delete(id);
  const list = listCircuits()
    .filter(
      (c) =>
        (show === 'all' || (show === 'shared' ? c.visibility !== 'me' : !!c.remixOf)) &&
        (!q || c.name.toLowerCase().includes(q)),
    )
    .sort(ORDERS[order]);
  const filtered = show !== 'all' || !!q;
  const all = new Set(listCircuits().map((c) => c.id));
  for (const id of [...cards.keys()]) if (!all.has(id)) cards.delete(id);
  for (const id of [...pics.keys()]) if (!all.has(id) && !inBin.has(id)) pics.delete(id);
  // Put in order without taking out the cards already there in that order: moving one replays its
  // rise and reloads nothing, but taking them all out and back would make every one flash.
  const grid = $('grid');
  const want = binned
    ? bin.filter((b) => !q || b.info.name.toLowerCase().includes(q)).map(binCard)
    : liking
      ? likes
        ? likesShown().map((l) => l.el)
        : likesFailed
          ? []
          : likesWait
      : [...(filtered ? [] : [newCard()]), ...list.map(card)];
  // After the first time, cards move to their new places rather than rising in again (motion.ts).
  const first = !grid.children.length;
  const put = (): void => {
    want.forEach((el, i) => {
      if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] ?? null);
    });
    while (grid.children.length > want.length) grid.lastElementChild!.remove();
  };
  if (first) put();
  else moveCards(grid, put, (el) => el.getAttribute('href'));
  if (!first) grid.classList.add('still');
  $('empty').hidden = binned || liking ? want.length > 0 : !filtered || list.length > 0;
  $('empty').textContent =
    liking && likesFailed && !likes
      ? 'Couldn’t load what you’ve liked. Check your connection'
      : q || !(binned || liking)
        ? 'Nothing matches'
        : binned
          ? 'Nothing deleted'
          : 'Nothing liked yet';
  const note = $('binnote');
  note.hidden = !binned;
  note.textContent = `Deleted circuits stay in this browser for ${BIN_DAYS} days, then they’re gone for good.`;
  // Deleted is always last deleted first, and Liked last liked first: no sort there.
  $('order').parentElement!.classList.toggle('binview', binned || liking);
  $('show')
    .querySelectorAll<HTMLButtonElement>('.chip')
    .forEach((b) => {
      const on = b.dataset.show === show;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
}

/**
 * Fills the page's #q (search), #show (filters), #grid and #empty with your circuits, and keeps them
 * up to date.
 */
export function showMyCircuits(account: AccountUI): void {
  circuits = new CircuitsUI({
    signIn: () => account.open(),
    toast: () => undefined,
    rename: (id, name) => renameCircuit(id, name),
    // Framing the picture needs the desk: it opens there for just that, and comes back here with Edit up.
    frame: (id) => location.assign(at(id, '&frame')),
  });

  for (const [value, label] of SHOW) {
    const b = h('button', { className: 'chip', type: 'button' }, label);
    b.dataset.show = value;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => {
      show = value;
      if (value === 'liked') loadLikes();
      render();
    });
    $('show').append(b);
  }
  const sort = $('order') as HTMLSelectElement;
  sort.value = order;
  syncSelect(sort);
  sort.addEventListener('change', () => {
    order = sort.value as Order;
    localStorage.setItem(ORDER_KEY, order);
    render();
  });
  $('q').addEventListener('input', (e) => {
    query = (e.target as HTMLInputElement).value;
    render();
  });

  // Liked is the account's: no chip for it signed out.
  let who: string | undefined;
  onAccountChange((a) => {
    const id = a.session || !a.ready ? a.profile?.id : undefined;
    $('show').querySelector<HTMLElement>('[data-show="liked"]')!.hidden = !id;
    if (id === who) return;
    who = id;
    likes = null;
    likesAsked++;
    if (show !== 'liked') return;
    if (id) loadLikes();
    else show = 'all';
    render();
  });
  // A liked circuit's page steps through the rest of them.
  keepTrail(
    $('grid'),
    () => (show === 'liked' ? likesShown().map((l) => l.row) : []),
    () => null,
  );
  // Back from one, perhaps no longer liked, to the page as the browser kept it.
  window.addEventListener('pageshow', (e) => e.persisted && show === 'liked' && loadLikes());

  onCircuitsChange(render);
  tellOfCopied(toast);
  startSync();
  render();

  // Back from framing a picture on the desk: Edit up again, as it was.
  const editing = new URLSearchParams(location.search).get('edit');
  if (editing) {
    history.replaceState(null, '', location.pathname);
    circuits.openEdit(editing);
  }
}
