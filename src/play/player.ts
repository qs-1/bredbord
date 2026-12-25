// The desk of a played circuit: the workbench's own, with the pieces that change what's built left out. The tools, the
// cards and the code are told it's only being played (Tools.visit, InspectorDeps.readOnly, CodeSession's readOnly), and
// the store takes no edits, so a switch can be flipped and a knob turned, and nothing else. It isn't kept anywhere:
// this never loads My circuits or the account (tests/play.test.ts sees to that).

import { SceneSync, type ItemRef } from '../app/scene-sync';
import { readFlag, readSetting, startsIn2D, writeSetting } from '../app/settings';
import { Simulation } from '../app/simulation';
import { Store } from '../app/store';
import { Tools } from '../app/tools/tools';
import { programmable } from '../code/programs';
import type { CircuitDoc } from '../engine/circuit';
import { readDoc } from '../engine/document';
import { canPower } from '../engine/sources';
import { CodePanel } from '../ui/codepanel';
import { Dock } from '../ui/dock';
import { $ } from '../ui/dom';
import { HoldChips } from '../ui/hold-chips';
import { HoverCard } from '../ui/hover';
import { Inspector } from '../ui/inspector';
import { Issues } from '../ui/issues';
import { closeMenus, installMenus } from '../ui/menus';
import { NoteLayer } from '../ui/notes';
import { PageWindow } from '../ui/page-window';
import { icon } from '../ui/px';
import { RunBar } from '../ui/run-bar';
import type { SchematicView } from '../ui/schematic-view';
import { cardSheet, panelSheet } from '../ui/sheets';
import { bindSwitches } from '../ui/switches';
import { TagLayer } from '../ui/tags';
import { toast } from '../ui/toast';
import { ViewButtons, type SchematicButtons } from '../ui/view-buttons';
import { View } from '../view/view';
import { startWireStyle } from '../view/wires';
import { listAbout } from './about';
import type { PlayedCircuit } from './messages';
import { invitation, toTry, type Playable, type ToTry } from './playables';

/** Narrow enough for the phone layout (see play/index.html). */
const PHONE = document.documentElement.classList.contains('phone');
/** How long what there is to press stays lit at the start. */
const LIT_MS = 4000;

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "Putting 12 parts and 40 wires on the desk", of a circuit nobody has checked yet. */
export function sizeOf(doc: unknown): string {
  const { parts, wires } = (doc ?? {}) as { parts?: unknown; wires?: unknown };
  const sizes = [
    ...(Array.isArray(parts) && parts.length ? [count(parts.length, 'part')] : []),
    ...(Array.isArray(wires) && wires.length ? [count(wires.length, 'wire')] : []),
  ];
  return sizes.length ? `Putting ${sizes.join(' and ')} on the desk` : 'Getting the desk ready';
}

/** The schematic, whose code is fetched the first time it's asked for. */
class LazySchematic implements SchematicButtons {
  private view: SchematicView | null = null;
  private coming = false;

  constructor(private readonly make: () => Promise<SchematicView>) {}

  get isOpen(): boolean {
    return this.view?.isOpen ?? false;
  }
  toggle(): void {
    if (this.view) return this.view.toggle();
    if (this.coming) return;
    this.coming = true;
    this.make()
      .then(
        (view) => {
          this.view = view;
          view.open();
        },
        () => toast('The schematic didn’t load. Check your connection and try again'),
      )
      .finally(() => (this.coming = false));
  }
  close(): void {
    this.view?.close();
  }
  fit(): void {
    this.view?.fit();
  }
  zoom(factor: number): void {
    this.view?.zoom(factor);
  }
}

export interface Played {
  /** Settles once the desk is ready to be drawn. */
  ready: Promise<void>;
  /** The power comes on, and what there is to press lights up. */
  begin(): void;
}

/** Puts a circuit on the desk as it was saved, or says why it can't be. */
export function openPlayer(raw: unknown, about: () => PlayedCircuit | null): Played | { error: string } {
  const read = readDoc(raw);
  if ('error' in read) return read;
  const player = new Player(read.doc, about);
  return {
    ready: player.ready,
    begin: () => {
      player.begin();
      if (!read.whole) toast('This page can’t show some of this circuit', 7000);
    },
  };
}

class Player {
  readonly ready: Promise<void>;

  private readonly view: View;
  private readonly store: Store;
  private readonly sync: SceneSync;
  private readonly tools: Tools;
  private readonly schematic: LazySchematic;
  private readonly views: ViewButtons;
  private readonly run: RunBar;
  private readonly tags: TagLayer;
  private readonly notes: NoteLayer;
  private readonly code: CodePanel;
  private readonly page: PageWindow;
  private readonly inspector: Inspector;
  private readonly issues: Issues;
  private readonly hold: HoldChips;
  private readonly hover: HoverCard;
  private readonly work = $('#work');
  private readonly tries: readonly ToTry[];
  private readonly sim: Simulation;

