// The quiet word after the circuit's name in the bar: "Saving…" while a change hasn't reached the
// account, "Saved" once it has (or, signed out, once it's in this browser), fading after a moment,
// and "Offline" while the account can't be reached. "Not saved" stays for as long as this browser has no
// room for the circuit. The tooltip says where it's kept. Nothing shows until something changes, and
// nothing moves on a loop.

import { currentId, getCircuit, onCircuitsChange } from '../app/circuits';
import { getAccount, onAccountChange } from '../community/account';
import { isRefused, syncTrouble, whenSyncTroubleChanges } from '../community/sync';
import { icon } from './px';

type Shown = 'none' | 'saving' | 'saved' | 'local' | 'offline' | 'failed';

export class SaveNote {
  private shown: Shown = 'none';
  private fadeTimer = 0;
  /** The account wouldn't take the desk's circuit. */
  private refused = false;

  constructor(
    private readonly el: HTMLElement,
    /** Whether the desk has anything on it: an empty circuit isn't sent to the account. */
    private readonly hasSomething: () => boolean,
    /** Whether the desk's last changes couldn't be kept in this browser. */
    private readonly notKept: () => boolean = () => false,
  ) {
    onCircuitsChange(() => this.paint());
    onAccountChange(() => this.paint());
    whenSyncTroubleChanges(() => this.paint());
  }

  /** The desk's circuit was just kept in this browser. */
  kept(): void {
    this.paint(true);
  }

  /** It couldn't be kept in this browser. */
  failed(): void {
    this.paint();
  }

  private paint(justKept = false): void {
    if (this.notKept()) return this.show('failed');
    if (this.shown === 'failed') this.show('none');
    const c = getCircuit(currentId() ?? '');
    const { session, profile } = getAccount();
    const uid = session && profile ? session.user.id : null;
    if (!c) return this.show('none');
    if (!uid || c.owner !== uid || !this.hasSomething()) {
      if (justKept) this.show('local');
      else if (this.shown !== 'local') this.show('none');
      return;
    }
    if (c.dirty) {
      this.refused = isRefused(c.id) || syncTrouble() === 'refused';
      return this.show(this.refused ? 'local' : syncTrouble() === 'offline' ? 'offline' : 'saving');
    }
    this.refused = false;
    if (this.shown === 'saving' || this.shown === 'offline' || this.shown === 'local') this.show('saved');
  }

  private show(next: Shown): void {
    if (next === this.shown && next !== 'local') return;
    this.shown = next;
    window.clearTimeout(this.fadeTimer);
    const el = this.el;
    el.classList.remove('gone');
    el.hidden = next === 'none';
    el.replaceChildren();
    // One word on the bar; the whole story in the tooltip.
    if (next === 'saving') el.append('Saving…');
    else if (next === 'saved' || next === 'local') el.append(icon('check', true), 'Saved');
    else if (next === 'offline') el.append('Offline');
    else if (next === 'failed') el.append('Not saved');
    el.dataset.tip =
      next === 'saved'
        ? 'Saved to your account'
        : next === 'local'
          ? 'Saved in this browser'
          : next === 'offline'
            ? 'Offline. Saved in this browser, and saved to your account when you’re back'
            : next === 'failed'
              ? 'This browser’s storage is full or blocked. Save to file keeps your work'
              : '';
    // Done: it fades after a moment. Still waiting on the account: it stays.
    if (next === 'saved' || (next === 'local' && !this.refused))
      this.fadeTimer = window.setTimeout(() => {
        el.classList.add('gone');
        this.shown = 'none';
      }, 2000);
  }
}
