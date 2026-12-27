// A circuit's page, /c/<code>: its picture, title, maker, description and parts. Play over the picture
// runs the circuit in a frame over the whole page (src/play): everything there can be tried and looked at,
// and nothing changed. /c/<code>?play opens it straight away, and Back comes back here. Below the title:
// Edit on your own circuit (opens it itself in the simulator) or Remix on someone else's (a credited copy
// in My circuits), a like with its count, and copy link. The ⋯ menu holds Report (and Hide, for the admin),
// or on your own circuit who can see it, Duplicate and Delete. The simulator fetches the circuit again by
// its code, so nothing large goes through the address. Opened from a list (Community, someone's page),
// ‹ and ›, the arrow keys and a sideways swipe step through it, drawing each circuit in place from the
// list's own rows (browse.ts). How it all fits together: docs/COMMUNITY.md.
//
// One of your own circuits that isn't shared (private, or kept only in this browser) has its page at
// /c/?mine=<id>, drawn from this browser: its picture, name, description, parts and Play, with Open in
// simulator. My circuits' cards open it; a shared one goes to its own link's page instead.

import { startSite, button, dialog, fillPicture, h, iconHTML, ago, showWhenLoaded, toast } from '../site/site';
import { circuitByLink, codeFromPath, linkFor, type LinkResult } from '../community/links';
import { moreOfTrail, readTrail, saveTrail, type Trail } from '../site/browse';
import { deleteShared, liked, originalOf, report, setHidden, setLiked } from '../community/community';
import { copied, pop, roll } from '../ui/motion';
import { getAccount, onAccountChange, type Account } from '../community/account';
import type { RemoteCircuit } from '../community/supabase';
import { partName, partPictureBody, partsInOrder } from '../ui/part-picture';
import { closeMenus } from '../ui/menus';
import { paintIcons, type PixelIcon } from '../ui/px';
import {
  allCircuits,
  deleteCircuit,
  duplicateCircuit,
  getCircuit,
  moveDeskOff,
  onCircuitsChange,
  readCircuit,
  renameCircuit,
} from '../app/circuits';
import { tellOfCopied } from '../app/copied-gone';
import { deleteNote } from '../site/my-circuits';
import { startSync, syncNow } from '../community/sync';
import { isFrom, type FromPlayer, type PlayedCircuit, type ToPlayer } from '../play/messages';
import { CircuitsUI } from '../ui/circuits-ui';
import { readPicture } from '../app/pictures';
import { boardsOf, downloadPartsCsv } from './bom';
import type { CircuitDoc } from '../engine/circuit';
import { SchematicView } from '../ui/schematic-view';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const account = startSite();
tellOfCopied(toast);

/** The circuit on the page, and a count that goes up each time another one takes its place. */
let current: RemoteCircuit;
let gen = 0;
let trail: Trail | null = readTrail();
/** One of your own drawn from this browser (/c/?mine=<id>), not fetched by its link. */
let local = false;

/** Each circuit asked for once: the neighbours are fetched ahead, so Play has their document ready. */
const fetched = new Map<string, Promise<LinkResult>>();
function fetchCircuit(code: string): Promise<LinkResult> {
  let p = fetched.get(code);
  if (!p) {
    p = circuitByLink(code);
    fetched.set(code, p);
    void p.then((r) => r.kind === 'found' || fetched.delete(code));
  }
  return p;
}

function gone(title: string, text: string): void {
  stopPlayer();
  closeSchematic();
  $('shared').hidden = true;
  $('page').classList.remove('stepping');
  $('gone-t').textContent = title;
  $('gone-p').textContent = text;
  $('gone').hidden = false;
  document.title = `${title} – Bredbord`;
  done();
}

function goneFor(kind: Exclude<LinkResult['kind'], 'found'>): void {
  if (kind === 'unavailable')
    gone('Shared circuits aren’t available here', 'This copy of Bredbord isn’t connected to shared circuits.');
  else if (kind === 'offline') gone('Couldn’t load this circuit', 'Check your connection, then reload the page.');
  else
    gone(
      'This circuit isn’t available',
      'Its maker may have deleted it or made it private, or it may have been hidden.',
    );
}

function done(): void {
  $('page').removeAttribute('aria-busy');
  document.body.classList.add('ready');
}

let dialogs: CircuitsUI | null = null;
function getDialogs(): CircuitsUI {
  return (dialogs ??= new CircuitsUI({
    signIn: () => account.open(),
    toast,
    rename: (to, name) => renameCircuit(to, name),
    frame: (to) => location.assign(`/app/?open=${encodeURIComponent(to)}&frame`),
  }));
}

