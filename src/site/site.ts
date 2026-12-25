// What every page of the website shares (Lessons, Community, a circuit, a person, Account, Privacy): the top
// bar, and the links along the bottom; the page's own menus, dropdowns and tooltips; short messages; cards for circuits; and a plain
// dialog. The simulator isn't loaded on these pages, only at /app/.
//
// The top bar: the logo, then Lessons, Community and My circuits as plain links (the page you're on
// underlined), and on the right search (an icon that grows into a field over the links, searching
// Community; / opens it too), + New (New circuit, Open simulator, the examples) and you: your picture,
// or Sign in when signed out. On a phone the links go under ☰ and + New is just the plus.

import './site.css';
import { AccountUI, h, pic } from '../ui/account-ui';
import { closeMenus, installMenus } from '../ui/menus';
import { icon, logoSVG, paintIcons, snapPixels, type PixelIcon } from '../ui/px';
import { canSignIn, getAccount, onAccountChange, prepareSignIn, type Account } from '../community/account';
import { EXAMPLE_LIST } from '../app/example-list';
import { iconHTML } from './cards';
import { pixelText } from '../ui/pixel-text';

export { h, pic };
export { ago, card, fillPicture, iconHTML, placeholders, plural, showWhenLoaded } from './cards';

let toastNode: HTMLDivElement | null = null;
let toastTimer = 0;

export function toast(message: string, ms = 2400): void {
  if (!toastNode) {
    toastNode = h('div', { className: 'toast site-toast' });
    toastNode.setAttribute('role', 'status');
    toastNode.setAttribute('aria-live', 'polite');
    document.body.append(toastNode);
  }
  const t = toastNode;
  t.textContent = message;
  requestAnimationFrame(() => t.classList.add('show'));
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), ms);
}

/** Sets the page up: the bar, pixel headings (`svg[data-px]`), menus and icons. */
export function startSite(): AccountUI {
  snapPixels();
  const logo = document.getElementById('logo');
  if (logo) logoSVG(logo as unknown as SVGSVGElement);
  document.body.append(footer());
  document.querySelectorAll<SVGSVGElement>('svg[data-px]').forEach((svg) => pixelText(svg, svg.dataset.px ?? ''));
  const bar = document.getElementById('top')!;
  installMenus();
  buildBar(bar);
  paintIcons();
  // The account picture goes last in the bar.
  const account = new AccountUI(bar, toast);
  const signIn = h('button', { className: 'btn sign-in', type: 'button', hidden: true }, 'Sign in');
  signIn.addEventListener('pointerenter', prepareSignIn);
  signIn.addEventListener('focus', prepareSignIn);
  signIn.addEventListener('click', () => account.open());
  bar.append(signIn);
  // Signed out, Sign in takes the picture's place: its menu would only repeat My circuits.
  const paint = (a: Account): void => {
    const me = a.profile && (a.session || !a.ready) ? a.profile : null;
    bar.classList.toggle('out', !me);
    // Shown from the start unless this browser kept a profile, so it doesn't pop in on every page.
    signIn.hidden = !!me || !canSignIn;
  };
  paint(getAccount());
  onAccountChange(paint);
  aheadOnHover();
  return account;
}

/**
 * Pages are fetched ahead when a link is hovered or pressed (speculation rules, where the browser has
 * them), so the next page is there by the click. Only fetched, never run ahead: they talk to the
 * account.
 */
function aheadOnHover(): void {
  if (!HTMLScriptElement.supports?.('speculationrules')) return;
  const rules = document.createElement('script');
  rules.type = 'speculationrules';
  rules.textContent = JSON.stringify({
    prefetch: [{ source: 'document', where: { href_matches: '/*' }, eagerness: 'moderate' }],
  });
  document.head.append(rules);
}

const PAGES: [label: string, href: string][] = [
  ['Lessons', '/lessons'],
  ['Community', '/community'],
  ['My circuits', '/mine'],
];

/** The links along the bottom, the same as the landing page's (index.html). */
function footer(): HTMLElement {
  const mark = h('a', { className: 'mark', href: '/' });
  mark.setAttribute('aria-label', 'Bredbord home page');
  mark.innerHTML = '<svg data-px="Bredbord" viewBox="0 0 45 5" style="--w: 45" aria-hidden="true"></svg>';
  const nav = h(
    'nav',
    {},
    ...PAGES.map(([label, href]) => h('a', { href }, label)),
    h('a', { href: '/privacy' }, 'Privacy'),
    h('a', { href: 'https://github.com/qs-1/bredbord' }, 'GitHub'),
  );
  nav.setAttribute('aria-label', 'More');
  return h('footer', { className: 'foot' }, mark, nav, h('span', { className: 'lic' }, 'MIT licence'));
}

