// /u/<name>: a person's page, as in the app: their picture, name, when they joined, counts, and the
// circuits they've made public. Yours is the page as others see it, so nothing is listed twice (every
// circuit of yours is on My circuits, /mine), plus Edit profile, My circuits and Delete account.

import { startSite, card, h, pic, placeholders, plural } from './site';
import { icon } from '../ui/px';
import { PAGE, feed, profileByName } from '../community/community';
import { HAS_SUPABASE, nameProblem, onAccountChange, type Account } from '../community/account';
import type { Profile } from '../community/supabase';
import { keepTrail } from './browse';
import { confirmDelete, editProfile } from './profile-edit';

startSite();

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const m = /^\/u\/([^/]+)\/?$/.exec(location.pathname);
const name = m ? decodeURIComponent(m[1]).toLowerCase() : '';

const joined = (iso: string): string =>
  `Joined ${new Date(iso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`;

function gone(title: string, text: string): void {
  $('who').hidden = true;
  $('grid').hidden = true;
  $('gone-t').textContent = title;
  $('gone-p').textContent = text;
  $('gone').hidden = false;
  document.title = `${title} – Bredbord`;
  document.body.classList.add('ready');
}

const count = (n: number, one: string, many = `${one}s`): HTMLElement =>
  h('div', {}, h('b', {}, String(n)), h('span', {}, plural(n, one, many).replace(/^\d+ /, '')));

function header(who: Profile, counts: HTMLElement[], yours = false): void {
  $('who').replaceChildren(
    ...(yours
      ? editable(who)
      : [h('span', { className: 'me', innerHTML: pic(who.picture) }), h('h1', {}, who.username)]),
    h('p', { className: 'who-sub' }, joined(who.created_at)),
    h('div', { className: 'counts' }, ...counts),
  );
}

/** Your own picture and name open Edit profile: one small pen shows over the picture on hover of either
 * (and stays, in its corner, on touch screens). */
function editable(who: Profile): HTMLElement[] {
  const picture = h('button', { className: 'me who-pic', type: 'button', innerHTML: pic(who.picture) });
  picture.append(h('span', { className: 'pen-o' }, icon('edit')));
  picture.setAttribute('aria-label', 'Edit profile');
  picture.addEventListener('click', editProfile);
  const name = h('button', { className: 'who-name', type: 'button' }, who.username);
  name.setAttribute('aria-label', `${who.username}: Edit profile`);
  name.addEventListener('click', editProfile);
  return [h('div', { className: 'who-me' }, picture, h('h1', {}, name))];
}

/** What's only on your own page, besides Edit profile from the picture and name: Delete account, last
 * and out of the way. A new picture shows at once; a new name is a new address. */
function yoursToo(who: Profile, repaint: (me: Profile) => void): void {
  $('delete').hidden = false;
  document.body.classList.add('yours');
  $('delete').querySelector('button')!.addEventListener('click', confirmDelete);
  // From the old Settings page (/account): Edit profile is what it was.
  if (new URLSearchParams(location.search).has('settings')) {
    history.replaceState(null, '', location.pathname);
    editProfile();
  }
  let me = who;
  onAccountChange((a) => {
    if (a.profile?.id !== me.id) return;
    if (a.profile.username !== me.username) return location.replace(`/u/${encodeURIComponent(a.profile.username)}`);
    if (a.profile.picture !== me.picture) {
      me = a.profile;
      repaint(me);
    }
  });
}

/** Anyone's page, yours included: their public circuits, as everyone sees them. */
async function show(yours: Profile | null): Promise<void> {
  if (!HAS_SUPABASE) return gone('People’s pages aren’t available here', 'This copy of Bredbord isn’t connected.');
  if (nameProblem(name)) return gone('Nobody by that name', 'Check the address, then try again.');
  $('grid').replaceChildren(...placeholders(4));
  try {
    const who = yours ?? (await profileByName(name));
    if (!who) return gone('Nobody by that name', 'They may have changed their name or deleted their account.');
    document.title = `${who.username} – Bredbord`;
    const circuits = await feed({ sort: 'popular', owner: who.id }).catch(() => []);
    const likes = circuits.reduce((n, c) => n + c.like_count, 0);
    const remixes = circuits.reduce((n, c) => n + c.remix_count, 0);
    const paint = (me: Profile): void => {
      header(
        me,
        [count(circuits.length, 'circuit'), count(likes, 'like'), count(remixes, 'remix', 'remixes')],
        !!yours,
      );
      // Every circuit of yours, private ones too, is on My circuits.
      if (yours) $('who').append(h('a', { className: 'btn who-in', href: '/mine' }, 'My circuits'));
    };
    paint(who);
    $('grid').replaceChildren(...circuits.map((c) => card(c, false)));
    keepTrail(
      $('grid'),
      () => circuits,
      () => (circuits.length < PAGE ? null : { sort: 'popular', owner: who.id }),
    );
    $('none').textContent = yours ? 'None of your circuits are public yet.' : 'No public circuits yet.';
    $('none').hidden = circuits.length > 0;
    if (yours) yoursToo(who, paint);
    document.body.classList.add('ready');
  } catch {
    gone('Couldn’t load this page', 'Check your connection, then reload the page.');
  }
}

/** It's you: signed in as this name, or (until the sign-in is read) the name this browser kept. */
const isYou = (a: Account): boolean => a.profile?.username === name && (!!a.session || !a.ready);

let showing: 'yours' | 'theirs' | null = null;
let shownId: string | null = null;
onAccountChange((a) => {
  // Still you, renamed: yoursToo moves to the new address.
  if (showing === 'yours' && a.session && a.profile?.id === shownId) return;
  const want = isYou(a) ? 'yours' : a.ready ? 'theirs' : null;
  if (!want || want === showing) return;
  // Signed in or out while here: the page is drawn again for who's looking now.
  if (showing) return location.reload();
  showing = want;
  shownId = a.profile?.id ?? null;
  void show(want === 'yours' ? a.profile! : null);
});