function menuItem(label: string, fn: () => void, iconName?: PixelIcon, bad = false): HTMLButtonElement {
  const b = button(label, `mi${bad ? ' bad' : ''}`, () => {
    closeMenus();
    fn();
  });
  if (iconName) b.insertAdjacentHTML('afterbegin', iconHTML(iconName, true));
  b.setAttribute('role', 'menuitem');
  return b;
}

/** A copy of your own circuit in My circuits, then the copy's page, as on the phone. */
function duplicateMine(localId: string): void {
  void duplicateCircuit(localId).then((copy) => {
    if (copy) location.assign(`/c/?mine=${encodeURIComponent(copy.id)}`);
    else toast('There’s no room in this browser for a copy');
  });
}

/** Your own circuit from this browser: the same page, with Open in simulator and nothing to share. */
function startMine(id: string): void {
  const c = getCircuit(id);
  const doc = c ? readCircuit(id) : null;
  if (!c || !doc) {
    gone('This circuit isn’t here', 'It may have been deleted, or kept in another browser.');
    return;
  }
  // Shared: its own link's page, with likes and everything.
  if (c.remote && c.visibility !== 'me') return location.replace(`/c/${c.remote.code}${asksToPlay() ? '?play' : ''}`);
  local = true;
  trail = null;
  draw({
    id: c.remote?.id ?? c.id,
    owner: c.owner ?? '',
    link_code: '',
    title: c.name,
    description: c.description,
    tags: c.tags ?? [],
    parts: c.parts,
    doc,
    picture_path: c.picturePath,
    visibility: 'private',
    remix_of: c.remixOf ?? null,
    is_remix: !!(c.remixed || c.remixOf),
    like_count: 0,
    remix_count: 0,
    created_at: new Date(c.created).toISOString(),
    updated_at: c.synced ?? new Date(c.changed).toISOString(),
    maker: null,
  });
  paintMineMeta(c, getAccount().profile?.username);
  onAccountChange((a) => {
    const now = getCircuit(id);
    if (a.ready && now) paintMineMeta(now, a.profile?.username);
  });
  // The picture this browser took, newer than the account's.
  if (c.picture)
    void readPicture(id).then((jpeg) => {
      if (!jpeg) return;
      const pic = $('pic');
      pic.querySelectorAll(':scope > img, :scope > svg.part').forEach((n) => n.remove());
      const img = h('img', { alt: '' });
      showWhenLoaded(img);
      img.src = jpeg;
      pic.prepend(img);
    });
  // As on your shared circuits' pages: Edit, and ⋯ with what My circuits' cards have. Nobody else can
  // see it, so there's no like or link to copy.
  const go = $<HTMLAnchorElement>('go');
  go.href = `/app/?open=${encodeURIComponent(id)}`;
  go.innerHTML = `${iconHTML('edit')}Edit`;
  for (const hide of ['like', 'copy']) $(hide).hidden = true;
  const ui = getDialogs();
  $('menu-more').replaceChildren(
    menuItem('Details', () => ui.openEdit(id), 'edit'),
    menuItem('Share', () => ui.openShare(id), 'share'),
    menuItem('Duplicate', () => duplicateMine(id), 'duplicate'),
    menuItem('Delete', () => askDeleteMine(id), 'trash', true),
  );
  $('more-w').hidden = false;
  $('acts').hidden = false;
  $('play').addEventListener('click', play);
  $('schem-btn').addEventListener('click', () => void openSchematic());
  $('csv').addEventListener('click', partsFile);
  // Renamed, or shared from here: the page follows.
  onCircuitsChange(() => {
    const now = getCircuit(id);
    if (!now) return;
    if (now.remote && now.visibility !== 'me') return location.replace(`/c/${now.remote.code}`);
    const title = now.name.trim() || 'Untitled circuit';
    $('title').textContent = title;
    document.title = `${title} – Bredbord`;
    $('desc').textContent = now.description.trim();
    $('desc').hidden = !now.description.trim();
    paintMineMeta(now, getAccount().profile?.username);
  });
  startSync();
  paintIcons();
  done();
  playIfAsked();
}

/** Your own circuit that isn't shared: Only me once it's in your account, Kept in this browser until then. */
function paintMineMeta(c: { changed: number; owner?: string | null }, username?: string): void {
  const changed = c.changed;
  const maker = $('maker');
  maker.classList.add('mine-meta');
  const where = c.owner ? `${iconHTML('lock', true)}Only me` : `${iconHTML('browser', true)}Kept in this browser`;
  const details = h(
    'span',
    {},
    `, changed ${ago(new Date(changed).toISOString())}${username ? ' by ' : ''}`,
    ...(username ? [h('a', { href: `/u/${encodeURIComponent(username)}` }, username)] : []),
  );
  maker.replaceChildren(h('span', { className: 'vis', innerHTML: where }), details);
}

