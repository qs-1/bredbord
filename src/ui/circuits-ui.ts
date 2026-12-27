// Share and Edit, as dialogs over the desk or the My circuits page. Share sets who can open a circuit
// (Only me, Anyone with the link, Public) and copies its link, like the app's sheet. Edit sets its
// title, description, tags and preview picture, and who can open it, like the app's Edit screen.

import {
  autoTags,
  changeCircuit,
  getCircuit,
  onCircuitsChange,
  rawCircuit,
  readCircuit,
  type Visibility,
} from '../app/circuits';
import { readPicture } from '../app/pictures';
import { aboutSecrets, secretsIn } from '../app/secrets';
import { PARTS } from '../engine/parts';
import { canSignIn, getAccount, onAccountChange } from '../community/account';
import { linkFor } from '../community/links';
import { push, setPicture } from '../community/sync';
import { h } from './account-ui';
import { partPictureBody, partsInOrder } from './part-picture';
import { copied } from './motion';
import { icon } from './px';

const VIS: Record<Visibility, string> = { me: 'Only me', link: 'Anyone with the link', public: 'Public' };

export interface CircuitsHost {
  signIn(): void;
  toast(message: string, ms?: number): void;
  /** Gives a circuit a new name (on the desk too, if it's the one there). */
  rename(id: string, name: string): void;
  /**
   * Frames the circuit's picture on the desk; `done` gets the picture, or null if called off. Away
   * from the desk (My circuits), it goes to the desk to do it and doesn't call `done`.
   */
  frame(id: string, done: (jpeg: string | null) => void): void;
}

/** Resolves once the saved sign-in has been read (at once, usually). */
const accountRead = (): Promise<void> =>
  new Promise((done) => {
    const off = onAccountChange((a) => {
      if (!a.ready) return;
      queueMicrotask(() => off());
      done();
    });
  });

const sameTags = (a: string[], b: string[]): boolean => a.length === b.length && a.every((t, i) => t === b[i]);

/** A dialog box over the desk, closed by Esc or a click outside. */
class Dialog {
  readonly modal: HTMLDivElement;
  readonly dlg: HTMLDivElement;
  busy = false;
  constructor(id: string, cls: string) {
    this.dlg = h('div', { className: `dlg ${cls}` });
    this.dlg.setAttribute('role', 'dialog');
    this.dlg.setAttribute('aria-modal', 'true');
    this.dlg.setAttribute('aria-labelledby', `${id}-t`);
    this.modal = h('div', { className: 'modal', id }, this.dlg);
    this.modal.addEventListener('pointerdown', (e) => e.target === this.modal && !this.busy && this.close());
    this.modal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.busy) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
    document.body.append(this.modal);
  }
  get isOpen(): boolean {
    return this.modal.classList.contains('open');
  }
  show(): void {
    this.modal.classList.add('open');
    queueMicrotask(() => this.dlg.querySelector<HTMLElement>('.primary, button')?.focus());
  }
  close(): void {
    this.modal.classList.remove('open');
  }
}

const button = (label: string, cls: string, fn: () => void, disabled = false): HTMLButtonElement => {
  const b = h('button', { className: cls, disabled }, label);
  b.addEventListener('click', fn);
  return b;
};

interface Editing {
  id: string;
  name: string;
  description: string;
  tags: string[];
  /** A tag typed but not added yet. Save adds it. */
  typing: string;
  problem: string;
}

export class CircuitsUI {
  private readonly share = new Dialog('share', 'share');
  private readonly edit = new Dialog('edit', 'edit');
  /** What Edit is showing, kept while the picture's framed on the desk. */
  private editing: Editing | null = null;
  private sharing: string | null = null;
  private shareProblem = '';
  /** Who can open it is being changed (from Share or from Edit). */
  private visBusy = false;
  /** Asked before it's shared: there seems to be a password in it. `v`: who was picked. */
  private unsure: { id: string; v: Visibility; says: string } | null = null;

  constructor(private readonly host: CircuitsHost) {
    onCircuitsChange(() => {
      if (this.share.isOpen && !this.visBusy) this.renderShare();
      if (this.edit.isOpen && !this.visBusy) this.redrawEditShare();
    });
    // Edit can be up before the sign-in is read (the desk opened from My circuits with it up).
    onAccountChange(() => {
      if (this.edit.isOpen && !this.edit.busy) this.renderEdit(true);
      if (this.share.isOpen && !this.visBusy) this.renderShare();
    });
  }

