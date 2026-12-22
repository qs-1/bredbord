// The account button at the top right (the desk's bar and the website's pages): the person's part
// picture, opening a small menu headed by your picture and name (your public page), then My circuits
// (/mine, every one), Edit profile, Moderation for the admin, and Sign out. Signed out it's a plain
// picture whose menu has My circuits (this browser's) and Sign in, which opens a dialog with Google's
// button and, the first time, a name to pick (the website's pages show a Sign in button instead).
// Sign in is left out when this copy of the site can't sign anyone in.

import {
  canSignIn,
  cleanName,
  createProfile,
  getAccount,
  nameProblem,
  onAccountChange,
  prepareSignIn,
  showGoogleButton,
  signOut,
  startAccount,
  type Account,
} from '../community/account';
import { partPictureBody } from './part-picture';
import { icon, pxSVG } from './px';

export const pic = (id: string): string => `<svg viewBox="0 0 64 48" aria-hidden="true">${partPictureBody(id)}</svg>`;

/** The picture of someone not signed in: the plain person icon, on whole pixels, in the pictures' frame. */
const ANON = `<span class="anon">${pxSVG('person')}</span>`;

export const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export class AccountUI {
  private readonly button: HTMLButtonElement;
  private readonly modal: HTMLDivElement;
  private readonly dlg: HTMLDivElement;
  /** Your public page, with Edit profile. */
  private readonly circuits: HTMLAnchorElement;
  private readonly profile: HTMLAnchorElement;
  private readonly profileSep: HTMLDivElement;
  private readonly moderation: HTMLAnchorElement;
  private readonly signIn: HTMLButtonElement;
  private readonly signOut: HTMLButtonElement;
  private busy = false;
  private problem = '';
  private lastFocus: HTMLElement | null = null;

  /**
   * `bar` gets the button, before its main menu or its `.after-acct` if it has one. `newTab`: Profile and Moderation
   * open in a new tab (from the desk, so the circuit stays open).
   */
  constructor(
    bar: HTMLElement,
    private readonly toast: (message: string, ms?: number) => void,
    newTab = false,
  ) {
    // Its place held while the sign-in is read, so nothing in the bar moves. It opens its menu through
    // data-menu (menus.ts).
    this.button = h('button', { className: 'acct-b pic waiting', id: 'account', innerHTML: ANON });
    this.button.dataset.menu = 'acct';
    this.button.setAttribute('aria-haspopup', 'menu');
    this.button.setAttribute('aria-expanded', 'false');
    this.circuits = h('a', { className: 'mi', href: '/mine' }, icon('list', true), 'My circuits');
    // Your picture and name head the menu, opening your page.
    this.profile = h('a', { className: 'mi me-mi', href: '/mine', hidden: true });
    this.profileSep = h('div', { className: 'msep', hidden: true });
    this.moderation = h('a', { className: 'mi', href: '/account', hidden: true }, icon('warn', true), 'Moderation');
    for (const a of [this.circuits, this.profile, this.moderation])
      if (newTab) Object.assign(a, { target: '_blank', rel: 'noopener' });
    this.signIn = h('button', { className: 'mi', hidden: !canSignIn }, icon('signin', true), 'Sign in');
    this.signIn.addEventListener('pointerenter', prepareSignIn);
    this.signIn.addEventListener('focus', prepareSignIn);
    this.signIn.addEventListener('click', () => this.open());
    this.signOut = h('button', { className: 'mi', hidden: true }, icon('signout', true), 'Sign out');
    this.signOut.addEventListener('click', () => this.askSignOut());
    const items = [this.profile, this.circuits, this.moderation, this.signIn, this.signOut];
    for (const item of items) item.setAttribute('role', 'menuitem');
    const menu = h(
      'div',
      { className: 'menu right acct-menu', id: 'menu-acct' },
      this.profile,
      this.profileSep,
      this.circuits,
      this.moderation,
      h('div', { className: 'msep' }),
      this.signIn,
      this.signOut,
    );
    menu.setAttribute('role', 'menu');
    const wrap = h('div', { className: 'mw acct-w' }, this.button, menu);
    const before = bar.querySelector('[data-menu="main"]')?.closest('.mw') ?? bar.querySelector('.after-acct');
    bar.insertBefore(wrap, before ?? null);

    this.dlg = h('div', { className: 'dlg acct' });
    this.dlg.setAttribute('role', 'dialog');
    this.dlg.setAttribute('aria-modal', 'true');
    this.dlg.setAttribute('aria-labelledby', 'acct-t');
    this.modal = h('div', { className: 'modal', id: 'acct' }, this.dlg);
    this.modal.addEventListener('pointerdown', (e) => {
      if (e.target === this.modal && !this.busy) this.close();
    });
    this.modal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.busy) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
    document.body.append(this.modal);

    if (!canSignIn) {
      this.paintButton({ ready: true, session: null, profile: null });
      // My circuits waits to hear that nobody is signed in, even where nobody can be.
      startAccount();
      return;
    }
    let wasSignedIn = false;
    onAccountChange((a) => {
      this.paintButton(a);
      if (this.isOpen) {
        if (a.session && a.profile) this.close();
        else this.render();
      }
      const signedIn = !!a.session;
      if (a.ready && signedIn && !wasSignedIn && !a.profile && !this.isOpen) this.open();
      wasSignedIn = signedIn;
    });
    startAccount();
  }

  private get isOpen(): boolean {
    return this.modal.classList.contains('open');
  }

  private paintButton(a: Account): void {
    // Before the saved sign-in is read, the profile this browser kept stands in for it.
    const me = a.profile && (a.session || !a.ready) ? a.profile : null;
    this.button.className = `acct-b pic${!me && !a.ready ? ' waiting' : ''}`;
    this.button.innerHTML = me ? pic(me.picture) : ANON;
    this.button.dataset.tip = me ? me.username : 'Account';
    this.button.setAttribute('aria-label', me ? `Account: ${me.username}` : 'Account');
    const page = me ? `/u/${encodeURIComponent(me.username)}` : '';
    this.profile.hidden = this.profileSep.hidden = !me;
    this.profile.href = page || '/mine';
    if (me) {
      this.profile.innerHTML = pic(me.picture);
      this.profile.append(h('span', { className: 'who-n' }, me.username));
    }
    this.moderation.hidden = !me?.is_admin;
    this.signIn.hidden = !!me || !canSignIn;
    this.signOut.hidden = !me;
  }

  /** Opens the sign-in dialog (or, signed in without a name yet, the name step). */
  open(): void {
    if (getAccount().profile) return;
    this.problem = '';
    this.lastFocus = document.activeElement as HTMLElement | null;
    const ready = this.render();
    const show = (): void => {
      if (this.modal.classList.contains('open') || this.shown !== ready) return;
      this.modal.classList.add('open');
      queueMicrotask(() => this.dlg.querySelector<HTMLElement>('input, .primary, button')?.focus());
    };
    this.shown = ready;
    // Sign in waits for Google's button, so the dialog doesn't open empty and fill in after.
    if (ready) void ready.then(show);
    else show();
  }

  /** What open() is waiting on before it shows the dialog. */
  private shown: Promise<void> | undefined;

  /** "Sign out?" in the same dialog, so it isn't one tap away by mistake. */
  askSignOut(): void {
    this.lastFocus = document.activeElement as HTMLElement | null;
    const btn = (label: string, cls: string, fn: () => void): HTMLButtonElement => {
      const b = h('button', { className: cls }, label);
      b.addEventListener('click', fn);
      return b;
    };
    this.dlg.replaceChildren(
      h('h3', { id: 'acct-t' }, 'Sign out?'),
      h('p', {}, 'My circuits stay in your account. They leave this browser until you sign in again.'),
      h(
        'div',
        { className: 'dlg-b' },
        h('span', { className: 'grow' }),
        btn('Cancel', 'btn', () => this.close()),
        btn('Sign out', 'primary', () => {
          this.close();
          void signOut()
            .then(() => this.toast('Signed out'))
            .catch(() => this.toast('Couldn’t sign out. Try again'));
        }),
      ),
    );
    this.modal.classList.add('open');
    queueMicrotask(() => this.dlg.querySelector<HTMLElement>('.primary')?.focus());
  }

  private close(): void {
    this.shown = undefined;
    this.modal.classList.remove('open');
    this.lastFocus?.focus?.();
  }

  private fail(e: unknown): void {
    this.problem = e instanceof Error ? e.message : 'That didn’t work. Try again';
    this.busy = false;
    this.render();
  }

  private render(): Promise<void> | undefined {
    const a = getAccount();
    const problem = h('p', { className: 'acct-err', hidden: !this.problem }, this.problem);
    problem.setAttribute('role', 'alert');
    const btn = (label: string, cls: string, fn: () => void): HTMLButtonElement => {
      const b = h('button', { className: cls, disabled: this.busy }, label);
      b.addEventListener('click', fn);
      return b;
    };
    const row = (...kids: Node[]): HTMLDivElement => h('div', { className: 'dlg-b' }, ...kids);
    const grow = (): HTMLSpanElement => h('span', { className: 'grow' });

    if (!a.session) {
      const slot = h('div', { className: 'acct-g' });
      slot.setAttribute('aria-busy', 'true');
      this.dlg.replaceChildren(
        h('h3', { id: 'acct-t' }, 'Sign in'),
        h(
          'p',
          { className: 'acct-small' },
          'What’s kept and how to delete it: ',
          h('a', { href: '/privacy', target: '_blank', rel: 'noopener' }, 'Privacy'),
          '.',
        ),
        slot,
        problem,
        row(
          grow(),
          btn('Cancel', 'btn', () => this.close()),
        ),
      );
      // Never waits more than 2 s, so a slow Google still lets the dialog open (and fill in after).
      const drawn = showGoogleButton(slot, (p) => {
        if (p) this.fail(new Error(p));
      })
        .then(() => slot.setAttribute('aria-busy', 'false'))
        .catch((e: unknown) => {
          slot.textContent = '';
          slot.setAttribute('aria-busy', 'false');
          problem.textContent = e instanceof Error ? e.message : 'Google sign-in isn’t available';
          problem.hidden = false;
        });
      return Promise.race([drawn, new Promise<void>((r) => setTimeout(r, 2000))]);
    }

    const input = h('input', { className: 'inp', maxLength: 20, autocomplete: 'off', spellcheck: false });
    input.setAttribute('aria-label', 'Name');
    const go = (): void => {
      const name = cleanName(input.value);
      const bad = nameProblem(name);
      if (bad) return this.fail(new Error(bad));
      this.busy = true;
      this.problem = '';
      createProfile(name).then(
        () => {
          this.busy = false;
          this.toast(`Signed in as ${name}`);
        },
        (e: unknown) => this.fail(e),
      );
    };
    input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    this.dlg.replaceChildren(
      h('h3', { id: 'acct-t' }, 'Pick a name'),
      h(
        'p',
        {},
        'It’s shown on circuits you share. 3 to 20 lower-case letters, numbers, spaces or _. You can change it later.',
      ),
      input,
      problem,
      row(
        btn('Sign out', 'btn quiet', () => void signOut().then(() => this.close())),
        grow(),
        btn(this.busy ? 'Saving…' : 'Continue', 'primary', go),
      ),
    );
  }
}