/** A menu item that's a link, as in the desk's menus. */
function linkItem(ic: PixelIcon, label: string, href: string): HTMLAnchorElement {
  const a = h('a', { className: 'mi', href }, icon(ic, true), label);
  a.setAttribute('role', 'menuitem');
  return a;
}

/** A button that opens the menu `menu-<name>` under it (menus.ts). */
function menuWrap(name: string, button: HTMLButtonElement, items: Node[], right = true): HTMLElement {
  button.dataset.menu = name;
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  const menu = h('div', { className: `menu${right ? ' right' : ''}`, id: `menu-${name}` }, ...items);
  menu.setAttribute('role', 'menu');
  return h('div', { className: 'mw' }, button, menu);
}

function buildBar(bar: HTMLElement): void {
  const here = location.pathname.replace(/\/$/, '') || '/';
  const home = bar.querySelector('.home')!;

  // The places, as plain links.
  const nav = h('nav', { className: 'pages' });
  nav.setAttribute('aria-label', 'Pages');
  for (const [label, href] of PAGES) {
    const a = h('a', { href }, label);
    if (here === href) {
      a.setAttribute('aria-current', 'page');
      // Its own element, so going to the other page it slides across (a view transition, site.css).
      a.append(h('span', { className: 'line' }));
    }
    nav.append(a);
  }
  home.after(nav);

  // On a phone the places go under ☰, before the logo.
  const burger = h('button', { className: 'ib burger', type: 'button', innerHTML: iconHTML('menu') });
  burger.setAttribute('aria-label', 'Pages');
  const burgerMenu = menuWrap(
    'pages',
    burger,
    [
      linkItem('book', 'Lessons', '/lessons'),
      linkItem('globe', 'Community', '/community'),
      linkItem('list', 'My circuits', '/mine'),
      h('div', { className: 'msep' }),
      linkItem('lock', 'Privacy', '/privacy'),
      linkItem('code', 'Source on GitHub', 'https://github.com/qs-1/bredbord'),
    ],
    false,
  );
  burgerMenu.classList.add('burger-w');
  bar.prepend(burgerMenu);

  // The page's own spacer and the old Open simulator link: + New has it now.
  bar.querySelectorAll(':scope > .grow, :scope > .sim').forEach((n) => n.remove());

  // Search: an icon that grows into a field leftwards, over the links, with ✕ where the icon was, so
  // the same spot opens and closes it. + New and you stay.
  const find = h('button', { className: 'ib find', type: 'button', innerHTML: iconHTML('search') });
  find.setAttribute('aria-label', 'Search');
  find.dataset.tip = 'Search  /';
  const field = h('input', {
    type: 'search',
    placeholder: 'Search circuits',
    autocomplete: 'off',
    spellcheck: false,
  });
  field.setAttribute('aria-label', 'Search circuits');
  const shut = h('button', { className: 'ib', type: 'button', innerHTML: iconHTML('close') });
  shut.setAttribute('aria-label', 'Close search');
  const form = h(
    'form',
    { className: 'tsearch', role: 'search' },
    h('span', { innerHTML: iconHTML('search') }),
    field,
    shut,
  );
  const glass = form.firstElementChild as HTMLElement;
  const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let growing: Animation[] = [];
  /** Opens (or, backwards, closes) the field out of the icon: it grows from the icon's own square, the
   * magnifier riding its left edge, and ✕ turns in where the magnifier was. */
  const grow = (backwards: boolean): Promise<void> => {
    growing.forEach((a) => a.cancel());
    if (still()) return Promise.resolve();
    const run = {
      duration: 240,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      direction: backwards ? 'reverse' : 'normal',
    } as const;
    const span = form.offsetWidth - shut.offsetWidth;
    growing = [
      form.animate({ clipPath: [`inset(0 0 0 ${span}px round 999px)`, 'inset(0 0 0 0 round 999px)'] }, run),
      glass.animate({ transform: [`translateX(${span - glass.offsetLeft}px)`, 'none'] }, run),
      field.animate({ opacity: [0, 1] }, run),
      shut.animate({ transform: ['rotate(-90deg) scale(0.6)', 'none'], opacity: [0, 1] }, run),
    ];
    return growing[0].finished.then(
      () => undefined,
      () => undefined,
    );
  };
  /** From just after the logo (or the bar's edge on a phone) to the icon's right edge. */
  const place = (): void => {
    const box = bar.getBoundingClientRect();
    const icon = find.getBoundingClientRect();
    const narrow = matchMedia('(max-width: 640px)').matches;
    form.style.left = `${narrow ? 8 : home.getBoundingClientRect().right - box.left + 12}px`;
    // 2px past it, the field's own inner edge, so ✕ lands exactly on the icon.
    form.style.right = `${box.right - icon.right - 2}px`;
  };
  let isOpen = false;
  const close = (): void => {
    if (!isOpen) return;
    isOpen = false;
    const back = form.contains(document.activeElement);
    void grow(true).then(() => {
      if (isOpen) return;
      bar.classList.remove('searching');
      // Back on the icon, once it shows again, if the keyboard was in the field.
      if (back) find.focus();
    });
  };
  const open = (): void => {
    if (isOpen) return field.focus();
    isOpen = true;
    place();
    bar.classList.add('searching');
    field.value = here === '/community' ? (new URLSearchParams(location.search).get('q') ?? '') : '';
    field.focus();
    field.select();
    void grow(false);
  };
  find.addEventListener('click', open);
  shut.addEventListener('click', close);
  // A click anywhere else closes it, as a menu does.
  document.addEventListener('pointerdown', (e) => {
    if (isOpen && !form.contains(e.target as Node) && e.target !== find && !find.contains(e.target as Node)) close();
  });
  window.addEventListener('resize', () => isOpen && place());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = field.value.trim();
    location.assign(q ? `/community?q=${encodeURIComponent(q)}` : '/community');
  });
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    closeMenus();
    open();
  });
  bar.append(h('span', { className: 'grow' }), find, form);

  // + New: start something, from anywhere.
  const add = h('button', {
    className: 'btn add',
    type: 'button',
    innerHTML:
      '<span class="ic add-mark" aria-hidden="true"><span class="add-v"></span><span class="add-h"></span></span><span class="word">New</span>',
  });
  add.setAttribute('aria-label', 'New');
  const examples = EXAMPLE_LIST.map((ex, i) => linkItem('book', ex.title, `/app/?example=${i}`));
  bar.append(
    menuWrap('new', add, [
      linkItem('plus', 'New circuit', '/app/?new'),
      linkItem('launch', 'Open simulator', '/app/'),
      h('div', { className: 'msep' }),
      h('div', { className: 'mlabel' }, 'Examples'),
      ...examples,
    ]),
  );
}