function askDeleteMine(id: string): void {
  const c = getCircuit(id);
  if (!c) return;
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
        deleteCircuit(id);
        moveDeskOff(id);
        void syncNow().finally(() => location.replace('/mine'));
      }),
    ),
  ]);
  requestAnimationFrame(() => requestAnimationFrame(() => cancel?.focus()));
}

async function start(): Promise<void> {
  const mine = new URLSearchParams(location.search).get('mine');
  if (mine) return startMine(mine);
  const code = codeFromPath(location.pathname);
  if (!code) {
    gone('This isn’t a circuit link', 'Check that the whole link was copied, then try again.');
    return;
  }
  // Opened from a list: its row is here already, so the page is drawn now and checked after.
  const row = trail?.rows.find((r) => r.link_code === code);
  if (row) {
    draw(row);
    check(row.link_code);
  } else {
    trail = null;
    const result = await fetchCircuit(code);
    if (result.kind !== 'found') return goneFor(result.kind);
    draw(result.circuit);
  }
  wire();
  done();
  playIfAsked();
}

/**
 * The server's word on the circuit drawn from a list: its document and latest likes, or that it's gone
 * since. Stepped to, a gone one leaves the list and the step goes on past it.
 */
function check(code: string, dir: -1 | 0 | 1 = 0): void {
  const g = gen;
  void fetchCircuit(code).then((r) => {
    if (g !== gen) return;
    if (r.kind === 'missing') {
      const t = trail;
      const i = at();
      if (!dir || !t || i < 0) return goneFor('missing');
      t.rows.splice(i, 1);
      saveTrail(t);
      // Past it, or, at the end of the list, back to the one the step came from.
      const next = t.rows[dir > 0 ? i : i - 1] ?? t.rows[dir > 0 ? i - 1 : i];
      if (!next) return goneFor('missing');
      draw(next);
      return check(next.link_code, next === t.rows[dir > 0 ? i : i - 1] ? dir : 0);
    }
    if (r.kind !== 'found') return;
    current.doc = r.circuit.doc;
    paintParts(current);
    if (r.circuit.like_count !== current.like_count) {
      likeN += r.circuit.like_count - current.like_count;
      current.like_count = r.circuit.like_count;
      paintLike();
    }
  });
}

/** Puts `c` on the page, coming in from the side it was on when stepped to. */
function draw(c: RemoteCircuit, from: -1 | 0 | 1 = 0): void {
  gen++;
  current = c;
  stopPlayer();
  closeSchematic();
  $('shared').hidden = false;
  $('gone').hidden = true;
  const code = c.link_code;
  if (code && location.pathname !== `/c/${code}`) history.replaceState(null, '', `/c/${code}`);

  const title = c.title.trim() || 'Untitled circuit';
  document.title = `${title} – Bredbord`;
  $('title').textContent = title;

  paintMaker(c, false);
  paintFrom(c);

  const desc = $('desc');
  desc.textContent = c.description.trim();
  desc.hidden = !desc.textContent;

  const pic = $('pic');
  pic.querySelectorAll(':scope > img, :scope > svg.part').forEach((n) => n.remove());
  void fillPicture(pic, c);
  $('play').hidden = false;

  paintParts(c);

  likeOn = false;
  likeN = c.like_count;
  likeFor = '';
  paintLike();
  const a = getAccount();
  if (a.ready && !local) forAccount(a);

  const shared = $('shared');
  shared.classList.remove('from-l', 'from-r');
  if (from) {
    void shared.offsetWidth; // so the animation starts again on a second step the same way
    shared.classList.add(from < 0 ? 'from-l' : 'from-r');
  }
  if (local) return;
  paintSteps();
  ahead();
}

/**
 * The parts list: the breadboards first (a list's row carries them; otherwise they're read from the
 * circuit's document), then the parts, chips first.
 */
function paintParts(c: RemoteCircuit): void {
  const from = (c.doc as CircuitDoc | undefined)?.boards ?? c.boards;
  const boards = Array.isArray(from) ? boardsOf(from as CircuitDoc['boards']) : [];
  const list = [
    ...boards,
    ...partsInOrder(c.parts ?? {}).map(({ id, count }) => ({
      name: partName(id),
      picture: partPictureBody(id),
      count,
    })),
  ];
  const ul = $('parts');
  const rows = list.map(({ name, picture, count }) => {
    const li = document.createElement('li');
    li.innerHTML = `<svg viewBox="0 0 64 48" aria-hidden="true">${picture}</svg>`;
    const text = document.createElement('span');
    text.textContent = name;
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = `×\u00a0${count}`;
    li.append(text, n);
    return li;
  });
  ul.replaceChildren(...rows);
  $('parts-box').hidden = list.length === 0;
}

