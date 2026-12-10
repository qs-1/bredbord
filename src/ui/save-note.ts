// The quiet word after the circuit's name in the bar: "Saving…" while a change hasn't reached the
// account, "Saved" once it has (or, signed out, once it's in this browser), fading after a moment,
// and "Offline" while the account can't be reached. The tooltip says where it's kept. Nothing shows
// until something changes, and nothing moves on a loop.

import { currentId, getCircuit, onCircuitsChange } from '../app/circuits';
import { getAccount, onAccountChange } from '../community/account';
import { syncTrouble, whenSyncTroubleChanges } from '../community/sync';
import { icon } from './px';

type Shown = 'none' | 'saving' | 'saved' | 'local' | 'offline';

export class SaveNote {
  private shown: Shown = 'none';
  private fadeTimer = 0;

  constructor(
    private readonly el: HTMLElement,
    /** Whether the desk has anything on it: an empty circuit isn't sent to the account. */
    private readonly hasSomething: () => boolean,
  ) {
    onCircuitsChange(() => this.paint());
    onAccountChange(() => this.paint());
    whenSyncTroubleChanges(() => this.paint());
  }

  /** The desk's circuit was just kept in this browser. */
  kept(): void {
    this.paint(true);
  }

  private paint(justKept = false): void {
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
      const t = syncTrouble();
      return this.show(t === 'offline' ? 'offline' : t === 'refused' ? 'local' : 'saving');
    }
    if (this.shown === 'saving' || this.shown === 'offline') this.show('saved');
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
    el.dataset.tip =
      next === 'saved'
        ? 'Saved to your account'
        : next === 'local'
          ? 'Saved in this browser'
          : next === 'offline'
            ? 'Offline. Saved in this browser, and saved to your account when you’re back'
            : '';
    // Done: it fades after a moment. Still waiting on the account: it stays.
    if (next === 'saved' || (next === 'local' && syncTrouble() !== 'refused'))
      this.fadeTimer = window.setTimeout(() => {
        el.classList.add('gone');
        this.shown = 'none';
      }, 2000);
  }
}
