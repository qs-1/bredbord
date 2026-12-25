// Everything around the 3D view: the two bars and their menus, the camera buttons, the empty desk,
// the hint and toast, and the "save first?" popup. The parts panel, the selection card, the dock, the
// Code panel, the problems button, hover info and the Hold buttons have modules of their own; this
// wires them up and refreshes them all when anything changes.

import { formatClock } from '../app/clock-text';
import { EXAMPLES } from '../app/example';
import {
  currentOwner,
  addCircuit,
  allCircuits,
  changeCircuit,
  currentId,
  docHash,
  duplicateCircuit,
  fromAccount,
  getCircuit,
  isEmpty,
  isWhole,
  listCircuits,
  onCircuitDocChange,
  onCircuitsChange,
  openCircuit,
  readCircuit,
  renameCircuit,
  saveCircuit,
  setCurrent,
  setLocalPicture,
  startCircuits,
  type CircuitInfo,
} from '../app/circuits';
import {
  followDesk,
  setPicture,
  startSync,
  syncNow,
  whenDeskUpdated,
  whenKeptAsCopy,
  whenOwnerChanges,
  whenSyncFails,
} from '../community/sync';
import { whenCopiedDropped } from '../app/copied';
import { DeskKeeper } from '../app/desk-keeper';
import { Settle } from '../app/settle';
import { SaveNote } from './save-note';
import { CircuitsUI } from './circuits-ui';
import type { SceneSync } from '../app/scene-sync';
import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import { ZOOM_STEP, type Tools } from '../app/tools/tools';
import type { WheelSetting } from '../app/tools/wheel';
import { emptyDoc, WIRE_COLORS, type CircuitDoc } from '../engine/circuit';
import { readDoc } from '../engine/document';
import { codeFromSearch } from '../community/links';
import { PARTS } from '../engine/parts';
import type { View } from '../view/view';
import type { WireStyle } from '../view/wires';
import { earlyAccount, earlyLibrary } from './early';
import { getAccount, onAccountChange, type Account } from '../community/account';
import type { RemoteCircuit } from '../community/supabase';

/** The account once the saved sign-in has been read. */
const accountReady = (): Promise<Account> =>
  new Promise((done) => {
    const off = onAccountChange((a) => {
      if (!a.ready) return;
      queueMicrotask(() => off());
      done(a);
    });
  });
import { programmable } from '../code/programs';
import { CodePanel } from './codepanel';
import { PageWindow } from './page-window';
import { SchematicView } from './schematic-view';
import { Dock } from './dock';
import { whileBusy } from '../loading';
import { $, capitalise, download, el, forFingers, safeFileName, setText } from './dom';
import { Gizmo } from './gizmo';
import { HoldChips } from './hold-chips';
import { HoverCard } from './hover';
import { Inspector, WIRE_CSS } from './inspector';
import { Issues } from './issues';
import { Lessons } from './lessons';
import { lessonInfo, LESSONS } from '../lessons/list';
import { loadLesson } from '../lessons/load';
import { keepProgress, leaveCircuit, lessonIn, readProgress } from '../lessons/progress';
import type { Library } from './library';
import { anyMenuOpen, closeMenus, installMenus, openSub } from './menus';
import { icon, logoSVG, paintIcons, pxSVG, snapPixels, wireIcon, type PixelIcon } from './px';
import { SelectionBar } from './selection-bar';
import { readFlag, readSetting, writeFlag, writeSetting } from '../app/settings';
import { TagLayer } from './tags';
import { NoteLayer } from './notes';

/** The phone layout is on (see app/index.html). */
const PHONE = document.documentElement.classList.contains('phone');

/** The biggest real circuit is a few hundred KB; reading something far larger would hang the page. */
const MAX_FILE_BYTES = 20e6;
const PANEL_WIDTH = 296;
const CODE_WIDTH = 480;

/** A speed the circuit really runs at, in two figures: 0.42, 0.081, 0.0035. */
const formatSpeed = (x: number): string => (x >= 0.1 ? x.toFixed(2) : String(Number(x.toPrecision(2))));

export class UI {
  private readonly library: Library;
  private readonly inspector: Inspector;
  private readonly issues: Issues;
  private readonly holdChips: HoldChips;
  private readonly tagLayer: TagLayer;
  private readonly notes: NoteLayer;
  private readonly hover: HoverCard;
  private readonly selectionBar: SelectionBar;
  private readonly dock: Dock;
  private readonly code: CodePanel;
  private readonly page: PageWindow;
  private readonly schematic: SchematicView;
  private readonly lessons: Lessons;
  private toastTimer = 0;
  private wiresHidden = false;
  /** What to do once the "save first?" popup is answered. */
  private asked: (() => void) | null = null;
  /** The popup's main button saves first (`save`), or only goes ahead (`go`). */
  private askKind: 'save' | 'go' = 'save';

  constructor(
    private readonly store: Store,
    private readonly tools: Tools,
    private readonly view: View,
    private readonly sync: SceneSync,
    private readonly sim: Simulation,
  ) {
    snapPixels();
    installMenus();
    logoSVG($('#logo') as unknown as SVGSVGElement);
    paintIcons();
    this.graphicsPreviews();

    tools.snapping = readFlag('snapping', true);
    tools.pinNames = readFlag('pinNames', false);
    tools.magnifier = readFlag('magnifier', true);
    tools.selectFirst = readFlag('selectFirst', false);
    this.tagLayer = new TagLayer($('#tags'), view);
    this.notes = new NoteLayer($('#tags').parentElement!, view, store, sync);
    this.library = earlyLibrary();
    this.library.attach(tools, store, sim);
    this.code = new CodePanel(
      store,
      sim,
      (text) => this.toast(text),
      () => this.refresh(),
    );
    this.page = new PageWindow($('#desk'), sim, PHONE);
    this.dock = new Dock(store, sync, sim, tools);
    let wasPlayOnly = false;
    this.schematic = new SchematicView(
      $('#desk'),
      store,
      () => $<HTMLInputElement>('#name').value.trim() || 'Untitled circuit',
      (open) => {
        // While it's open the desk underneath only plays: no building in a view you can't see.
        if (open) {
          closeMenus();
          this.tools.cancel();
          wasPlayOnly = this.tools.playOnly;
          this.tools.playOnly = true;
        } else this.tools.playOnly = wasPlayOnly;
        this.syncViewButtons();
      },
    );
    this.inspector = new Inspector(
      {
        store,
        tools,
        sim,
        sync,
        toast: (m, ms) => this.toast(m, ms),
        openCode: (id) => this.code.open(id),
        openPage: (id) => this.page.open(id),
        showBus: () => this.dock.show('bus'),
      },
      (color) => (this.library.ledColor = color),
    );
    this.issues = new Issues(store, tools, sim);
    this.holdChips = new HoldChips(tools, sim, sync, view);
    this.hover = new HoverCard(store, tools, sync, sim);
    this.selectionBar = new SelectionBar(tools, view);

    this.lessons = new Lessons({
      ...{ store, tools, sync, sim, library: this.library, phone: PHONE },
      toast: (m) => this.toast(m),
      open: (id) => void this.openLesson(id),
      fit: () => view.fit(sync.boardsBox()),
    });

    this.bindBar1();
    this.bindMenu();
    this.bindBar2();
    this.bindDesk();
    this.bindKeys();
    this.bindAsk();
    const account = earlyAccount((m, ms) => this.toast(m, ms));
    this.circuits = new CircuitsUI({
      signIn: () => account.open(),
      toast: (m, ms) => this.toast(m, ms),
      rename: (id, name) => {
        if (id === currentId() && !this.example) {
          this.store.update((doc) => {
            doc.name = name;
          });
          return;
        }
        renameCircuit(id, name);
      },
      frame: (id, done) => this.frame(id, done),
    });
    // The logo goes to My circuits, as Tinkercad's goes to your designs, offering to save first when
    // the circuit is only in this browser. Opening it in a new tab leaves this one as it is, so that
    // needs no asking.
    $('#home').addEventListener('click', (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      this.toMine();
    });
    this.setWiresHidden(readFlag('hideWires', false));
    this.setGraphics(readSetting('wireQuality') === 'fast' ? 'low' : 'high', false);
    // Nobody has chosen, and this computer can't keep up on High: Low from now on, and it says so.
    if (readSetting('wireQuality') === null)
      view.onSlow = () => {
        if (readSetting('wireQuality') !== null) return;
        this.setGraphics('low');
        this.toast('Graphics are on Low now, to keep up. Settings has High.', 6000);
      };
    this.setWires(readSetting('wireStyle') === 'classic' ? 'classic' : 'tidy', false);

    tools.toast = (message) => this.toast(message);
    this.notes.toast = (message) => this.toast(message);
    tools.onNoteAdded = (at) => this.notes.start(at);
    tools.onToggleNotes = () => this.notes.toggle();
    tools.onToggleCard = () => this.inspector.toggleMini();
    this.notes.onHiddenChange = () => this.syncChecks();
    tools.onChange(() => this.refresh());
    store.subscribe(() => this.refresh());
    sim.onChange(() => this.refresh());
    sim.live?.onChange(() => this.inspector.refresh());
    sim.onFrame(() => {
      this.refreshClock();
      this.lessons.look();
    });
    view.onCameraChange(() => this.syncViewButtons());
    this.refresh();
    this.syncViewButtons();

    // Autosave problems are worth reading, so these stay up longer than the usual note.
    store.onSaveFailed = () => this.sayNotSaved();
    this.keeper = new DeskKeeper(
      store,
      {
        kept: () => {
          this.saveNote?.kept();
          this.pictureSoon();
        },
        failed: () => {
          this.sayNotSaved();
          this.saveNote?.failed();
        },
        copied: (name) => {
          this.toast(`Your changes are in a copy, “${name}”. The original stays as it was`, 9000);
          this.saveNote?.kept();
          this.pictureSoon();
        },
      },
      () => this.swapping > 0 || this.example,
    );
    if (location.hash.includes('debug')) this.startPerfReadout();
    this.startCircuits();
    const code =
      codeFromSearch(location.search, 'edit') ??
      codeFromSearch(location.search, 'remix') ??
      codeFromSearch(location.search, 'c');
    // From the My circuits page: one of them (straight into framing its picture, or with Edit up), or a new one.
    const params = new URLSearchParams(location.search);
    const asked = params.get('open');
    const fresh = params.has('new');
    if (asked !== null || fresh) {
      const url = new URL(location.href);
      for (const key of ['open', 'details', 'frame', 'new']) url.searchParams.delete(key);
      history.replaceState(null, '', url);
    }
    // The loader stays until it's on the desk, so the last circuit doesn't show first.
    let here: Promise<void> = Promise.resolve();
    if (asked && getCircuit(asked)) {
      if (asked !== currentId()) here = this.switchTo(asked);
      if (params.has('frame')) this.frameForPage(asked);
      else if (params.has('details')) this.circuits.openEdit(asked);
    } else if (fresh) here = this.newCircuit();
    // One of the built-in examples, from Community's From Bredbord row.
    const askedExample = EXAMPLES[Number(new URLSearchParams(location.search).get('example') ?? NaN)];
    if (askedExample && !code) {
      const url = new URL(location.href);
      url.searchParams.delete('example');
      history.replaceState(null, '', url);
    }
    // A lesson, from the page of them or a link somebody was sent. It stays in the address while it's up.
    const askedLesson = params.get('lesson');
    this.opened = code
      ? Promise.race([this.openShared(code).catch(() => undefined), new Promise<void>((r) => setTimeout(r, 15000))])
      : askedExample
        ? // A link to an example is a link to something working, so it arrives running.
          this.openExample(askedExample).then(() => {
            if (this.example && !this.sim.isOn) this.tools.toggleRunning();
          })
        : askedLesson
          ? this.openLesson(askedLesson)
          : here;
    void this.opened.then(() => this.followLesson());
  }