/** What's set up once for the page: the buttons act on whichever circuit is on it. */
function wire(): void {
  $('copy').addEventListener(
    'click',
    () =>
      void navigator.clipboard.writeText(linkFor(current.link_code)).then(
        () => copied($('copy')),
        () => toast('Couldn’t copy. The link is in the address bar'),
      ),
  );
  $('like').addEventListener('click', like);
  $('play').addEventListener('click', play);
  $('schem-btn').addEventListener('click', () => void openSchematic());
  $('csv').addEventListener('click', partsFile);
  onAccountChange((a) => a.ready && forAccount(a));
  onCircuitsChange(() => {
    if (local || !current) return;
    const uid = getAccount().session?.user.id;
    const here = uid ? allCircuits().find((x) => x.remote?.id === current.id && x.owner === uid) : undefined;
    if (!here) return;
    const title = here.name.trim() || 'Untitled circuit';
    current.title = here.name;
    current.description = here.description;
    current.visibility = here.visibility === 'me' ? 'private' : here.visibility;
    $('title').textContent = title;
    document.title = `${title} – Bredbord`;
    $('desc').textContent = here.description.trim();
    $('desc').hidden = !here.description.trim();
    paintSeen(true);
  });
  document
    .querySelectorAll<HTMLButtonElement>('[data-step]')
    .forEach((b) => b.addEventListener('click', () => void step(Number(b.dataset.step) as -1 | 1)));
  keysAndSwipes();
  paintIcons();
}

/** Edit or Remix, the ⋯ menu and the heart: they depend on who's signed in. */
function forAccount(a: Account): void {
  if (a.session) startSync();
  // Your own: Edit, the circuit itself. Someone else's: Remix, a copy of your own.
  const mine = a.session?.user.id === current.owner;
  const go = $<HTMLAnchorElement>('go');
  go.href = `/app/?${mine ? 'edit' : 'remix'}=${encodeURIComponent(current.link_code)}`;
  go.innerHTML = `${iconHTML(mine ? 'edit' : 'remix')}${mine ? 'Edit' : 'Remix'}`;
  go.dataset.tip = mine ? 'Open it to change it' : 'A copy of your own to change. This one stays as it is';
  moreMenu(current, a);
  paintSeen(mine);
  tellPlayer();
  $('acts').hidden = false;
  checkLiked(a);
}

/** On your own circuit, who can see it, in words (the ⋯ menu changes it). */
const SEEN: Record<RemoteCircuit['visibility'], [PixelIcon, string]> = {
  private: ['lock', 'Only me'],
  link: ['link', 'Anyone with the link'],
  public: ['globe', 'Public'],
};
function paintSeen(mine: boolean): void {
  paintMaker(current, mine);
}

function paintMaker(c: RemoteCircuit, mine: boolean): void {
  const maker = $('maker');
  const author = c.maker
    ? h('a', { href: `/u/${encodeURIComponent(c.maker.username)}` }, c.maker.username)
    : 'Someone on Bredbord';
  if (mine) {
    const [icon, word] = SEEN[c.visibility];
    maker.replaceChildren(
      h(
        'span',
        { className: `cmeta vis-${c.visibility}` },
        h('span', { className: 'vis', innerHTML: `${iconHTML(icon, true)}${word}` }),
      ),
      // A private circuit isn't shared with anyone: say when it last changed.
      `, ${c.visibility === 'private' ? `changed ${ago(c.updated_at)}` : `shared ${ago(c.created_at)}`} by `,
      author,
    );
  } else maker.replaceChildren(author, `, shared ${ago(c.created_at)}`);
}

/** What each remix was made from, asked for once. */
const originals = new Map<string, Promise<RemoteCircuit | null>>();

/**
 * Remixed from: the circuit this one was copied from, with its maker, linking to its page. A remix of a
 * remix credits the one it was copied from, whose own page credits the one before.
 */