  openEdit(id: string): void {
    const c = getCircuit(id);
    if (!c) return;
    this.editing = {
      id,
      name: c.name,
      description: c.description,
      tags: c.tags ?? autoTags(c.parts),
      typing: '',
      problem: '',
    };
    this.unsure = null;
    this.shareProblem = '';
    this.renderEdit();
    this.edit.show();
  }

  /** `keepFocus`: drawn again under the person's typing, so the field they're in keeps the caret. */
  private renderEdit(keepFocus = false): void {
    const e = this.editing;
    const c = e ? getCircuit(e.id) : null;
    if (!e || !c) return this.edit.close();
    if (keepFocus && this.edit.dlg.contains(document.activeElement)) {
      // Only the picture and who can open it depend on the account: swap them and leave the fields alone.
      this.edit.dlg.querySelector('.edit-pic')?.replaceWith(this.editPicture(e.id));
      this.redrawEditShare();
      return;
    }
    const name = h('input', { className: 'inp', value: e.name, maxLength: 60 });
    name.setAttribute('aria-label', 'Title');
    name.addEventListener('input', () => (e.name = name.value));
    const description = h('textarea', { className: 'inp area', value: e.description, maxLength: 500, rows: 2 });
    description.setAttribute('aria-label', 'Description');
    description.addEventListener('input', () => (e.description = description.value));

    const tags = h('div', { className: 'tag-edit' });
    for (const tag of e.tags) {
      const b = h('button', { className: 'tagx', type: 'button' }, tag, h('span', { className: 'x' }, '×'));
      b.setAttribute('aria-label', `Remove ${tag}`);
      b.addEventListener('click', () => {
        e.tags = e.tags.filter((x) => x !== tag);
        this.renderEdit();
      });
      tags.append(b);
    }
    const add = h('input', { className: 'tag-add', placeholder: 'Add tag', maxLength: 24, value: e.typing });
    add.setAttribute('aria-label', 'Add tag');
    add.addEventListener('input', () => (e.typing = add.value));
    add.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ',') {
        ev.preventDefault();
        if (!this.addTyped(e)) return;
        this.renderEdit();
        this.edit.dlg.querySelector<HTMLInputElement>('.tag-add')?.focus();
      }
    });
    tags.append(add);

    const pic = this.editPicture(e.id);

    const parts: Node[] = [
      h('h3', { id: 'edit-t' }, 'Edit'),
      h('div', { className: 'flabel' }, 'Preview'),
      pic,
      h('div', { className: 'flabel' }, 'Title'),
      name,
      h('div', { className: 'flabel' }, 'Description'),
      description,
      h('div', { className: 'flabel' }, 'Tags'),
      tags,
      this.editShare(e.id),
    ];
    if (e.problem)
      parts.push(h('p', { className: 'acct-err', role: 'alert' } as Partial<HTMLParagraphElement>, e.problem));
    parts.push(
      h(
        'div',
        { className: 'dlg-b' },
        h('span', { className: 'grow' }),
        button('Cancel', 'btn', () => {
          this.editing = null;
          this.edit.close();
        }),
        button('Save', 'primary', () => this.saveEdit()),
      ),
    );
    this.edit.dlg.replaceChildren(...parts);
  }

  /**
   * The preview, as on the phone: the picture (or, without one yet, a drawing of the circuit's biggest
   * part) with Change under it, which frames a new one on the desk. The picture is kept in the
   * account, so signed out, Change asks to sign in first.
   */
  private editPicture(id: string): HTMLElement {
    const c = getCircuit(id);
    const box = h('div', { className: 'edit-pic-v' });
    const drawing = (): void => {
      const first = c ? partsInOrder(c.parts)[0] : undefined;
      const body = first ? partPictureBody(first.id) : '';
      if (body) box.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 64 48" aria-hidden="true">${body}</svg>`);
    };
    const show = (src: string, otherwise: () => void): void => {
      const img = h('img', { alt: '' });
      img.onerror = () => {
        img.remove();
        otherwise();
      };
      img.src = src;
      box.prepend(img);
    };
    // This browser's picture of it, else the account's, else its biggest part.
    const fromAccount = (): void => {
      if (!c?.picturePath) return drawing();
      void import('../community/supabase').then(({ pictureUrl }) => {
        const src = pictureUrl(c.picturePath, c.synced ?? undefined);
        if (src) show(src, drawing);
        else drawing();
      });
    };
    if (c?.picture) void readPicture(id).then((jpeg) => (jpeg ? show(jpeg, fromAccount) : fromAccount()));
    else fromAccount();

    const a = getAccount();
    const signedOut = a.ready && !a.profile;
    // Until the sign-in is read (and nothing kept says who it is), Change waits rather than asking to sign in.
    const unknown = !a.ready && !a.profile;
    const change = h('button', {
      className: 'edit-pic-change',
      type: 'button',
      disabled: this.edit.busy || unknown,
    });
    change.append(icon('marquee', true), this.edit.busy ? 'Saving…' : 'Change');
    change.setAttribute('aria-label', 'Change the preview picture');
    change.addEventListener('click', () => {
      if (signedOut) {
        this.edit.close();
        if (canSignIn) this.host.signIn();
        return;
      }
      this.edit.close();
      this.host.frame(id, (jpeg) => void this.savePicture(jpeg));
    });
    const bar = h('div', { className: 'edit-pic-b' }, change);
    if (c?.pictureCustom && !signedOut)
      bar.append(button('Reset', 'edit-pic-reset', () => void this.savePicture(null, true), this.edit.busy));
    return h('div', { className: 'edit-pic' }, box, bar);
  }

  /** Adds the tag that's typed, if it's new and there's room for it. */
  private addTyped(e: Editing): boolean {
    const t = e.typing.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!t || e.tags.length >= 8 || e.tags.some((x) => x.toLowerCase() === t.toLowerCase())) return false;
    e.tags = [...e.tags, t];
    e.typing = '';
    return true;
  }

  private saveEdit(): void {
    const e = this.editing;
    const c = e ? getCircuit(e.id) : null;
    if (!e || !c) return;
    this.addTyped(e);
    const name = e.name.trim() || c.name;
    const auto = autoTags(c.parts);
    // Tags left as worked out stay "worked out", so they follow the parts as the circuit changes.
    changeCircuit(e.id, { description: e.description.trim(), tags: sameTags(e.tags, auto) ? null : e.tags });
    if (name !== c.name) this.host.rename(e.id, name);
    this.editing = null;
    this.edit.close();
  }

  /** A framed picture (or null: back to the automatic one) goes to the account; Edit comes back. */
  private async savePicture(jpeg: string | null, reset = false): Promise<void> {
    const e = this.editing;
    if (!e) return;
    if (!jpeg && !reset) {
      this.renderEdit();
      return this.edit.show();
    }
    this.edit.busy = true;
    e.problem = '';
    this.renderEdit();
    this.edit.show();
    try {
      await accountRead();
      await setPicture(e.id, jpeg);
    } catch (err) {
      e.problem = err instanceof Error ? err.message : 'That didn’t work. Try again';
    }
    this.edit.busy = false;
    this.renderEdit();
  }

  openShare(id: string): void {
    this.sharing = id;
    this.unsure = null;
    this.shareProblem = '';
    this.renderShare();
    this.share.show();
  }

  private renderShare(): void {
    const id = this.sharing;
    const c = id ? getCircuit(id) : null;
    const d = this.share.dlg;
    if (!c || !id) return this.share.close();
    const title = h('h3', { id: 'share-t' }, `Share “${c.name}”`);
    const done = h(
      'div',
      { className: 'dlg-b' },
      h('span', { className: 'grow' }),
      button('Done', 'primary', () => this.share.close()),
    );

    if (!getAccount().profile) {
      d.replaceChildren(
        title,
        h('p', {}, 'Sign in to share circuits.'),
        h(
          'div',
          { className: 'dlg-b' },
          h('span', { className: 'grow' }),
          button('Cancel', 'btn', () => this.share.close()),
          canSignIn
            ? button('Sign in', 'primary', () => {
                this.share.close();
                this.host.signIn();
              })
            : h('span'),
        ),
      );
      return;
    }
    const doc = readCircuit(id);
    if (!doc || (!doc.boards.length && !doc.parts.length && !doc.wires.length)) {
      d.replaceChildren(title, h('p', {}, 'Put something on the desk first.'), done);
      return;
    }

    d.replaceChildren(title, ...this.shareOptions(id, () => this.renderShare()), done);
  }

  /** Edit's own Who can open it, as on the phone's Edit screen: it changes at once, not on Save. */
  private editShare(id: string): HTMLElement {
    const box = h('div', { className: 'edit-share share' });
    const c = getCircuit(id);
    const a = getAccount();
    const doc = readCircuit(id);
    if (!c) return box;
    if (a.ready && !a.profile && c.visibility === 'me') {
      // Signed out, nothing's shared yet: one plain line, as the Share dialog says.
      const signIn = h('button', { className: 'linkish', type: 'button' }, 'Sign in');
      signIn.addEventListener('click', () => {
        this.edit.close();
        this.host.signIn();
      });
      box.append(
        h('div', { className: 'flabel' }, 'Who can open it'),
        h('p', { className: 'edit-share-note' }, 'Only you. ', ...(canSignIn ? [signIn, ' to share it.'] : [])),
      );
      return box;
    }
    if (!doc || (!doc.boards.length && !doc.parts.length && !doc.wires.length)) return box;
    box.append(...this.shareOptions(id, () => this.redrawEditShare()));
    return box;
  }

  private redrawEditShare(): void {
    const e = this.editing;
    if (e) this.edit.dlg.querySelector('.edit-share')?.replaceWith(this.editShare(e.id));
  }

  /** Who can open it, and the link to copy once it isn't only you: in Share, and in Edit. */
  private shareOptions(id: string, redraw: () => void): Node[] {
    const c = getCircuit(id);
    if (!c) return [];
    const choices = h('div', { className: 'share-choices' });
    choices.setAttribute('role', 'radiogroup');
    choices.setAttribute('aria-label', 'Who can open it');
    for (const v of ['me', 'link', 'public'] as const) {
      const b = h(
        'button',
        { className: `choice${c.visibility === v ? ' on' : ''}`, disabled: this.visBusy },
        h('b', {}, VIS[v]),
      );
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(c.visibility === v));
      b.addEventListener('click', () => void this.setVisibility(id, v, redraw));
      choices.append(b);
    }

    const parts: Node[] = [h('div', { className: 'flabel' }, 'Who can open it'), choices];
    const asks = this.unsure;
    if (asks?.id === id && c.visibility === 'me') {
      const no = button('Cancel', 'btn', () => {
        this.unsure = null;
        redraw();
      });
      const yes = button('Share', 'btn bad', () => void this.setVisibility(id, asks.v, redraw, true));
      const question = h('p', { className: 'acct-err' }, asks.says);
      question.setAttribute('role', 'alert');
      parts.push(question, h('div', { className: 'share-sure' }, no, yes));
    }
    if (c.visibility !== 'me') {
      const link = c.remote ? linkFor(c.remote.code) : 'Saving…';
      const copyB: HTMLButtonElement = button(
        'Copy link',
        'btn',
        () => void this.copy(id, copyB, redraw),
        this.visBusy,
      );
      const input = h('input', { className: 'inp', value: link, readOnly: true });
      input.setAttribute('aria-label', 'Link');
      input.addEventListener('focus', () => input.select());
      parts.push(h('div', { className: 'flabel' }, 'Link'), h('div', { className: 'acct-name' }, input, copyB));
    }
    if (this.shareProblem)
      parts.push(h('p', { className: 'acct-err', role: 'alert' } as Partial<HTMLParagraphElement>, this.shareProblem));
    return parts;
  }

  private async setVisibility(id: string, v: Visibility, redraw: () => void, sure = false): Promise<void> {
    const before = getCircuit(id)?.visibility;
    if (!before || before === v || this.visBusy) return;
    if (!getAccount().profile) {
      // Signed out (Edit can show the choices when it was shared before): sign in first.
      this.edit.close();
      this.share.close();
      if (canSignIn) this.host.signIn();
      return;
    }
    this.unsure = null;
    const found = before === 'me' && !sure ? secretsIn(rawCircuit(id)) : [];
    if (found.length) {
      this.shareProblem = '';
      this.unsure = { id, v, says: aboutSecrets(found, (def) => PARTS[def]?.title ?? def) };
      return redraw();
    }
    this.visBusy = true;
    this.share.busy = this.share.isOpen;
    this.shareProblem = '';
    changeCircuit(id, { visibility: v });
    redraw();
    try {
      await push(id);
    } catch (e) {
      // The database said no (a share limit, say): put it back and say why, as it was said.
      changeCircuit(id, { visibility: before }, false);
      this.shareProblem = e instanceof Error ? e.message : 'That didn’t work. Try again';
    }
    this.visBusy = false;
    this.share.busy = false;
    redraw();
  }

  private async copy(id: string, b: HTMLButtonElement, redraw: () => void): Promise<void> {
    let c = getCircuit(id);
    if (!c) return;
    if (!c.remote || c.dirty) {
      try {
        await push(id);
      } catch (e) {
        this.shareProblem = e instanceof Error ? e.message : 'That didn’t work. Try again';
        return redraw();
      }
      c = getCircuit(id);
    }
    if (!c?.remote) return;
    try {
      await navigator.clipboard.writeText(linkFor(c.remote.code));
      // The button says so, with a tick, when it's still there (a push can redraw the dialog).
      if (b.isConnected) copied(b);
      else this.host.toast(c.visibility === 'public' ? 'Public link copied' : 'Link copied');
    } catch {
      this.shareProblem = 'Couldn’t copy. Select the link and copy it yourself.';
      redraw();
    }
  }
}