  // ---- My circuits: the desk's circuit is one of a list, kept in the account when signed in ----

  private readonly circuits: CircuitsUI;
  /** Keeps the desk's circuit in the list. While another is on its way, or an example is there, it waits. */
  private readonly keeper: DeskKeeper;
  /**
   * Set while an example is on the desk unchanged: it isn't one of My circuits yet (the list's current
   * circuit is still the one from before), and becomes one on its first edit. Running it, flipping its
   * switches or looking around doesn't count.
   */
  private example = false;
  /** The lesson that begins with the circuit there, which isn't one of My circuits till it's changed either. */
  private exampleLesson: string | null = null;
  /** It was changed and there's no room for it. */
  private exampleUnkept = false;
  /**
   * Circuits on their way onto the desk (the loader shows for a frame first): until they're there, the
   * desk still holds the one before, so nothing is kept or pictured, as it would go under the wrong one.
   */
  private swapping = 0;
  private readonly keepSoon = new Settle(() => this.keepDesk(), 600);
  private retryTimer = 0;
  private saveNote: SaveNote | null = null;

  private startCircuits(): void {
    const id = startCircuits(this.store.doc);
    this.store.subscribe(() => this.keepSoon.soon());
    const turn = this.keeper.start(id);
    // The autosave had changes the list still has no room for: it goes on trying.
    if (this.keeper.failing) this.keepDesk();
    if (turn && 'doc' in turn) void this.swapIn(turn.doc).then(() => this.sayPartial());
    else if (turn) {
      // It stays in the list as it is, and the desk starts on an empty one.
      this.toast(`Couldn’t open your last circuit (${turn.error})`, 9000);
      void this.placeNew(emptyDoc());
    } else if (this.store.loadProblem)
      this.toast(
        `${this.store.loadProblem}. It’s kept as it was, so changes aren’t saved in the browser until you start a new circuit or open one`,
        15000,
      );
    window.addEventListener('pagehide', () => this.keepDesk());
    // Leaving the tab: the picture is taken now, while the page can still keep it.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return;
      this.keepDesk();
      this.takePicture();
    });
    followDesk(() => (this.example ? null : currentId()));
    this.pictureSoon(2500);
    whenDeskUpdated((id) =>
      this.onceThere(id, () => {
        const turn = this.keeper.changedUnder(id);
        if (!turn) return;
        if ('error' in turn)
          this.toast(`A newer version is in your account, but this page can’t open it (${turn.error})`, 9000);
        else
          void this.swapIn(turn.doc).then(() => {
            if (!this.sayPartial()) this.toast('Updated with the newer version from your account');
          });
      }),
    );
    whenOwnerChanges((uid) => {
      this.keepDesk();
      if (this.example) return;
      const cur = getCircuit(currentId() ?? '');
      if (cur && cur.owner === uid) return;
      const next = listCircuits()[0];
      if (next) void this.switchTo(next.id);
      else void this.placeNew(emptyDoc());
    });
    // The same circuit open in another tab or window: its changes show here too, as it keeps them.
    onCircuitDocChange((id) =>
      this.onceThere(id, () => {
        const turn = this.keeper.changedUnder(id);
        if (!turn || 'error' in turn) return;
        this.tools.powerOff();
        this.tools.dropUnfinished();
        this.store.replace(turn.doc);
      }),
    );
    // Deleted in another tab (from My circuits) while it's on this desk: the desk moves on, as there.
    onCircuitsChange(() => {
      const cur = currentId();
      if (this.example || !cur || getCircuit(cur)) return;
      const next = listCircuits()[0];
      if (next) void this.switchTo(next.id);
      else void this.placeNew(emptyDoc());
      this.toast('That circuit was deleted in another tab');
    });
    whenSyncFails((text) => this.toast(text, 9000));
    whenKeptAsCopy((name) => this.toast(`Also changed on another device. That version is kept as “${name}”`, 9000));
    whenCopiedDropped(() =>
      this.toast('The browser is full, so what you copied is kept only until Bredbord is closed', 9000),
    );
    const note = document.getElementById('saved');
    if (note)
      this.saveNote = new SaveNote(
        note,
        () => !this.example && this.hasSomething(),
        () => this.keeper.failing,
      );
    if (this.keeper.failing) this.saveNote?.failed();
    startSync();
  }

  /**
   * Runs `then` with circuit `id` on the desk and everything changed in it so far in the document: after
   * one that's still on its way is there, and with the last words typed in the Code panel put in.
   */
  private onceThere(id: string, then: () => void): void {
    void this.swap
      .catch(() => undefined)
      .then(() => {
        if (this.example || id !== currentId()) return;
        if (this.swapping) return this.onceThere(id, then);
        if (this.code.isOpen) this.code.open();
        then();
      });
  }

  /**
   * Framing a circuit's picture, as in the phone app: it's put on the desk, a 4:3 frame shows what the
   * picture will be, and only the view moves until Use this view (or Cancel, or Esc).
   */
  private frame(id: string, done: (jpeg: string | null) => void): void {
    if (id !== currentId() || this.example) void this.switchTo(id);
    closeMenus();
    this.tools.cancel();
    this.tools.deselect();
    const wasPlayOnly = this.tools.playOnly;
    this.tools.playOnly = true;
    const desk = $('#desk');
    const hole = el('i');
    const framer = el('div', 'framer');
    framer.append(hole);
    const bar = el('div', 'framer-bar');
    const cancel = el('button', 'btn', 'Cancel');
    const use = el('button', 'primary', 'Use this view');
    bar.append(cancel, use);
    desk.append(framer, bar);
    // The picture is the 4:3 middle of the desk (see View.picture).
    const size = (): void => {
      const w = desk.clientWidth;
      const h = desk.clientHeight;
      const cw = w / h < 4 / 3 ? w : (h * 4) / 3;
      hole.style.width = `${Math.round(cw)}px`;
      hole.style.height = `${Math.round((cw * 3) / 4)}px`;
    };
    size();
    const watch = new ResizeObserver(size);
    watch.observe(desk);
    const end = (jpeg: string | null): void => {
      watch.disconnect();
      framer.remove();
      bar.remove();
      window.removeEventListener('keydown', esc, true);
      this.tools.playOnly = wasPlayOnly;
      done(jpeg);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      end(null);
    };
    window.addEventListener('keydown', esc, true);
    cancel.addEventListener('click', () => end(null));
    use.addEventListener('click', () => end(this.view.picture()));
  }

  /**
   * Framing a picture for the My circuits page, as the phone does from Edit: only the desk shows, and
   * once the picture is kept (or framing is called off) it's back to the page with Edit up again.
   */
  private frameForPage(id: string): void {
    const app = $('#app');
    app.classList.add('framing-only');
    const back = (): void => location.replace(`/mine?edit=${encodeURIComponent(id)}`);
    this.frame(id, (jpeg) => {
      if (!jpeg) return back();
      this.toast('Saving the picture…', 60_000);
      void accountReady()
        .then(() => setPicture(id, jpeg))
        .then(back, (e: unknown) => {
          app.classList.remove('framing-only');
          this.toast(e instanceof Error ? e.message : 'The picture wasn’t saved. Try again', 9000);
        });
    });
  }

  /**
   * Keeps the desk's circuit in the list if it changed since it was last kept. False when it couldn't be:
   * it tries again every few seconds, as there may be room once something is deleted in another tab.
   */
  private keepDesk(): boolean {
    this.keepSoon.stop();
    window.clearTimeout(this.retryTimer);
    if (this.swapping) return true;
    const kept = this.example ? !this.store.changed || this.keepExample() : this.keeper.keep();
    if (!kept) this.retryTimer = window.setTimeout(() => this.keepDesk(), 10_000);
    return kept;
  }

  private sayNotSaved(): void {
    this.toast('Couldn’t save in this browser: its storage is full or blocked. Save to file keeps your work', 12000);
  }

  /** Says so when something in the circuit on the desk can't be shown. Whether it did. */
  private sayPartial(): boolean {
    const id = currentId();
    if (!id || isWhole(id)) return false;
    this.toast(
      'Some of this circuit can’t be shown on this page, so changes you make go into a copy and the original stays as it is',
      12000,
    );
    return true;
  }

  /**
   * Before another circuit takes the desk: goes on once this one is kept. When it can't be, the desk is
   * the only place with the last changes, so it asks first, with a file as the way to keep them.
   */
  private leaveDesk(go: () => Promise<boolean>): Promise<boolean> {
    if (this.keepDesk() || !this.store.changed) return go();
    const n = this.store.doc.name?.trim() || 'Untitled circuit';
    setText($('#ask-t'), `Save “${n}” to a file first?`);
    setText($('#ask-p'), 'There’s no room for it in this browser, so its last changes aren’t saved.');
    this.openAsk('save', () => void go());
    return Promise.resolve(false);
  }

  /**
   * The example on the desk becomes one of My circuits, as it is now. An empty circuit from before is
   * reused rather than left behind. False if the browser wouldn't keep it.
   */
  private keepExample(): boolean {
    const doc = this.store.doc;
    const cur = currentId();
    const before = cur && getCircuit(cur) ? readCircuit(cur) : null;
    let id: string | null = null;
    if (cur && before && isEmpty(before) && isWhole(cur) && this.ours(cur)) {
      if (saveCircuit(cur, doc)) id = cur;
    } else id = addCircuit(doc)?.id ?? null;
    if (!id) {
      // Once, not every time it's tried again.
      if (!this.exampleUnkept)
        this.toast('Couldn’t keep it in this browser: its storage is full or blocked. Save your circuit to a file');
      this.exampleUnkept = true;
      return false;
    }
    this.example = false;
    this.exampleUnkept = false;
    leaveCircuit(id);
    if (this.exampleLesson) keepProgress(this.exampleLesson, { circuit: id });
    this.exampleLesson = null;
    setCurrent(id);
    this.keeper.took(id, doc);
    this.store.hold(false, true);
    this.saveNote?.kept();
    this.pictureSoon();
    return true;
  }

  /** Whether a circuit is one My circuits shows now: not another account's, or one from before signing out. */
  private ours(id: string): boolean {
    const c = getCircuit(id);
    return !!c && c.owner === currentOwner();
  }

  /** Back from looking at an example: autosave goes on, as whatever is put on the desk next is kept. */
  private leaveExample(): void {
    this.example = false;
    this.exampleLesson = null;
    this.exampleUnkept = false;
    this.store.hold(false);
  }

  private pictureTimer = 0;
  /** The desk's circuit gets its picture once it has settled for a moment. */
  private pictureSoon(wait = 3000): void {
    window.clearTimeout(this.pictureTimer);
    // Not halfway to 2D or 3D: everything would jump there for it.
    const take = (): void => (this.view.settled ? this.takePicture() : this.pictureSoon(1000));
    this.pictureTimer = window.setTimeout(take, wait);
  }

  /**
   * The picture of the desk's circuit for My circuits (and the account), if it changed since the last
   * one: always from straight above with the boards framed, never whatever the view happens to be. One
   * framed by hand stays until it's reset.
   */
  private takePicture(): void {
    window.clearTimeout(this.pictureTimer);
    const id = currentId();
    const c = id ? getCircuit(id) : null;
    if (!id || !c || this.example || this.swapping || c.pictureCustom || this.tools.playOnly || !this.hasSomething())
      return;
    // One that can't all be shown keeps the picture it has.
    if (!isWhole(id)) return;
    if (c.picture && c.picture >= c.changed) return;
    void setLocalPicture(
      id,
      this.view.pictureAbove(() => this.sync.boardsBox()),
    );
  }

  /** Puts one of My circuits on the desk. Settles once it's there, or once it's asked about this one. */
  private switchTo(id: string): Promise<void> {
    return this.leaveDesk(async () => {
      this.takePicture();
      const got = openCircuit(id);
      if (!got || 'error' in got) {
        this.toast(`Couldn’t open that circuit${got ? ` (${got.error})` : ''}`, 6000);
        return false;
      }
      setCurrent(id);
      this.keeper.took(id, got.doc);
      await this.swapIn(got.doc, () => this.leaveExample());
      this.sayPartial();
      return true;
    }).then(() => undefined);
  }

  /**
   * Puts a circuit on the desk as a new one in My circuits, so nothing that was there is lost. An
   * empty desk is reused rather than leaving an empty circuit behind. False if it isn't on the desk.
   */
  private placeNew(doc: CircuitDoc, extra: Partial<CircuitInfo> = {}): Promise<boolean> {
    return this.leaveDesk(async () => {
      this.takePicture();
      const cur = currentId();
      // An example only looked at isn't something on the desk: the circuit from before is what's there.
      const blank = this.example ? isEmpty(readCircuit(cur ?? '') ?? emptyDoc()) : !this.hasSomething();
      let id = cur;
      if (cur && blank && isWhole(cur) && this.ours(cur)) {
        if (!saveCircuit(cur, doc)) {
          this.toast('Couldn’t keep it in this browser: its storage is full or blocked');
          return false;
        }
        leaveCircuit(cur);
        if (Object.keys(extra).length) changeCircuit(cur, extra);
      } else {
        const info = addCircuit(doc, extra);
        if (!info) {
          this.toast('Couldn’t keep it in this browser: its storage is full or blocked. Save your circuit to a file');
          return false;
        }
        setCurrent(info.id);
        id = info.id;
      }
      this.keeper.took(id!, doc);
      await this.swapIn(doc, () => this.leaveExample());
      return true;
    });
  }

  // ---- bar 1: the name, running, the menu ----

  private bindBar1(): void {
    const name = $<HTMLInputElement>('#name');
    const fit = (): void => fitName(name);
    name.addEventListener('input', fit);
    // Measured in the bar's font, which may still be loading on the first paint.
    void document.fonts?.ready.then(fit);
    name.addEventListener('change', () => {
      const value = name.value.trim();
      this.store.update((doc) => {
        doc.name = value || undefined;
      });
    });
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') name.blur();
    });
    name.addEventListener('blur', () => {
      name.value = this.store.doc.name ?? 'Untitled circuit';
      fit();
    });

    $('#power').addEventListener('click', () => this.tools.toggleRunning());
    $('#pause').addEventListener('click', () => this.tools.togglePause());
    $('#step').addEventListener('click', () => this.tools.step());
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) =>
      b.addEventListener('click', () => {
        this.sim.timeScale = Number(b.dataset.speed);
        this.refresh();
      }),
    );
  }

  private bindMenu(): void {
    for (const list of [$('#menu-ex')]) {
      list.style.setProperty('--rows', String(Math.ceil(EXAMPLES.length / 2)));
      for (const example of EXAMPLES) {
        const b = el('button', 'mi', example.title);
        b.setAttribute('role', 'menuitem');
        b.addEventListener('click', () => {
          closeMenus();
          void this.openExample(example);
        });
        list.append(b);
      }
    }
    const lessons = $('#menu-lessons');
    lessons.prepend(
      ...LESSONS.map(({ id, title }) => {
        const b = el('button', 'mi', title);
        b.setAttribute('role', 'menuitem');
        b.addEventListener('click', () => {
          closeMenus();
          void this.openLesson(id);
        });
        return b;
      }),
    );
    document.querySelectorAll<HTMLElement>('[data-file]').forEach((b) =>
      b.addEventListener('click', () => {
        closeMenus();
        const what = b.dataset.file;
        if (what === 'new') void this.newCircuit();
        else if (what === 'open') $<HTMLInputElement>('#import-file').click();
        else if (what === 'mine') this.toMine();
        else if (what === 'edit') {
          if (this.example) this.keepExample();
          this.keepDesk();
          const id = currentId();
          if (id) this.circuits.openEdit(id);
        } else if (what === 'share') {
          if (this.example) this.keepExample();
          this.keepDesk();
          const id = currentId();
          if (id) this.circuits.openShare(id);
        } else if (what === 'duplicate') void this.duplicate();
        else if (what === 'add') $<HTMLInputElement>('#add-file').click();
        else this.saveToFile();
      }),
    );
    // A saved circuit dropped on the page opens as a new circuit, like File > Open; nothing is replaced.
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const file = e.dataTransfer!.files[0];
      if (file) this.openFile(file);
    });
    const picker = $<HTMLInputElement>('#import-file');
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (file) this.openFile(file);
    });
    const adder = $<HTMLInputElement>('#add-file');
    adder.addEventListener('change', () => {
      const file = adder.files?.[0];
      adder.value = '';
      if (file) this.openFile(file, true);
    });
    document
      .querySelectorAll<HTMLButtonElement>('[data-gfx]')
      .forEach((b) => b.addEventListener('click', () => this.setGraphics(b.dataset.gfx === 'low' ? 'low' : 'high')));
    document
      .querySelectorAll<HTMLButtonElement>('[data-wires]')
      .forEach((b) =>
        b.addEventListener('click', () => this.setWires(b.dataset.wires === 'classic' ? 'classic' : 'tidy')),
      );
    const wheel = readSetting('wheel');
    this.setWheel(wheel === 'zooms' || wheel === 'moves' ? wheel : 'auto');
    document.querySelectorAll<HTMLButtonElement>('[data-wheel]').forEach((b) =>
      b.addEventListener('click', () => {
        this.setWheel(b.dataset.wheel as WheelSetting);
        writeSetting('wheel', b.dataset.wheel!);
      }),
    );
    $('#set-magnifier').addEventListener('click', () => {
      this.tools.magnifier = !this.tools.magnifier;
      writeFlag('magnifier', this.tools.magnifier);
      this.syncChecks();
    });
    $('[data-check="names"]').addEventListener('click', () => {
      this.tools.pinNames = !this.tools.pinNames;
      writeFlag('pinNames', this.tools.pinNames);
      this.syncChecks();
      this.tools.refresh();
    });
    this.syncChecks();
  }

  private bindBar2(): void {
    const swatches = $('#swatches');
    WIRE_COLORS.forEach((c, i) => {
      const b = el('button', 'swb');
      b.dataset.color = c;
      b.dataset.tip = capitalise(c);
      b.dataset.key = String(i + 1);
      b.setAttribute('aria-label', capitalise(c));
      const sw = el('span', 'swatch');
      sw.style.background = WIRE_CSS[c];
      b.append(sw, el('small', '', String(i + 1)));
      b.addEventListener('click', () => {
        this.tools.setWireColor(c);
        closeMenus();
      });
      swatches.append(b);
    });
    $('[data-check="hide-wires"]').addEventListener('click', () => this.setWiresHidden(!this.wiresHidden));
    $('#t-rotate').addEventListener('click', () => this.tools.rotate());
    $('#t-delete').addEventListener('click', () => this.tools.deleteSelection());
    $('#t-undo').addEventListener('click', () => this.tools.undo());
    $('#t-redo').addEventListener('click', () => this.store.redo());
    $('#t-wire').addEventListener('click', () => this.tools.toggleWireTool());
    $('#t-note').addEventListener('click', () => this.tools.toggleNoteTool());
    $('#hide-notes').addEventListener('click', () => this.notes.toggle());
    $('#t-select').addEventListener('click', () => (this.tools.selecting = !this.tools.selecting));
    $('#t-paste').addEventListener('click', () => this.tools.paste());
    $('#snap').addEventListener('click', () => {
      this.tools.snapping = !this.tools.snapping;
      writeFlag('snapping', this.tools.snapping);
      this.refresh();
    });
    $('#lock').addEventListener('click', () => this.tools.toggleSelectFirst());
    $('#code').addEventListener('click', () => this.code.toggle());
  }

  // ---- the desk ----

  private bindDesk(): void {
    // Fit and zoom act on the schematic while it's open.
    const sch = this.schematic;
    $('#fit').addEventListener('click', () => (sch.isOpen ? sch.fit() : this.view.fit(this.sync.boardsBox())));
    $('#desk').append(new Gizmo(this.view).root);
    this.view.onMode((is2D) => writeSetting('view', is2D ? '2d' : '3d'));
    $('#zoom-in').addEventListener('click', () => (sch.isOpen ? sch.zoom(0.7) : this.view.zoom(ZOOM_STEP)));
    $('#zoom-out').addEventListener('click', () => (sch.isOpen ? sch.zoom(1 / 0.7) : this.view.zoom(1 / ZOOM_STEP)));
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
      b.addEventListener('click', () => {
        sch.close();
        this.view.set2D(b.dataset.view === '2d');
      }),
    );
    $('#schematic').addEventListener('click', () => sch.toggle());
    $('#hint-x').addEventListener('click', (e) => {
      e.stopPropagation();
      this.tools.cancel();
    });

    const work = $('#work');
    const fold = $('#fold');
    const syncFold = (): void => {
      const closed = work.classList.contains('collapsed');
      fold.dataset.tip = closed ? 'Show parts' : 'Hide parts';
      fold.setAttribute('aria-label', fold.dataset.tip);
    };
    if (PHONE || document.documentElement.classList.contains('panel-closed')) work.classList.add('collapsed');
    fold.addEventListener('click', () => {
      if (PHONE) return;
      const closed = work.classList.toggle('collapsed');
      writeSetting('panel', closed ? 'closed' : 'open');
      syncFold();
    });
    syncFold();
    if (PHONE) this.bindPhone(work);

    // The on-screen keyboard shrinks the page (see the viewport tag in app/index.html): keep the box
    // being typed in on screen once it has.
    window.visualViewport?.addEventListener('resize', () => {
      const f = document.activeElement;
      if (f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement) f.scrollIntoView({ block: 'nearest' });
    });

    // The parts or Code panel lies over the right of the view: framing (F, Home) centres in what's
    // left of it.
    this.view.coveredBottom = () => parseFloat(getComputedStyle(work).getPropertyValue('--dh')) || 0;
    // Only the side panel counts; the selection card is ignored (owner).
    this.view.coveredRight = () =>
      PHONE ? 0 : this.code.isOpen ? CODE_WIDTH : work.classList.contains('collapsed') ? 0 : PANEL_WIDTH;
    this.view.coveredLeft = () => this.lessons.left;
    this.view.coveredTop = () => this.lessons.top;
  }

  /** The phone layout: the parts list and the card as sheets from the bottom, and the More menu. */
  private bindPhone(work: HTMLElement): void {
    // As in the phone app: while the circuit runs, Pause, Step, the time and the speed in a strip over
    // the foot of the desk, just above the card.
    $('#desk').append($('.bar1 .grp.run'));
    const parts = $('#parts');
    const setOpen = (open: boolean): void => {
      work.classList.toggle('collapsed', !open);
      $('#t-parts').classList.toggle('on', open);
      $('#t-parts').setAttribute('aria-pressed', String(open));
    };
    $('#t-parts').addEventListener('click', () => {
      if (this.code.isOpen) this.code.close();
      setOpen(work.classList.contains('collapsed'));
    });
    this.library.onPick = () => setOpen(false);
    // The handle: dragged, it sets the sheet's height; tapped, it closes the sheet.
    const fold = $('#fold');
    fold.addEventListener('pointerdown', (e) => {
      const top = work.getBoundingClientRect();
      let moved = false;
      fold.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent): void => {
        if (!moved && Math.abs(ev.clientY - e.clientY) < 6) return;
        moved = true;
        const share = (top.bottom - ev.clientY) / top.height;
        parts.style.setProperty('--sheet', `${Math.round(Math.min(0.95, Math.max(0.25, share)) * 100)}%`);
      };
      const up = (): void => {
        fold.removeEventListener('pointermove', move);
        fold.removeEventListener('pointerup', up);
        fold.removeEventListener('pointercancel', up);
        if (!moved) setOpen(false);
      };
      fold.addEventListener('pointermove', move);
      fold.addEventListener('pointerup', up);
      fold.addEventListener('pointercancel', up);
    });
    // The card starts open, showing what can be set, as in the phone app. Its header is the handle:
    // dragged up it shows as much as it's pulled to, dragged down it shuts to its header, and from shut
    // a drag down puts the selection away. A tap opens or shuts it. The state stays as parts are picked
    // one after another.
    const card = $('#card');
    work.dataset.card = 'open';
    card.addEventListener('pointerdown', (e) => {
      const hd = (e.target as Element).closest<HTMLElement>('.hd');
      if (!hd || (e.target as Element).closest('button, input, select, a')) return;
      const area = work.getBoundingClientRect();
      const peek = hd.offsetHeight;
      const from = card.offsetHeight;
      let moved = false;
      card.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent): void => {
        if (!moved && Math.abs(ev.clientY - e.clientY) < 6) return;
        moved = true;
        const h = Math.min(area.height * 0.85, Math.max(peek, from + e.clientY - ev.clientY));
        work.dataset.card = 'open';
        work.style.setProperty('--card-max', `${Math.round(h)}px`);
      };
      const up = (ev: PointerEvent): void => {
        card.removeEventListener('pointermove', move);
        card.removeEventListener('pointerup', up);
        card.removeEventListener('pointercancel', up);
        if (!moved) {
          work.style.removeProperty('--card-max');
          work.dataset.card = work.dataset.card === 'peek' ? 'open' : 'peek';
        } else if (from <= peek + 2 && ev.clientY - e.clientY > 24) {
          work.dataset.card = 'peek';
          this.tools.deselect();
        } else if (card.offsetHeight < peek + 32) work.dataset.card = 'peek';
      };
      card.addEventListener('pointermove', move);
      card.addEventListener('pointerup', up);
      card.addEventListener('pointercancel', up);
    });
    // How much of the desk's foot the card covers, so the hint and the problems button sit above it.
    const cover = (): void =>
      work.style.setProperty('--ch', `${card.classList.contains('open') ? card.offsetHeight : 0}px`);
    new ResizeObserver(cover).observe(card);
    new MutationObserver(cover).observe(card, { attributes: true, attributeFilter: ['class'] });

    // Back (the phone's button or swipe) shuts what's open, one thing at a time, before it leaves.
    // One extra step is kept in the history only while something is open, for Back to use up.
    let guarded = false;
    let ours = false;
    const shut = (): boolean => {
      if (anyMenuOpen()) closeMenus();
      else if (this.code.isOpen) this.code.close();
      else if (this.tools.task) this.tools.cancel();
      else if (!work.classList.contains('collapsed')) setOpen(false);
      else if (this.tools.hasSelection) this.tools.deselect();
      else return false;
      return true;
    };
    const somethingOpen = (): boolean =>
      anyMenuOpen() ||
      this.code.isOpen ||
      !!this.tools.task ||
      !work.classList.contains('collapsed') ||
      this.tools.hasSelection;
    const guard = (): void => {
      const need = somethingOpen();
      if (need && !guarded) {
        guarded = true;
        history.pushState({ bredbord: 'open' }, '');
      } else if (!need && guarded) {
        guarded = false;
        ours = true;
        history.back();
      }
    };
    window.addEventListener('popstate', () => {
      if (ours) {
        ours = false;
        return;
      }
      guarded = false;
      shut();
      guard();
    });
    this.tools.onChange(() => guard());
    document.addEventListener('click', () => window.setTimeout(guard), true);
    $('#menu-more').addEventListener('click', (e) => {
      const item = (e.target as Element).closest<HTMLElement>('[data-more]');
      if (!item) return;
      closeMenus();
      $<HTMLButtonElement>(`#${item.dataset.more}`).click();
    });
  }

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      if ($('#ask').classList.contains('open')) return;
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest?.('input, select, textarea, [contenteditable]');
      if (e.key === 'Escape' && typing) {
        // In the code, Esc first puts away what's over it: suggestions, Find.
        if (!e.defaultPrevented) target?.blur();
        return;
      }
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 's' || k === 'o')) {
        e.preventDefault();
        closeMenus();
        if (k === 's') this.saveToFile();
        else $<HTMLInputElement>('#import-file').click();
        return;
      }
      // A program that takes the keyboard (Tools.onKeyDown) has S and D for itself.
      if (typing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 's' && !e.shiftKey) {
        e.preventDefault();
        this.schematic.toggle();
        return;
      }
      if (this.lessons.key(k, e.shiftKey)) {
        e.preventDefault();
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        if (this.code.isOpen) this.code.close();
        $('#work').classList.remove('collapsed');
        this.library.focusSearch();
      } else if (k === 'd' && !e.shiftKey) {
        // Shut away or under Code, it comes out with the list; there already, it goes from one list to the other.
        const hidden = this.code.isOpen || $('#work').classList.contains('collapsed');
        if (this.code.isOpen) this.code.close();
        $('#work').classList.remove('collapsed');
        this.library.toggleDesk(hidden || undefined);
      } else if (e.key === '?') {
        closeMenus();
        $('#menu-main').classList.add('open');
        $('[data-menu=main]').setAttribute('aria-expanded', 'true');
        openSub($('#sub-keys'));
      }
    });
    // Drop focus after clicking a control so the shortcuts keep going to the workbench.
    document.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest?.('button');
      if (b && !b.classList.contains('dd')) b.blur();
    });
  }

  // ---- settings ----

  private graphicsPreviews(): void {
    const hole = (x: number, y: number): string =>
      `<rect x="${x - 2}" y="${y - 2}" width="4" height="4" rx="1" fill="#45423d" opacity=".55"/>`;
    const holes = Array.from({ length: 11 }, (_, i) => hole(14 + i * 9.2, 35)).join('');
    const board = `<rect x="6" y="26" width="108" height="18" rx="3" fill="#f9f8f4" stroke="#d6d1c6"/>`;
    const d = 'M23 35Q60 -6 97 35';
    $('#gfx-high').innerHTML =
      board +
      holes +
      `<path d="M24 38Q61 0 98 38" stroke="rgba(31,29,26,.18)" stroke-width="5" fill="none" stroke-linecap="round"/><path d="${d}" stroke="#a52820" stroke-width="5.2" fill="none" stroke-linecap="round"/><path d="${d}" stroke="#e2362a" stroke-width="3.6" fill="none" stroke-linecap="round"/>`;
    // Low: the same wire on a coarse grid of square cells, no outline, no shadow.
    let px = '';
    const seen = new Set<string>();
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      const x = (1 - t) * (1 - t) * 23 + 2 * (1 - t) * t * 60 + t * t * 97;
      const y = (1 - t) * (1 - t) * 35 + 2 * (1 - t) * t * -6 + t * t * 35;
      const gx = Math.round(x / 4) * 4;
      const gy = Math.round(y / 4) * 4;
      const k = `${gx},${gy}`;
      if (seen.has(k)) continue;
      seen.add(k);
      px += `<rect x="${gx - 2}" y="${gy - 2}" width="4" height="4" fill="#e2362a"/>`;
    }
    $('#gfx-low').innerHTML =
      `<rect x="6" y="26" width="108" height="18" fill="#f9f8f4" stroke="#d6d1c6"/>` +
      Array.from(
        { length: 11 },
        (_, i) => `<rect x="${12 + i * 9.2}" y="33" width="4" height="4" fill="#45423d" opacity=".55"/>`,
      ).join('') +
      px;
    // Wires: three blue wires from one row of holes to another, past a chip. Tidy: flat and side by
    // side. Classic: each on its own, piled up and arched over the chip.
    const scene =
      `<rect x="6" y="30" width="108" height="28" rx="3" fill="#f9f8f4" stroke="#d6d1c6"/>` +
      [12, 20, 28].map((x) => hole(x + 2, 52)).join('') +
      [88, 96, 104].map((x) => hole(x + 2, 38)).join('') +
      `<rect x="50" y="34" width="20" height="10" rx="1.5" fill="#2b2a28"/>`;
    const wires = (paths: string[], width: number): string =>
      paths
        .map(
          (d) => `<path d="${d}" stroke="#1f56b0" stroke-width="${width + 1.2}" fill="none" stroke-linecap="round"/>`,
        )
        .join('') +
      paths
        .map(
          (d) =>
            `<path d="${d}" stroke="#3b7ff0" stroke-width="${width}" fill="none" stroke-linecap="round" transform="translate(-.6 -.8)"/>`,
        )
        .join('');
    $('#wires-tidy').innerHTML =
      scene +
      wires(
        [
          'M14 51C16 46 22 47 34 47H86C94 47 90 40 90 38',
          'M22 51C24 48 28 50 36 50H88C96 50 98 41 98 38',
          'M30 51C32 52 34 53 40 53H90C100 53 106 44 106 38',
        ],
        2.4,
      );
    $('#wires-classic').innerHTML =
      scene +
      wires(
        [
          'M14 51C14 36 18 30 30 30H82C92 30 90 40 90 38',
          'M22 51C20 28 24 21 36 21H86C98 21 98 34 98 38',
          'M30 51C26 20 30 12 42 12H90C104 12 106 30 106 38',
        ],
        3.2,
      );
  }

  /** Wires: Tidy lays them side by side in bundles; Classic lays each out on its own, as before bundles. */
  private setWires(w: WireStyle, save = true): void {
    this.sync.wires.setStyle(w);
    document.querySelectorAll<HTMLButtonElement>('[data-wires]').forEach((b) => {
      const on = b.dataset.wires === w;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    if (save) writeSetting('wireStyle', w);
    this.view.invalidateShadows();
  }

  /** What scrolling does in 2D: zooms, moves the desk, or goes by whether it's a mouse or a trackpad. */
  private setWheel(to: WheelSetting): void {
    this.tools.wheel.setting = to;
    document.querySelectorAll<HTMLButtonElement>('[data-wheel]').forEach((b) => {
      const on = b.dataset.wheel === to;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  }

  /** Graphics: High draws smoother wires at full resolution; Low uses simpler wires and fewer pixels. */
  private setGraphics(g: 'high' | 'low', save = true): void {
    this.sync.wires.setQuality(g === 'low' ? 'fast' : 'smooth');
    this.view.setLow(g === 'low');
    document.querySelectorAll<HTMLButtonElement>('[data-gfx]').forEach((b) => {
      const on = b.dataset.gfx === g;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    if (save) writeSetting('wireQuality', g === 'low' ? 'fast' : 'smooth');
    this.view.invalidateShadows();
  }

  private setWiresHidden(on: boolean): void {
    this.wiresHidden = on;
    this.tools.setWiresHidden(on);
    writeFlag('hideWires', on);
    this.syncChecks();
  }

  private syncChecks(): void {
    $('[data-check="hide-wires"]').setAttribute('aria-checked', String(this.wiresHidden));
    $('[data-check="names"]').setAttribute('aria-checked', String(!this.tools.pinNames));
    $('#set-magnifier').setAttribute('aria-checked', String(this.tools.magnifier));
    $('[data-more="set-magnifier"]').setAttribute('aria-checked', String(this.tools.magnifier));
    const eye = $('#hide-notes');
    const shut = this.notes.isHidden;
    eye.setAttribute('aria-pressed', String(shut));
    eye.setAttribute('aria-label', shut ? 'Show notes' : 'Hide notes');
    eye.dataset.tip = shut ? 'Show notes' : 'Hide notes';
    const ic = eye.querySelector<HTMLElement>('.ic')!;
    if (ic.dataset.ic !== (shut ? 'eyeshut' : 'eye')) {
      ic.dataset.ic = shut ? 'eyeshut' : 'eye';
      ic.innerHTML = pxSVG(ic.dataset.ic as PixelIcon);
    }
    $('[data-more="hide-notes"]').setAttribute('aria-checked', String(this.notes.isHidden));
  }

  // ---- files and examples ----

  private hasSomething(doc: CircuitDoc = this.store.doc): boolean {
    return !!(
      doc.boards.length ||
      doc.parts.length ||
      doc.wires.length ||
      doc.supplies?.length ||
      doc.meters?.length ||
      doc.scopes?.length ||
      doc.generators?.length
    );
  }

  /**
   * Leaving for the home page offers to save to a file first when signed out: the circuit stays in My
   * circuits, but a file is the only copy that doesn't depend on this browser. Signed in, it's kept in
   * the account too, so nothing is asked.
   */
  /** Off to the My circuits page; a moment's wait, so a file being saved isn't cut off by leaving. */
  private toMine(): void {
    const go = (): void => void setTimeout(() => location.assign('/mine'), 300);
    void this.leaveDesk(() => {
      // Asked about it already, when it couldn't be kept.
      if (this.keeper.failing) go();
      else this.saveFirst(go);
      return Promise.resolve(true);
    });
  }

  private saveFirst(then: () => void): void {
    const a = getAccount();
    if (!this.hasSomething() || !this.store.changed || (a.session && a.profile)) return then();
    const n = this.store.doc.name?.trim() || 'Untitled circuit';
    setText($('#ask-t'), `Save “${n}” first?`);
    setText($('#ask-p'), 'It’s only in this browser. A file keeps it safe.');
    this.openAsk('save', then);
  }

  /**
   * A file with things in it Bredbord can't load: says what will be left out before opening it, so
   * nobody saves over the original without noticing they're gone.
   */
  private confirmPartial(file: string, notes: readonly string[], then: () => void): void {
    setText($('#ask-t'), `Some of “${file}” can’t be opened`);
    setText(
      $('#ask-p'),
      `${notes.join('. ')}. Bredbord leaves those out. To keep the original file as it is, save under a new name afterwards.`,
    );
    this.openAsk('go', then);
  }

  private openAsk(kind: 'save' | 'go', then: () => void): void {
    this.askKind = kind;
    this.asked = then;
    $<HTMLButtonElement>('#ask [data-ask=drop]').hidden = kind === 'go';
    setText($('#ask [data-ask=save]'), kind === 'go' ? 'Open without them' : 'Save to file');
    $('#ask').classList.add('open');
    $<HTMLButtonElement>('#ask [data-ask=save]').focus();
  }

  private bindAsk(): void {
    const ask = $('#ask');
    const close = (): void => {
      this.asked = null;
      ask.classList.remove('open');
    };
    ask.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('[data-ask]');
      if (!b) {
        if (e.target === ask) close();
        return;
      }
      const then = this.asked;
      close();
      if (b.dataset.ask === 'save') {
        if (this.askKind === 'save') this.saveToFile();
        then?.();
      } else if (b.dataset.ask === 'drop') then?.();
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!ask.classList.contains('open')) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          close();
        } else if (e.key === 'Tab') {
          const f = [...ask.querySelectorAll<HTMLButtonElement>('button')];
          const i = f.indexOf(document.activeElement as HTMLButtonElement);
          e.preventDefault();
          f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
        }
      },
      true,
    );
  }

  /** A copy of the desk's circuit as it is now, in My circuits. The desk stays on the one it has. */
  private async duplicate(): Promise<void> {
    if (this.example) this.keepExample();
    this.keepDesk();
    const id = currentId();
    const copy = id ? await duplicateCircuit(id) : null;
    this.toast(
      copy
        ? `Copied as “${copy.name}”, in My circuits`
        : 'Couldn’t keep a copy in this browser: its storage is full or blocked',
    );
  }

  /** A new, empty circuit in My circuits; the one that was on the desk stays there. */
  /** Settles once the empty circuit is on the desk. */
  private newCircuit(): Promise<void> {
    // An example only looked at is left, not kept.
    const had = this.hasSomething() && (!this.example || this.store.changed);
    return this.placeNew(emptyDoc()).then((there) => {
      if (there) this.toast(had ? 'New circuit. The other one is in My circuits' : 'New circuit');
    });
  }

  /**
   * Puts another circuit on the desk; a big one takes a moment to build, so the loader covers the desk.
   * `swapping` runs just before the circuit goes in, while the desk still holds the one from before.
   */
  private swapIn(doc: CircuitDoc, swapping?: () => void): Promise<void> {
    this.tools.powerOff();
    this.tools.dropUnfinished();
    this.swapping++;
    this.lessons.wait(true);
    this.swap = whileBusy($('#desk'), 'Opening the circuit', () => {
      try {
        swapping?.();
        this.store.replace(doc);
      } finally {
        this.swapping--;
      }
      // A phone starts from straight above, as the app does.
      this.view.fit(this.sync.boardsBox(), false);
    }).then(() => {
      this.pictureSoon(2500);
      return this.followLesson();
    });
    return this.swap;
  }
  /** Settles once the last circuit on its way is on the desk. */
  private swap: Promise<void> = Promise.resolve();

  /**
   * An example goes on the desk to look at and run, and joins My circuits only once it's edited (see
   * `example`). What was on the desk stays where it is, in My circuits and in this browser's autosave.
   */
  private openExample(example: (typeof EXAMPLES)[number]): Promise<void> {
    return Promise.resolve(example.make()).then(
      (doc) =>
        this.showExample(doc).then((there) => {
          // One that's there to be typed into opens with its terminal.
          const terminal = there && !PHONE && doc.parts.find((p) => programmable(p)?.terminal);
          if (terminal) this.code.open(terminal.id);
        }),
      () => this.toast('Couldn’t load that example. Check the connection and try again'),
    );
  }

  /** Whether it got there: not if there was something to ask about the circuit that was on the desk. */
  private showExample(doc: CircuitDoc, lesson: string | null = null): Promise<boolean> {
    return this.leaveDesk(async () => {
      this.takePicture();
      await this.swapIn(doc, () => {
        this.example = true;
        this.exampleLesson = lesson;
        // From the first step, with a circuit of its own once there's something in it to keep.
        if (lesson) {
          keepProgress(lesson, { done: 0, circuit: undefined, shut: undefined });
          // Its panel too, if it's this one that's up.
          void this.lessons.show(null);
        }
        this.store.hold(true);
      });
      return true;
    });
  }

  // ---- lessons: a circuit to start from, as an example is, with a panel that says what to do ----

  /** Goes on with a lesson in the circuit it was being built in, or begins it with one of its own. */
  private async openLesson(id: string): Promise<void> {
    const info = lessonInfo(id);
    if (!info) return this.toast('There’s no lesson at that link. The menu has them all');
    const lesson = await loadLesson(id).catch(() => null);
    if (!lesson) return this.toast('Couldn’t load that lesson. Check the connection and try again');
    const kept = readProgress()[id];
    let begun = 0;
    if (kept?.circuit && kept.done < lesson.steps.length && this.ours(kept.circuit)) {
      begun = kept.done;
      keepProgress(id, { shut: undefined });
      if (this.example || kept.circuit !== currentId()) await this.switchTo(kept.circuit);
      else await this.followLesson();
    } else await this.showExample({ ...lesson.start, name: `Lesson: ${info.title}` }, id);
    // What there is to see is seen with the power on, except where turning it on is the first thing to do.
    if (this.lessons.up === id && !this.sim.isOn && (!lesson.off || begun)) this.tools.toggleRunning();
  }

  /** Puts up the panel of the lesson that's being done in the desk's circuit, or takes it away. */
  private followLesson(): Promise<void> {
    if (!this.example) return this.lessons.show(lessonIn(currentId() ?? ''));
    const id = this.exampleLesson;
    return this.lessons.show(id && !readProgress()[id]?.shut ? id : null);
  }

  // ---- shared links: Edit (your own) and Remix (someone else's) from a circuit's page ----

  /** Settles once a circuit asked for in the address (if any) is on the desk, so the loader can go. */
  readonly opened: Promise<void>;

  /**
   * Opens a shared circuit from its page (/app/?edit=<code> or ?remix=<code>; the older ?c=<code> too).
   * Your own opens as itself, the one in My circuits, and its changes update the shared one. Someone
   * else's becomes a credited copy in My circuits. Played circuits never come here: Play runs in the
   * circuit's page.
   */
  private async openShared(code: string): Promise<void> {
    // Take the code off the address, so reloading doesn't open it again over later work.
    const url = new URL(location.href);
    for (const key of ['c', 'edit', 'remix']) url.searchParams.delete(key);
    history.replaceState(history.state, '', url);

    const { circuitByLink } = await import('../community/links');
    const result = await circuitByLink(code);
    if (result.kind !== 'found') {
      this.toast(
        result.kind === 'missing'
          ? 'That circuit isn’t available. Its maker may have deleted it or made it private'
          : result.kind === 'offline'
            ? 'Couldn’t open that circuit. Check your connection and try again'
            : 'Shared circuits aren’t available here',
        6000,
      );
      return;
    }
    const c = result.circuit;
    const me = (await accountReady()).session?.user.id ?? null;
    if (me && c.owner === me) return this.openOwn(c, me);
    const read = readDoc(c.doc);
    if ('error' in read) {
      this.toast(`Couldn’t open that circuit (${read.error})`, 6000);
      return;
    }
    const title = c.title.trim() || 'Untitled circuit';
    const by = c.maker?.username ?? '';
    // "Copy of …", as Tinkercad does, so it's plainly yours and not the original.
    const doc = { ...read.doc, name: `Copy of ${title}` };
    const go = (): Promise<void> =>
      this.placeNew(doc, { remixOf: c.id }).then((there) => {
        if (there) this.toast(`Remixed “${title}”${by ? ` by ${by}` : ''}. It’s in My circuits`);
      });
    if (read.notes.length) this.confirmPartial(title, read.notes, () => void go());
    else await go();
  }

  /** Your own shared circuit: the one in My circuits, brought into this browser first if it isn't here yet. */
  private async openOwn(c: RemoteCircuit, uid: string): Promise<void> {
    const find = (): CircuitInfo | undefined => allCircuits().find((x) => x.owner === uid && x.remote?.id === c.id);
    let here = find();
    // The account's circuits may be coming down right now: wait for them, rather than make a second copy.
    if (!here) {
      await syncNow().catch(() => undefined);
      here = find();
    }
    if (!here) {
      const read = readDoc(c.doc);
      if ('error' in read) return this.toast(`Couldn’t open that circuit (${read.error})`, 6000);
      const id = fromAccount(
        null,
        {
          name: c.title,
          description: c.description,
          tags: null,
          visibility: c.visibility === 'private' ? 'me' : c.visibility,
          remote: { id: c.id, code: c.link_code, owner: uid },
          picturePath: c.picture_path,
          remixOf: c.remix_of,
          parts: c.parts ?? {},
          synced: c.updated_at,
          base: docHash(c.doc),
          owner: uid,
          created: new Date(c.created_at).getTime(),
          changed: new Date(c.updated_at).getTime(),
        },
        { ...(c.doc as object), name: c.title },
      );
      if (!id) return this.toast('Couldn’t keep it in this browser: its storage is full or blocked');
      here = getCircuit(id) ?? undefined;
    }
    if (here) void this.switchTo(here.id);
  }

  private saveToFile(): void {
    const doc = this.store.doc;
    const json = JSON.stringify(doc, null, 2);
    download(`${safeFileName(doc.name, 'circuit')}.breadboard.json`, new Blob([json], { type: 'application/json' }));
    this.store.markSaved();
  }

  /** Opens a saved circuit in place of this one, or (`add`) puts it on the desk beside this one. */
  private openFile(file: File, add = false): void {
    if (file.size > MAX_FILE_BYTES) {
      this.toast('That file is too big to be a breadboard circuit');
      return;
    }
    file
      .text()
      .then((text) => {
        const read = readDoc(JSON.parse(text));
        if ('error' in read) {
          this.toast(read.error);
          return;
        }
        const go = (): void => {
          if (add) {
            this.tools.addCircuit(read.doc, 'right');
            this.toast(`Added ${file.name}. Drag it into place`);
          } else
            void this.placeNew(read.doc).then((there) => {
              if (there) this.toast(`Opened ${file.name}`);
            });
        };
        if (read.notes.length) this.confirmPartial(file.name, read.notes, go);
        else go();
      })
      .catch(() => this.toast('That file isn’t a breadboard circuit'));
  }

  // ---- refresh ----

  private refresh(): void {
    this.holdChips.refresh();
    this.tagLayer.update(this.tools.tags);
    this.library.refresh();
    this.refreshTools();
    this.refreshRun();
    this.issues.refresh();
    this.hover.refresh();
    this.code.refresh();
    this.page.refresh();
    $('#code').classList.toggle('on', this.code.isOpen);
    const name = $<HTMLInputElement>('#name');
    if (document.activeElement !== name) {
      name.value = this.store.doc.name ?? 'Untitled circuit';
      fitName(name);
    }
    const empty = $('#empty');
    empty.hidden = this.hasSomething();
    empty.classList.toggle('faded', this.tools.bringingIn || !!this.tools.placing);
    this.refreshHint();
    this.inspector.refresh();
    this.selectionBar.refresh();
    this.lessons.look();
  }

  private refreshTools(): void {
    const t = this.tools;
    const doc = this.store.doc;
    $<HTMLButtonElement>('#t-undo').disabled = !t.canUndo;
    $<HTMLButtonElement>('#t-redo').disabled = !this.store.canRedo;
    $<HTMLButtonElement>('#t-delete').disabled = !t.selection && !t.group.length;
    const sel = t.selection;
    const part = sel?.kind === 'part' ? doc.parts.find((p) => p.id === sel.id) : undefined;
    const board = sel?.kind === 'board' ? doc.boards.find((b) => b.id === sel.id) : undefined;
    const placing = t.placing?.kind;
    const groupParts = t.group.some((g) => {
      const p = g.kind === 'part' ? doc.parts.find((x) => x.id === g.id) : undefined;
      return p && PARTS[p.def]?.kind !== 'power';
    });
    $<HTMLButtonElement>('#t-rotate').disabled = !(
      groupParts ||
      (part && PARTS[part.def]?.kind !== 'power') ||
      (board && t.canRotate) ||
      (placing && placing !== 'power') ||
      t.carryingBoard?.startsWith('strip')
    );
    const selectBtn = $('#t-select');
    selectBtn.classList.toggle('on', t.selecting);
    selectBtn.setAttribute('aria-pressed', String(t.selecting));
    for (const b of ['#t-paste', '[data-more="t-paste"]']) $<HTMLButtonElement>(b).disabled = !t.canPaste;
    if (PHONE) $('[data-more="snap"]').setAttribute('aria-checked', String(t.snapping));
    const wireBtn = $('#t-wire');
    wireBtn.classList.toggle('on', t.mode === 'wire');
    wireBtn.setAttribute('aria-pressed', String(t.mode === 'wire'));
    const noteBtn = $('#t-note');
    noteBtn.classList.toggle('on', t.mode === 'note');
    noteBtn.setAttribute('aria-pressed', String(t.mode === 'note'));
    const snap = $('#snap');
    snap.classList.toggle('on', t.snapping);
    snap.setAttribute('aria-pressed', String(t.snapping));
    const lock = $('#lock');
    lock.classList.toggle('on', t.selectFirst);
    lock.setAttribute('aria-pressed', String(t.selectFirst));

    const wire = sel?.kind === 'wire' ? doc.wires.find((w) => w.id === sel.id) : undefined;
    const color = wire?.color ?? t.wireColor;
    const ic = $('#wire-ic');
    if (ic.dataset.color !== color) {
      ic.dataset.color = color;
      ic.innerHTML = wireIcon(WIRE_CSS[color]);
    }
    document.querySelectorAll<HTMLElement>('.swb').forEach((b) => b.classList.toggle('on', b.dataset.color === color));
  }

  /** Power, Pause, Step, and the clock with its speed. */
  private refreshRun(): void {
    const sim = this.sim;
    const on = sim.isOn;
    $('#app').classList.toggle('running', on);
    const power = $('#power');
    setText($('#power-l'), on ? 'Power off' : 'Power on');
    power.dataset.tip = on ? 'Turn the circuit off' : 'Turn the circuit on';
    const paused = on && sim.isPaused;
    const pause = $<HTMLButtonElement>('#pause');
    pause.disabled = !on;
    pause.classList.toggle('on', paused && !PHONE);
    pause.dataset.tip = paused ? 'Carry on' : 'Pause';
    // On a phone the strip says what a tap does, as the app's does.
    if (PHONE && pause.dataset.paused !== String(paused)) {
      pause.dataset.paused = String(paused);
      pause.replaceChildren(icon(paused ? 'play' : 'pause'), paused ? 'Carry on' : 'Pause');
    }
    $<HTMLButtonElement>('#step').disabled = !paused;
    const scale = sim.timeScale;
    const clock = $('#clock');
    const slow = sim.behind;
    clock.classList.toggle('slow', scale !== 1 && !slow);
    clock.classList.toggle('behind', slow);
    let short = '';
    document.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => {
      const cur = Number(b.dataset.speed) === scale;
      b.setAttribute('aria-checked', String(cur));
      if (cur) short = b.dataset.short ?? '';
    });
    const real = scale * sim.speed;
    setText($('#speed-l'), slow ? `${formatSpeed(real)}×` : short);
    const behind = $('#behind');
    behind.hidden = !slow;
    if (slow)
      setText(behind, `The circuit is too busy to keep up. It runs at about ${Math.round(sim.speed * 100)} % of this.`);
    clock.dataset.tip = slow ? 'Running slower than asked' : 'Circuit time and speed';
    this.refreshClock();
  }

  private refreshClock(): void {
    setText($('#time'), formatClock(this.sim.isOn ? this.sim.sincePowerOn : 0));
  }

  /** The hint bar while something is under way, with Cancel; why a spot won't do takes its place. */
  private refreshHint(): void {
    const t = this.tools;
    const text = forFingers(t.notice || t.task);
    const hint = $('#hint');
    hint.classList.toggle('show', !!text);
    // On a phone the card steps aside while something is being put down, so the hint and its Cancel show.
    $('#work').classList.toggle('tasking', !!t.task);
    // Unless the card is where it's said how many of it there are.
    $('#work').classList.toggle('copying', t.puttingCopies);
    if (text) setText($('#hint-t'), text);
  }

  private syncViewButtons(): void {
    const sch = this.schematic?.isOpen ?? false;
    const s = $('#schematic');
    s.classList.toggle('on', sch);
    s.setAttribute('aria-pressed', String(sch));
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => {
      const on = !sch && (b.dataset.view === '2d') === this.view.is2D;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  /** Says something for a moment, a longer one for as long as it takes to read. */
  toast(message: string, ms = Math.max(2400, 50 * message.length)): void {
    const node = $('#toast');
    node.textContent = message;
    node.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => node.classList.remove('show'), ms);
  }

  /** Frame rate, draw calls and triangles in a corner, with #debug on the address. */
  private startPerfReadout(): void {
    const node = $('#perf');
    node.hidden = false;
    window.setInterval(() => {
      const s = this.view.stats;
      const live = performance.now() - s.lastRender < 700 && s.fps > 0;
      setText(
        node,
        `${live ? `${Math.round(s.fps)} fps` : 'idle'}, ${s.calls} draws, ${Math.round(s.triangles / 1000)}k triangles`,
      );
    }, 500);
  }
}

let measure: CanvasRenderingContext2D | null = null;
/** The name box as wide as its text (and its padding), so "Saved" sits right after it. */
function fitName(input: HTMLInputElement): void {
  measure ??= document.createElement('canvas').getContext('2d');
  const cs = getComputedStyle(input);
  let w = input.value.length * 8;
  if (measure) {
    measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    w = measure.measureText(input.value).width;
  }
  const edge = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) * 2;
  // A couple of pixels for the caret at the end.
  input.style.width = `${Math.max(60, Math.min(320, Math.ceil(w + edge + 2)))}px`;
}