function paintFrom(c: RemoteCircuit): void {
  const box = $('orig');
  box.hidden = true;
  if (!c.is_remix) return;
  const g = gen;
  // A deleted original leaves is_remix with nothing to point to.
  const id = c.remix_of ?? '';
  let p = id ? originals.get(id) : Promise.resolve(null);
  if (!p) {
    p = originalOf(id);
    originals.set(id, p);
    p.catch(() => originals.delete(id));
  }
  p.then(
    (o) => {
      if (g !== gen) return;
      const name = h('b', {}, o ? o.title.trim() || 'Untitled circuit' : 'Original removed');
      const pic = h('span', { className: 'fpic' });
      const text = h('span', { className: 'ftext' }, name);
      if (o) void fillPicture(pic, o);
      if (o?.maker) text.append(h('span', {}, o.maker.username));
      const open = o && o.visibility !== 'private';
      const row = open ? h('a', { className: 'fcard', href: `/c/${o.link_code}` }) : h('div', { className: 'fcard' });
      if (o) row.append(pic);
      row.append(text);
      box.replaceChildren(h('h2', {}, 'Remixed from'), row);
      box.hidden = false;
    },
    () => {}, // Offline: the rest of the page stands without it.
  );
}

/** The parts list as a file, from the circuit's document (fetched first if a list's row came without it). */
function partsFile(): void {
  const c = current;
  const title = c.title.trim() || 'Untitled circuit';
  if (c.doc) return downloadPartsCsv(c.doc as CircuitDoc, title);
  void fetchCircuit(c.link_code).then((r) => {
    if (r.kind === 'found' && r.circuit.doc) downloadPartsCsv(r.circuit.doc as CircuitDoc, title);
    else toast('Couldn’t get the parts list. Try again');
  });
}

// ---------- previous and next ----------

const at = (): number => (trail ? trail.rows.findIndex((r) => r.link_code === current.link_code) : -1);

function paintSteps(): void {
  const i = at();
  const on = !!trail && i >= 0 && (trail.rows.length > 1 || !!trail.feed);
  $('page').classList.toggle('stepping', on);
  document.querySelectorAll<HTMLElement>('.side, .byline .step').forEach((e) => (e.hidden = !on));
  if (!on || !trail) return;
  const rows = trail.rows;
  document.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
    const dir = Number(b.dataset.step);
    const to = rows[i + dir];
    const can = !!to || (dir > 0 && !!trail?.feed);
    const word = dir < 0 ? 'Previous' : 'Next';
    b.setAttribute('aria-label', to ? `${word}: ${to.title.trim() || 'Untitled circuit'}` : word);
    if (to) b.dataset.tip = to.title.trim() || 'Untitled circuit';
    else delete b.dataset.tip;
    if (can) b.removeAttribute('aria-disabled');
    else b.setAttribute('aria-disabled', 'true');
  });
}

let stepping = false;
async function step(dir: -1 | 1): Promise<void> {
  const t = trail;
  const i = at();
  if (!t || i < 0 || stepping) return;
  const j = i + dir;
  if (j < 0) return;
  if (j >= t.rows.length) {
    if (!t.feed) return;
    stepping = true;
    await moreOfTrail(t).catch(() => toast('Couldn’t load more. Try again'));
    stepping = false;
    if (j >= t.rows.length) return paintSteps();
  }
  closeMenus();
  draw(t.rows[j], dir);
  check(t.rows[j].link_code, dir);
}

/** The neighbours' pictures and documents, fetched while this one is looked at, so a step is instant. */
function ahead(): void {
  const t = trail;
  const i = at();
  if (!t || i < 0) return;
  const g = gen;
  const near = [t.rows[i + 1], t.rows[i - 1]].filter((r): r is RemoteCircuit => !!r);
  void import('../community/supabase').then(({ pictureUrl }) => {
    for (const r of near) {
      const src = pictureUrl(r.picture_path, r.updated_at);
      if (src) new Image().src = src;
    }
  });
  const later = (fn: () => void): void => {
    if ('requestIdleCallback' in window) requestIdleCallback(fn, { timeout: 1500 });
    else setTimeout(fn, 300);
  };
  later(() => {
    if (g !== gen) return;
    for (const r of near) void fetchCircuit(r.link_code);
    // Near the end of what's loaded: the next page, before it's asked for.
    if (t.feed && i >= t.rows.length - 2)
      void moreOfTrail(t).then(
        () => g === gen && paintSteps(),
        () => {},
      );
  });
}

