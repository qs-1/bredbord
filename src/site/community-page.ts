// /community: everyone's public circuits, most liked or newest first, filtered by tags and searched by
// title, 24 at a time. What's picked is kept in the address, so a search can be linked to and the
// back button returns to it.

import { startSite, card, h, placeholders, showWhenLoaded, toast } from './site';
import { PAGE, TAGS, feed, type FeedSort } from '../community/community';
import { EXAMPLE_LIST } from '../app/example-list';
import { HAS_SUPABASE } from '../community/account';
import { closeMenus } from '../ui/menus';
import { paintIcons } from '../ui/px';
import { keepTrail } from './browse';
import { keptFeed, sameRows } from '../community/feed-cache';
import { moveCards } from '../ui/motion';
import type { RemoteCircuit } from '../community/supabase';

startSite();

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const grid = $('grid');
const more = $<HTMLButtonElement>('more');
const empty = $('empty');
const search = $<HTMLInputElement>('q');
const sort = $<HTMLSelectElement>('sort');
const tagsButton = $<HTMLButtonElement>('tags-b');
const tagsMenu = $('menu-tags');

const params = new URLSearchParams(location.search);
let chosen = new Set((params.get('tags') ?? '').split(',').filter((t) => (TAGS as readonly string[]).includes(t)));
search.value = params.get('q') ?? '';
const askedSort = params.get('sort');
sort.value = askedSort === 'new' || askedSort === 'remixed' ? askedSort : 'popular';

// The built-in examples, as the app's From Bredbord row: each opens in the simulator.
$('examples').append(
  ...EXAMPLE_LIST.map((x, i) => {
    const img = h('img', { src: `/examples/${i}.jpg`, alt: '', loading: 'lazy', decoding: 'async' });
    showWhenLoaded(img);
    const a = h(
      'a',
      { className: 'ccard ex', href: `/app/?example=${i}` },
      h('div', { className: 'cpic' }, img),
      h('h3', {}, x.title),
    );
    return a;
  }),
);

const tagItems = TAGS.map((t) => {
  const b = h('button', { className: 'mi chk', type: 'button' });
  b.setAttribute('role', 'menuitemcheckbox');
  b.dataset.keep = '';
  b.innerHTML = '<span class="ic sm" data-ic="check"></span>';
  b.append(t);
  b.addEventListener('click', () => {
    if (chosen.has(t)) chosen.delete(t);
    else chosen.add(t);
    paintTags();
    void load(true);
  });
  return { t, b };
});
const clear = h('button', { className: 'mi', type: 'button' }, 'All tags');
clear.setAttribute('role', 'menuitem');
clear.addEventListener('click', () => {
  chosen = new Set();
  paintTags();
  closeMenus();
  void load(true);
});
tagsMenu.append(clear, h('div', { className: 'msep' }), ...tagItems.map((i) => i.b));
paintIcons(tagsMenu);

function paintTags(): void {
  for (const { t, b } of tagItems) b.setAttribute('aria-checked', String(chosen.has(t)));
  const list = [...chosen];
  tagsButton.querySelector('.v')!.textContent =
    list.length === 0 ? 'All tags' : list.length === 1 ? list[0] : `${list.length} tags`;
}
paintTags();

let page = 0;
let first = true;
let asked = 0;
let shown: RemoteCircuit[] = [];

// A circuit opened from here steps through what's shown, and on into the pages not loaded yet.
keepTrail(
  grid,
  () => shown,
  () => (more.hidden ? null : { sort: sort.value as FeedSort, tags: [...chosen], search: search.value }),
);

function remember(): void {
  const p = new URLSearchParams();
  if (search.value.trim()) p.set('q', search.value.trim());
  if (sort.value !== 'popular') p.set('sort', sort.value);
  if (chosen.size) p.set('tags', [...chosen].join(','));
  const q = p.toString();
  history.replaceState(null, '', q ? `?${q}` : location.pathname);
}

async function load(fresh: boolean): Promise<void> {
  if (!HAS_SUPABASE) {
    grid.replaceChildren();
    empty.textContent = 'Community isn’t available on this copy of Bredbord.';
    empty.hidden = false;
    more.hidden = true;
    return;
  }
  const ask = ++asked;
  const want = { sort: sort.value as FeedSort, tags: [...chosen], search: search.value };
  // What this browser last saw for the same choice, drawn at once; the fresh list replaces it only
  // if it's different.
  let kept: RemoteCircuit[] | null = null;
  if (fresh) {
    page = 0;
    remember();
    kept = keptFeed(want);
    if (kept) {
      grid.classList.add('still');
      draw(kept);
      first = false;
    }
    // The first time, grey cards hold the place; after that what's there dims while the new ones come,
    // so changing a filter doesn't flash.
    else if (first) grid.replaceChildren(...placeholders(8));
    else grid.classList.add('busy');
  }
  more.disabled = true;
  try {
    const rows = await feed({ ...want, page });
    if (ask !== asked) return;
    // Cards that arrive after grey ones rise in; ones redrawn from what was kept don't move.
    grid.classList.toggle('still', !first);
    first = false;
    grid.classList.remove('busy');
    if (fresh && kept && sameRows(kept, rows)) return;
    if (fresh) draw(rows);
    else {
      shown.push(...rows);
      grid.append(...rows.map((r) => card(r)));
    }
    more.hidden = rows.length < PAGE;
  } catch {
    if (ask !== asked) return;
    grid.classList.remove('busy');
    if (fresh) {
      grid.replaceChildren();
      shown = [];
      empty.textContent = 'Couldn’t load circuits. Check your connection, then reload the page.';
      empty.hidden = false;
    } else toast('Couldn’t load more. Try again');
  } finally {
    more.disabled = false;
  }
}

const cardKey = (el: Element): string | null => (el.classList.contains('cph') ? null : el.getAttribute('href'));

let emptyLater = 0;

/** Shows `rows` as the whole list (the first page). */
function draw(rows: RemoteCircuit[]): void {
  grid.classList.remove('busy');
  shown = [...rows];
  // Cards already showing move to their new places; new ones fade in, gone ones shrink away. Coming
  // back from no results, they fade in too (but not when the page first draws them).
  const going = moveCards(grid, () => grid.replaceChildren(...rows.map((r) => card(r))), cardKey, !first);
  more.hidden = rows.length < PAGE;
  window.clearTimeout(emptyLater);
  if (rows.length) {
    empty.hidden = true;
    return;
  }
  const words =
    search.value.trim() || chosen.size ? 'No circuits match. Try other words or tags.' : 'Nothing shared yet.';
  // Said once the cards that were there have gone.
  const say = (): void => {
    empty.textContent = words;
    empty.hidden = false;
  };
  if (going && empty.hidden) emptyLater = window.setTimeout(say, going);
  else say();
}

let typing = 0;
search.addEventListener('input', () => {
  window.clearTimeout(typing);
  typing = window.setTimeout(() => void load(true), 300);
});
search.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    window.clearTimeout(typing);
    void load(true);
  }
});
sort.addEventListener('change', () => void load(true));
more.addEventListener('click', () => {
  page++;
  void load(false);
});

void load(true).then(() => document.body.classList.add('ready'));