  constructor(doc: CircuitDoc, about: () => PlayedCircuit | null) {
    startWireStyle(readSetting('wireStyle') === 'classic' ? 'classic' : 'tidy');
    const canvas = $<HTMLCanvasElement>('#viewport');
    const low = readSetting('wireQuality') === 'fast';
    const view = (this.view = new View(canvas, { low, held: true }));
    const store = (this.store = new Store(doc));
    const sync = (this.sync = new SceneSync(view, store));
    const sim = (this.sim = new Simulation(store, sync, view));
    const tools = (this.tools = new Tools(view, store, sync, sim, canvas));
    tools.visit();
    tools.toast = toast;
    tools.pinNames = readFlag('pinNames', false);
    const wheel = readSetting('wheel');
    if (wheel === 'zooms' || wheel === 'moves') tools.wheel.setting = wheel;
    installMenus();

    const refresh = (): void => this.refresh();
    this.tags = new TagLayer($('#tags'), view);
    this.notes = new NoteLayer($('#desk'), view, store, sync, true);
    this.notes.toast = toast;
    this.notes.onHiddenChange = () => this.syncButtons();
    const toggled = (): void => {
      refresh();
      this.syncButtons();
    };
    this.code = new CodePanel(store, sim, toast, toggled, true);
    this.page = new PageWindow($('#desk'), sim, PHONE);
    const dock = new Dock(store, sync, sim, tools, PHONE);
    this.inspector = new Inspector(
      {
        store,
        tools,
        sim,
        sync,
        readOnly: true,
        toast,
        openCode: (id) => this.code.open(id),
        openPage: (id) => this.page.open(id),
        showBus: () => dock.show('bus'),
      },
      () => {},
    );
    this.issues = new Issues(store, tools, sim);
    this.hold = new HoldChips(tools, sim, sync, view);
    this.hover = new HoverCard(store, tools, sync, sim);
    this.run = new RunBar(tools, sim);
    this.schematic = new LazySchematic(async () => {
      const { SchematicView } = await import('../ui/schematic-view');
      return new SchematicView(
        $('#desk'),
        store,
        () => about()?.title ?? 'Circuit',
        () => {
          closeMenus();
          this.views.refresh();
        },
      );
    });
    this.views = new ViewButtons(view, sync, this.schematic);
    bindSwitches(view);
    sync.wires.setQuality(low ? 'fast' : 'smooth');
    // This computer can't keep up on High: Low for now. What the workbench is on is for its owner to say.
    view.onSlow = () => {
      if (readSetting('wireQuality') !== null) return;
      sync.wires.setQuality('fast');
      view.setLow(true);
      view.invalidateShadows();
      toast('Graphics are on Low now, to keep up', 6000);
    };

    this.tries = toTry(store.doc);
    listAbout(
      this.tries,
      (store.doc.notes ?? []).map((n) => n.text),
      {
        point: (things) => tools.point(things),
        go: (things) => this.goTo(things),
        note: (i) => this.goToNote(i),
      },
    );
    this.bindPanel();
    this.bindButtons();
    this.bindKeys();
    if (PHONE) {
      $('#desk').append($('.bar1 .grp.run'));
      panelSheet(this.work, () => this.showAbout(false));
      cardSheet(this.work, () => tools.deselect());
      // They'd cover a narrow desk. They're in About, and the button brings them out.
      this.notes.setHidden(true, false);
    }
    this.view.coveredBottom = () => parseFloat(getComputedStyle(this.work).getPropertyValue('--dh')) || 0;
    this.view.coveredRight = () =>
      PHONE ? 0 : this.code.isOpen ? $('#codep').offsetWidth : this.folded ? 0 : $('#parts').offsetWidth;

    tools.onToggleNotes = () => this.notes.toggle();
    tools.onToggleCard = () => this.inspector.toggleMini();
    tools.onChange(refresh);
    store.subscribe(refresh);
    sim.onChange(refresh);
    sim.onFrame(() => this.run.refreshClock());
    refresh();
    this.views.refresh();
    view.set2D(startsIn2D(), false);
    view.fit(sync.boardsBox(), false);
    this.ready = view.warmUp();
  }

  begin(): void {
    // One with nothing to power it is there to be looked at. Power works while the desk gets ready: it may be on.
    if (canPower(this.store.doc) && !this.sim.isOn) this.tools.toggleRunning();
    const { tools } = this;
    const first = invitation(this.tries);
    if (!first) return;
    toast(first.text, LIT_MS);
    tools.point(first.things);
    window.setTimeout(() => tools.point([]), LIT_MS);
  }