/** ← and → step, as do a sideways swipe on a touch screen (not one from the screen's edges, the phone's own back). */
function keysAndSwipes(): void {
  const still = (): boolean =>
    !$('page').classList.contains('stepping') ||
    !!playing() ||
    !!document.getElementById('schem') ||
    !!document.querySelector('.modal.open');
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || still()) return;
    if ((e.target as Element).closest?.('input, textarea, select, [contenteditable], .menu')) return;
    if (e.key === 'ArrowLeft') void step(-1);
    else if (e.key === 'ArrowRight') void step(1);
  });
  let x0 = 0;
  let y0 = 0;
  let t0 = 0;
  let live = false;
  document.addEventListener(
    'touchstart',
    (e) => {
      const p = e.touches[0];
      live =
        e.touches.length === 1 &&
        p.clientX > 24 &&
        p.clientX < innerWidth - 24 &&
        !still() &&
        !(e.target as Element).closest?.('.menu');
      x0 = p.clientX;
      y0 = p.clientY;
      t0 = e.timeStamp;
    },
    { passive: true },
  );
  document.addEventListener(
    'touchend',
    (e) => {
      if (!live) return;
      live = false;
      const p = e.changedTouches[0];
      const dx = p.clientX - x0;
      const dy = p.clientY - y0;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy) && e.timeStamp - t0 < 700) void step(dx < 0 ? 1 : -1);
    },
    { passive: true },
  );
  document.addEventListener('touchcancel', () => (live = false), { passive: true });
}

// ---------- Play ----------

/** Long enough for the slowest connection to bring the player's first small piece. */
const PLAYER_MS = 20_000;

let stopPlayer: () => void = () => {};
/** Says again what the circuit is, once it's known whose it is. */
let tellPlayer: () => void = () => {};

/** Whether the address asks for the circuit to be played, and the address with that said or not. */
const asksToPlay = (): boolean => new URLSearchParams(location.search).has('play');
function playAddress(on: boolean): string {
  const rest = new URLSearchParams(location.search);
  rest.delete('play');
  const search = [rest.toString(), on ? 'play' : ''].filter(Boolean).join('&');
  return location.pathname + (search && `?${search}`);
}

/** What the player says next to the desk. */
function played(c: RemoteCircuit): PlayedCircuit {
  const uid = getAccount().session?.user.id;
  const own = local || (!!uid && uid === c.owner);
  const { username } = c.maker ?? {};
  const change = local ? $<HTMLAnchorElement>('go').href : `/app/?${own ? 'edit' : 'remix'}=${c.link_code}`;
  return {
    title: c.title.trim() || 'Untitled circuit',
    by: username ?? (local ? '' : 'someone on Bredbord'),
    byHref: username ? `/u/${encodeURIComponent(username)}` : null,
    when: local ? '' : `shared ${ago(c.created_at)}`,
    description: c.description.trim(),
    changeHref: change,
    own,
    remix: c.is_remix,
  };
}

/** Play: Back takes it away again, as it would a page of its own. */
function play(): void {
  history.pushState({ bredbord: 'play' }, '', playAddress(true));
  openPlayer();
}

function playIfAsked(): void {
  if (asksToPlay()) openPlayer();
}

const playing = (): Element | null => document.querySelector('.player');

window.addEventListener('popstate', () => {
  if (!current) return;
  // Played, left, and another stepped to: forward again is about the one before, which isn't on the page any more.
  if (!local && codeFromPath(location.pathname) !== current.link_code) location.reload();
  else if (!asksToPlay()) stopPlayer();
  else if (!playing()) openPlayer();
});

/** Back from the player's own button: the step Play made in the history is used up, if it's there. */
function leavePlayer(): void {
  const player = playing();
  const leave = (): void => {
    if (!player?.isConnected) return;
    history.replaceState(null, '', playAddress(false));
    stopPlayer();
  };
  if ((history.state as { bredbord?: string } | null)?.bredbord !== 'play') return leave();
  history.back();
  // A page that a board on the desk served has steps of its own in the history, and that was one of them.
  window.setTimeout(leave, 400);
}