/**
 * A small dialog in the desk's style. `body` builds its contents and gets `close`. Esc and a click
 * outside close it, except while `busy()` says something is being done. `cls` is added to the box.
 */
export function dialog(build: (close: () => void) => Node[], busy: () => boolean = () => false, cls = ''): () => void {
  const dlg = h('div', { className: `dlg ${cls}`.trim() });
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  const modal = h('div', { className: 'modal' }, dlg);
  const last = document.activeElement as HTMLElement | null;
  const close = (): void => {
    modal.classList.remove('open');
    window.setTimeout(() => modal.remove(), 200);
    last?.focus?.();
  };
  modal.addEventListener('pointerdown', (e) => e.target === modal && !busy() && close());
  modal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !busy()) {
      e.preventDefault();
      close();
    }
  });
  dlg.append(...build(close));
  const heading = dlg.querySelector('h3');
  if (heading) {
    heading.id = `dlg-${Math.random().toString(36).slice(2)}`;
    dlg.setAttribute('aria-labelledby', heading.id);
  }
  paintIcons(dlg);
  document.body.append(modal);
  requestAnimationFrame(() => {
    modal.classList.add('open');
    dlg.querySelector<HTMLElement>('input, .primary, button')?.focus();
  });
  return close;
}

export const button = (label: string, cls: string, fn: () => void): HTMLButtonElement => {
  const b = h('button', { className: cls, type: 'button' }, label);
  b.addEventListener('click', fn);
  return b;
};
