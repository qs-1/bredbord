// Keeps the circuit on the desk in My circuits (circuits.ts) as it changes. The store's autosave is one
// place every tab writes; the list is where the circuit lives and what goes to the account. What the
// desk's changes were made to is remembered here, so they can't land on a version the desk never had:
//
//   - another version there by now (another device's, another tab's) is kept as a copy first;
//   - a circuit this version can't read all of is never saved over: the first change makes a copy;
//   - a save that didn't happen is said, tried again, and found at the next start in the autosave.
//
// ui.ts puts circuits on the desk and says things; nothing here touches the page.

import type { CircuitDoc } from '../engine/circuit';
import {
  addCircuit,
  autosaveIsNewer,
  circuitText,
  currentId,
  freeName,
  getCircuit,
  isWhole,
  noteAutosave,
  openCircuit,
  renameCircuit,
  sameCircuit,
  saveCircuit,
  setCurrent,
} from './circuits';
import type { Store } from './store';

export interface Told {
  /** The desk's circuit was just kept. */
  kept(): void;
  /** It couldn't be: said once, until a save works again. */
  failed(): void;
  /** What was on the desk couldn't be read whole, so its changes went into a copy with this name. */
  copied(name: string): void;
}

/** What to do about the circuit on the desk: put this one there, say why it can't be shown, or nothing. */
export type Turn = { doc: CircuitDoc } | { error: string } | null;

export class DeskKeeper {
  /** The desk's document as last kept in the list, to tell real changes from redraws. */
  private json = '';
  /** The list's copy as this desk last saw it: what its changes were made to. */
  private over = '';
  /** Set while the desk's circuit can't be kept. */
  failing = false;

  constructor(
    private readonly store: Store,
    private readonly told: Told,
    /** Another circuit is on its way onto the desk, or an example is there: it isn't the current one's. */
    private readonly away: () => boolean,
  ) {
    store.onAutosaved = (text) => {
      const id = currentId();
      // Switches flipped on a circuit that can't be saved over aren't worth a copy, at the next start too.
      if (id && !this.away() && (isWhole(id) || store.changed)) noteAutosave(text, id, this.over);
    };
  }

  /** The desk has changes that aren't in the list. */
  get unsaved(): boolean {
    return JSON.stringify(this.store.doc) !== this.json;
  }

  /** `doc`, read from circuit `id`, is what the desk has now (or is about to). */
  took(id: string, doc: CircuitDoc): void {
    this.json = JSON.stringify(doc);
    this.over = circuitText(id);
    this.failing = false;
  }

  /**
   * As the page starts, with this browser's autosave on the desk: the list's copy is the circuit, since
   * the autosave may be another tab's; but changes in the autosave that never got to the list are the
   * newer ones, so they stay on the desk and are kept now.
   */
  start(id: string): Turn {
    const got = openCircuit(id);
    this.json = JSON.stringify(this.store.doc);
    if (!got) return null;
    if ('error' in got) return got;
    const here = this.json;
    this.took(id, got.doc);
    if (here !== this.json && this.store.loadProblem === null && autosaveIsNewer(id)) {
      this.keep();
      return null;
    }
    // One that can't be saved over is put on the desk afresh, so its first change can be told.
    return here === this.json && got.whole ? null : got;
  }

  /** Keeps the desk's circuit in the list if it changed since it last was. False when it couldn't be. */
  keep(): boolean {
    const json = JSON.stringify(this.store.doc);
    if (json === this.json) return true;
    const id = currentId();
    const info = id ? getCircuit(id) : null;
    // Deleted in another tab: the desk is about to move on.
    if (id && !info) return true;
    if (!id || !info) return this.fail();
    if (isWhole(id)) {
      if (!saveCircuit(id, this.store.doc, this.over)) return this.fail();
    } else if (sameCircuit(json, this.json)) {
      if (!renameCircuit(id, this.store.doc.name ?? '')) return this.fail();
    } else {
      // Flipping its switches isn't changing it.
      return this.store.changed ? this.copy(info.name) : true;
    }
    this.took(id, this.store.doc);
    this.told.kept();
    return true;
  }

  private fail(): boolean {
    if (!this.failing) {
      this.failing = true;
      this.told.failed();
    }
    return false;
  }

  /** The desk's circuit as a new one in the list, beside the one with things in it that can't be read here. */
  private copy(of: string): boolean {
    const from = getCircuit(currentId() ?? '');
    const name = freeName(`${of} copy`);
    const made = addCircuit(
      { ...this.store.doc, name },
      { description: from?.description ?? '', tags: from?.tags ?? null, remixOf: from?.remixOf ?? null },
    );
    if (!made) return this.fail();
    setCurrent(made.id);
    this.rename(name);
    this.took(made.id, this.store.doc);
    this.told.copied(name);
    return true;
  }

  private rename(name: string): void {
    this.store.update((doc) => void (doc.name = name), { history: false });
  }

  /**
   * The list's copy of the desk's circuit changed under it: a newer one came down from the account, or
   * another tab kept its own. With nothing unsaved here, that's what goes on the desk. Otherwise the
   * desk's is the newest, so it stays, and the other is kept as a copy.
   */
  changedUnder(id: string): Turn {
    const got = openCircuit(id);
    if (!got || got.text === this.over) return null;
    // Switches flipped on a circuit that can't be saved over don't count, as in keep().
    const unsaved = this.unsaved && (isWhole(id) || this.store.changed);
    if (!('error' in got) && JSON.stringify(got.doc) === JSON.stringify(this.store.doc)) {
      this.took(id, got.doc);
      return null;
    }
    if (sameCircuit(got.text, this.over)) {
      // Only its name is new: nothing on the desk needs to go, undo included.
      const name = getCircuit(id)?.name;
      if (name) this.rename(name);
      if (!unsaved) this.json = JSON.stringify(this.store.doc);
      this.over = got.text;
      return null;
    }
    if (unsaved) {
      this.keep();
      return null;
    }
    // One that can't be shown leaves the desk as it was; a change there then goes into a copy.
    if ('error' in got) this.over = got.text;
    else this.took(id, got.doc);
    return got;
  }
}