/** The circuit running over the whole page, in a frame, so that none of the desk is fetched until it's asked for. */
function openPlayer(): void {
  stopPlayer();
  closeSchematic();
  closeMenus();
  const c = current;
  const about = played(c);
  const frame = document.createElement('iframe');
  frame.title = `${about.title}, running`;
  frame.allow = 'fullscreen; autoplay';
  const words = h('p', { role: 'status' }, `Opening “${about.title}”`);
  const again = button('Try again', 'primary', () => openPlayer());
  again.hidden = true;
  const wait = h('div', { className: 'pwait' }, words, h('div', {}, button('Back', 'btn', leavePlayer), again));
  const box = h('section', { className: 'player' }, frame, wait);
  box.setAttribute('aria-label', about.title);

  const send = (m: ToPlayer): void => frame.contentWindow?.postMessage(m, location.origin);
  const isLate = (): void => {
    words.textContent = 'It didn’t load. Check your connection and try again.';
    again.hidden = false;
  };
  let late = window.setTimeout(isLate, PLAYER_MS);
  // It says it's ready before it has loaded: loaded and still silent, it's a browser's error page or part of it is missing.
  frame.addEventListener('load', () => {
    if (!wait.isConnected) return;
    window.clearTimeout(late);
    late = window.setTimeout(isLate, 1000);
  });
  const onMessage = (e: MessageEvent): void => {
    if (!isFrom(e, frame.contentWindow)) return;
    const m = e.data as FromPlayer;
    if (m.type === 'back') return leavePlayer();
    if (m.type === 'again') return openPlayer();
    if (m.type !== 'ready') return;
    window.clearTimeout(late);
    wait.remove();
    frame.focus();
    tellPlayer = () => send({ type: 'about', about: played(c) });
    tellPlayer();
    if (local) return send({ type: 'circuit', doc: c.doc });
    // As it is now: what a list's row came with may be older.
    void fetchCircuit(c.link_code).then((r) => {
      if (r.kind === 'found') send({ type: 'circuit', doc: r.circuit.doc });
      else send({ type: 'gone', why: r.kind === 'missing' ? 'missing' : 'offline' });
    });
  };
  window.addEventListener('message', onMessage);

  // The page under it can't be reached with the keyboard meanwhile, or scrolled.
  const under = [...document.body.children].filter((e): e is HTMLElement => e instanceof HTMLElement);
  for (const e of under) e.inert = true;
  document.body.classList.add('noscroll');
  frame.src = '/play/';
  document.body.append(box);
  stopPlayer = () => {
    stopPlayer = tellPlayer = () => {};
    window.clearTimeout(late);
    window.removeEventListener('message', onMessage);
    box.remove();
    for (const e of under) e.inert = false;
    document.body.classList.remove('noscroll');
    $('play').focus();
  };
}

// ---------- Schematic ----------

let schematic: SchematicView | null = null;

function closeSchematic(): void {
  schematic?.close();
  schematic = null;
}

async function openSchematic(): Promise<void> {
  const c = current;
  const g = gen;
  let doc = c.doc as CircuitDoc | undefined;
  if (!doc && c.link_code) {
    const r = await fetchCircuit(c.link_code);
    if (g !== gen) return;
    if (r.kind === 'found') {
      doc = r.circuit.doc as CircuitDoc;
      c.doc = doc;
    }
  }
  if (!doc) {
    toast('Couldn’t get the schematic. Try again');
    return;
  }
  closeSchematic();
  const title = c.title.trim() || 'Untitled circuit';
  schematic = new SchematicView(
    document.body,
    { doc },
    () => title,
    (open) => {
      document.body.classList.toggle('noscroll', open);
      if (!open) schematic = null;
    },
    0,
  );
  schematic.open();
}

// ---------- the heart ----------

let likeOn = false;
let likeN = 0;
/** Whose like was last looked up, for which circuit. */
let likeFor = '';

/** The heart and its count; after a click (`from`, the count before) the heart pops and the count rolls. */
function paintLike(from?: number): void {
  const b = $<HTMLButtonElement>('like');
  b.innerHTML = `${iconHTML(likeOn ? 'heartf' : 'heart')}<span class="n"></span>`;
  const n = b.querySelector<HTMLElement>('.n')!;
  if (from === undefined) n.textContent = String(likeN);
  else {
    roll(n, from, likeN);
    if (likeOn) pop(b.firstElementChild);
  }
  b.setAttribute('aria-pressed', String(likeOn));
  b.setAttribute('aria-label', `${likeOn ? 'Liked' : 'Like'}, ${likeN} ${likeN === 1 ? 'like' : 'likes'}`);
}

function checkLiked(a: Account): void {
  const uid = a.session?.user.id ?? null;
  const key = `${uid}/${current.id}`;
  if (key === likeFor) return;
  likeFor = key;
  if (!uid) {
    likeOn = false;
    return paintLike();
  }
  const g = gen;
  void liked(current.id).then((yes) => {
    if (g !== gen) return;
    likeOn = yes;
    paintLike();
  });
}

/** Signed out, it asks to sign in first; the count changes at once and goes back if saving fails. */
function like(): void {
  if (!getAccount().profile) return account.open();
  const c = current;
  const g = gen;
  const on = !likeOn;
  const from = likeN;
  likeOn = on;
  likeN += on ? 1 : -1;
  c.like_count += on ? 1 : -1;
  paintLike(from);
  setLiked(c.id, on).catch(() => {
    c.like_count -= on ? 1 : -1;
    if (g === gen) {
      likeOn = !on;
      likeN -= on ? 1 : -1;
      paintLike();
    }
    toast('That didn’t work. Try again');
  });
}

/**
 * The ⋯ menu: My circuits' actions (Details, Share, Duplicate, Delete) on your own circuit; Report (and
 * Hide for the admin) on others.
 */
