// /mine: every circuit you have, kept in this browser or in your account, as cards. A card opens its
// circuit on the desk; its ⋯ menu has Open, Edit details, Share and Delete. Edit and Share are the
// desk's own dialogs (circuits-ui.ts). Signed in, the account's circuits come down as on the desk.

import { startSite, button, dialog, h, iconHTML } from './site';
import {
  deleteCircuit,
  listCircuits,
  moveDeskOff,
  onCircuitsChange,
  renameCircuit,
  type CircuitInfo,
} from '../app/circuits';
import { startSync, syncNow } from '../community/sync';
import { CircuitsUI } from '../ui/circuits-ui';
import { partPictureBody, partsInOrder } from '../ui/part-picture';
import { pxSVG, type PixelIcon } from '../ui/px';

const account = startSite();
const $ = (id: string): HTMLElement => document.getElementById(id)!;
const at = (id: string, more = ''): string => `/app/?open=${encodeURIComponent(id)}${more}`;

const circuits = new CircuitsUI({
  signIn: () => account.open(),
  toast: () => undefined,
  rename: (id, name) => renameCircuit(id, name),
  // Framing the picture needs the desk: it opens there with Edit up again.
  frame: (id) => location.assign(at(id, '&details')),
});

type Show = 'all' | 'shared' | 'remixes';
const SHOW: [Show, string][] = [
  ['all', 'All'],
  ['shared', 'Shared'],
  ['remixes', 'Remixes'],
];
let show: Show = 'all';
let query = '';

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

function picture(c: CircuitInfo): HTMLElement {
  const box = h('div', { className: 'cpic' });
  const drawing = (): void => {
    const first = partsInOrder(c.parts)[0];
    const body = first ? partPictureBody(first.id) : '';
    if (body)
      box.insertAdjacentHTML('afterbegin', `<svg class="part" viewBox="0 0 64 48" aria-hidden="true">${body}</svg>`);
  };
  if (!c.picturePath) {
    drawing();
    return box;
  }
  void import('../community/supabase').then(({ pictureUrl }) => {
    const src = pictureUrl(c.picturePath, c.synced ?? undefined);
    if (!src) return drawing();
    const img = h('img', { alt: '', decoding: 'async', loading: 'lazy' });
    img.onload = () => img.classList.add('in');
    img.onerror = () => {
      img.remove();
      drawing();
    };
    img.src = src;
    box.append(img);
  });
  return box;
}

function askDelete(c: CircuitInfo): void {
  let cancel: HTMLButtonElement | null = null;
  dialog((close) => [
    h('h3', {}, `Delete “${c.name}”?`),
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
      }),
    ),
  ]);
  // Enter mustn't delete: the safe choice has the focus (the dialog gives it to Delete at first).
  requestAnimationFrame(() => requestAnimationFrame(() => cancel?.focus()));
}

function card(c: CircuitInfo): HTMLElement {
  const [icon, word] = VIS[c.visibility];
  const meta = h('p', { className: `cmeta vis-${c.visibility}` });
  meta.innerHTML = `<span class="vis">${iconHTML(icon, true)}${word}</span>`;
  const sub = h('p', { className: 'cmeta' }, changed(c.changed));
  const link = h('a', { className: 'ccard', href: at(c.id) }, picture(c), h('h3', {}, c.name), meta, sub);

  const name = `c-${c.id}`;
  const more = h('button', { className: 'cmore', type: 'button', innerHTML: pxSVG('more') });
  more.dataset.menu = name;
  more.setAttribute('aria-label', `More for ${c.name}`);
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
    item('open', 'Open', () => location.assign(at(c.id))),
    item('edit', 'Edit details', () => circuits.openEdit(c.id)),
    item('share', 'Share', () => circuits.openShare(c.id)),
    item('trash', 'Delete', () => askDelete(c), true),
  );
  menu.setAttribute('role', 'menu');
  return h('div', { className: 'ccard-w mw' }, link, more, menu);
}

function newCard(): HTMLElement {
  const box = h('div', { className: 'cpic', innerHTML: iconHTML('plus') });
  return h('a', { className: 'ccard cnew', href: '/app/?new' }, box, h('h3', {}, 'New circuit'));
}

function render(): void {
  const q = query.trim().toLowerCase();
  const list = listCircuits().filter(
    (c) =>
      (show === 'all' || (show === 'shared' ? c.visibility !== 'me' : !!c.remixOf)) &&
      (!q || c.name.toLowerCase().includes(q)),
  );
  const filtered = show !== 'all' || !!q;
  $('grid').replaceChildren(...(filtered ? [] : [newCard()]), ...list.map(card));
  $('empty').hidden = !filtered || list.length > 0;
  $('show')
    .querySelectorAll<HTMLButtonElement>('.chip')
    .forEach((b) => {
      const on = b.dataset.show === show;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
}

for (const [value, label] of SHOW) {
  const b = h('button', { className: 'chip', type: 'button' }, label);
  b.dataset.show = value;
  b.setAttribute('role', 'radio');
  b.addEventListener('click', () => {
    show = value;
    render();
  });
  $('show').append(b);
}
$('q').addEventListener('input', (e) => {
  query = (e.target as HTMLInputElement).value;
  render();
});

onCircuitsChange(render);
startSync();
render();
document.body.classList.add('ready');