  /** To something in the list of what to try, with its card up. */
  private goTo(things: readonly Playable[]): void {
    const { tools } = this;
    tools.point([]);
    if (PHONE) this.showAbout(false);
    this.schematic.close();
    const [one] = things;
    const terminal = this.store.doc.parts.find((p) => p.id === one.id && programmable(p)?.terminal);
    if (terminal) return this.code.open(terminal.id);
    // Clicked again, it goes on to the next of them.
    const now = things.findIndex((t) => t.id === tools.selection?.id);
    const next: ItemRef = things[(now + 1) % things.length];
    tools.select({ kind: next.kind, id: next.id }, true);
  }

  private goToNote(i: number): void {
    const note = this.store.doc.notes?.[i];
    const at = note && this.sync.holeWorld(note.at);
    if (!at) return;
    if (PHONE) this.showAbout(false);
    this.schematic.close();
    this.notes.setHidden(false, false);
    this.view.centreOn(at);
  }

  // ---- what the circuit is, beside the desk ----

  private get folded(): boolean {
    return this.work.classList.contains('collapsed');
  }

  private showAbout(on: boolean): void {
    if (on && this.code.isOpen) this.code.close();
    this.work.classList.toggle('collapsed', !on);
    const fold = $('#fold');
    fold.dataset.tip = on ? 'Hide what it’s about' : 'What it’s about';
    fold.setAttribute('aria-label', fold.dataset.tip);
    this.syncButtons();
  }

  private bindPanel(): void {
    this.showAbout(!this.folded);
    $('#fold').addEventListener('click', () => {
      if (PHONE) return;
      this.showAbout(this.folded);
      writeSetting('aboutPanel', this.folded ? 'closed' : 'open');
    });
  }

  // ---- the buttons, in the bar or, in a narrow window, along the bottom ----

  private bindButtons(): void {
    const does: Record<string, () => void> = {
      about: () => this.showAbout(this.folded || this.code.isOpen),
      code: () => {
        this.schematic.close();
        this.code.toggle();
      },
      notes: () => {
        // Under a sheet or the code nobody would see them come or go: that makes way, and they show.
        if (!PHONE || (this.folded && !this.code.isOpen)) return this.notes.toggle();
        if (this.code.isOpen) this.code.close();
        this.showAbout(false);
        this.notes.setHidden(false, false);
      },
      full: () => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => toast('This browser won’t fill the screen'));
      },
    };
    const there: Record<string, boolean> = {
      about: true,
      code: this.store.doc.parts.some((p) => programmable(p)),
      notes: this.notes.count > 0,
      full: document.fullscreenEnabled,
    };
    for (const b of document.querySelectorAll<HTMLElement>('[data-do]')) {
      b.hidden = !there[b.dataset.do!];
      b.addEventListener('click', does[b.dataset.do!]);
    }
    document.addEventListener('fullscreenchange', () => {
      const on = !!document.fullscreenElement;
      for (const b of document.querySelectorAll<HTMLElement>('[data-do=full]')) {
        b.querySelector('.ic')!.replaceWith(icon(on ? 'shrink' : 'expand'));
        if (!b.dataset.tip) continue;
        b.dataset.tip = on ? 'Leave full screen' : 'Full screen';
        b.setAttribute('aria-label', b.dataset.tip);
      }
    });
    this.syncButtons();
  }

  private syncButtons(): void {
    const on: Record<string, boolean> = {
      about: !this.folded && !this.code.isOpen,
      code: this.code.isOpen,
      notes: !this.notes.isHidden,
    };
    for (const b of document.querySelectorAll<HTMLElement>('[data-do]')) {
      const does = b.dataset.do!;
      if (!(does in on)) continue;
      b.classList.toggle('on', on[does]);
      b.setAttribute('aria-pressed', String(on[does]));
      if (does === 'notes' && b.dataset.tip) b.dataset.tip = on.notes ? 'Hide notes' : 'Show notes';
    }
  }

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('input, select, textarea, [contenteditable], .cm-editor')) {
        if (e.key === 'Escape' && !e.defaultPrevented) target.blur();
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === 's' && !e.shiftKey) {
        e.preventDefault();
        this.schematic.toggle();
      } else if (e.key === '?' && !PHONE) {
        closeMenus();
        $('[data-menu=keys]').click();
      }
    });
    // Focus goes back to the desk after a click on a control, so the keys keep working there.
    document.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest?.('button');
      if (b && !b.classList.contains('dd')) b.blur();
    });
  }

  private refresh(): void {
    this.hold.refresh();
    this.tags.update(this.tools.tags);
    this.run.refresh();
    this.issues.refresh();
    this.hover.refresh();
    this.code.refresh();
    this.page.refresh();
    this.inspector.refresh();
  }
}