function moreMenu(c: RemoteCircuit, a: Account): void {
  const menu = $('menu-more');
  const wrap = $('more-w');
  if (!a.ready) return;
  const mine = a.session?.user.id === c.owner;
  const kids: Node[] = [];
  if (mine) {
    const openMineDialog = (fn: (localId: string) => void): void => {
      const uid = getAccount().session?.user.id;
      const find = () => (uid ? allCircuits().find((x) => x.remote?.id === c.id && x.owner === uid) : undefined);
      const here = find();
      if (here) return fn(here.id);
      void syncNow().then(() => {
        const synced = find();
        if (synced) fn(synced.id);
        else toast('Couldn’t load this circuit’s details. Try again');
      });
    };
    const ui = getDialogs();
    kids.push(
      menuItem('Details', () => openMineDialog((id) => ui.openEdit(id)), 'edit'),
      menuItem('Share', () => openMineDialog((id) => ui.openShare(id)), 'share'),
      menuItem('Duplicate', () => openMineDialog(duplicateMine), 'duplicate'),
      menuItem('Delete', () => confirmDelete(c), 'trash', true),
    );
  } else {
    kids.push(menuItem('Report', () => (getAccount().profile ? askReport(c) : account.open())));
    if (a.profile?.is_admin) kids.push(menuItem('Hide', () => hide(c)));
  }
  menu.replaceChildren(...kids);
  paintIcons(menu);
  wrap.hidden = false;
}

function askReport(c: RemoteCircuit): void {
  let reason = '';
  dialog((close) => {
    const send = button('Report', 'primary', () => {
      if (!reason) return;
      send.disabled = true;
      report(c.id, reason).then(
        () => {
          close();
          toast('Reported. Thank you');
        },
        () => {
          send.disabled = false;
          toast('That didn’t work. Try again');
        },
      );
    });
    send.disabled = true;
    const choices = (
      [
        ['spam', 'It’s spam'],
        ['offensive', 'It’s offensive'],
      ] as const
    ).map(([v, label]) => {
      const b = button(label, 'choice', () => {
        reason = v;
        for (const x of choices) x.classList.toggle('on', x === b);
        send.disabled = false;
      });
      return b;
    });
    return [
      h('h3', {}, 'Report this circuit?'),
      h('div', { className: 'reasons' }, ...choices),
      h('div', { className: 'dlg-b' }, h('span', { className: 'grow' }), button('Cancel', 'btn', close), send),
    ];
  });
}

function hide(c: RemoteCircuit): void {
  setHidden(c.id, true).then(
    () => {
      toast('Hidden');
      gone('This circuit is hidden', 'It’s out of Community, and its link shows nothing now.');
    },
    () => toast('That didn’t work. Try again'),
  );
}

/**
 * Delete on your own shared circuit's page. Kept in this browser's list (as it is once signed in here),
 * it goes to Deleted like any other; otherwise it's deleted in the account straight away.
 */
function confirmDelete(c: RemoteCircuit): void {
  const uid = getAccount().session?.user.id;
  const here = uid ? allCircuits().find((x) => x.remote?.id === c.id && x.owner === uid) : undefined;
  if (here) {
    let cancel: HTMLButtonElement | null = null;
    dialog((close) => [
      h('h3', {}, `Delete “${c.title.trim() || 'Untitled circuit'}”?`),
      h('p', {}, deleteNote(here)),
      h(
        'div',
        { className: 'dlg-b' },
        h('span', { className: 'grow' }),
        (cancel = button('Cancel', 'btn', close)),
        button('Delete', 'primary bad', () => {
          close();
          deleteCircuit(here.id);
          moveDeskOff(here.id);
          void syncNow().finally(() => location.replace('/mine'));
        }),
      ),
    ]);
    requestAnimationFrame(() => requestAnimationFrame(() => cancel?.focus()));
    return;
  }
  let working = false;
  dialog(
    (close) => {
      const go = button('Delete', 'primary bad', () => {
        working = true;
        go.disabled = true;
        deleteShared(c).then(
          () => {
            close();
            const me = getAccount().profile;
            location.href = me ? `/u/${encodeURIComponent(me.username)}` : '/community';
          },
          () => {
            working = false;
            go.disabled = false;
            toast('It wasn’t deleted. Try again');
          },
        );
      });
      return [
        h('h3', {}, `Delete “${c.title.trim() || 'Untitled circuit'}”?`),
        h(
          'p',
          {},
          'It’s deleted from your account and your devices, and its link stops working. This can’t be undone.',
        ),
        h('div', { className: 'dlg-b' }, h('span', { className: 'grow' }), button('Cancel', 'btn', close), go),
      ];
    },
    () => working,
  );
}

void start();
