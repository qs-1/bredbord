// The parts panel: a section dropdown and a search box over tiles in sections, with Recent at the top.
// Clicking a tile picks the part up (one per pick, then it's selected and you're back to normal);
// dragging a tile out drops it where it's let go. The panel is drawn before the desk is built (early.ts),
// and its tiles start working once the desk's tools are attached.

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import type { BoardType } from '../engine/breadboard';
import { PARTS, type LedColor, type PartDef } from '../engine/parts';
import { CATALOGUE, SAME_TILE, SECTIONS, type InstrumentTile, type Section } from './catalogue';
import { DeskList } from './desk-list';
import { colorIn, searchParts } from './part-search';
import { $ } from './dom';
import { closeMenus } from './menus';
import { pictureSVG, type TilePicture } from './pictures';
import { readJson, writeJson } from '../app/settings';

const RECENT_MAX = 6;

/** What picking a tile brings out. */
type Pick =
  | { kind: 'part'; def: () => PartDef }
  | { kind: 'board'; type: BoardType }
  | { kind: 'desk'; what: InstrumentTile }
  | { kind: 'probe' };

interface Entry {
  id: string;
  name: string;
  sub: string;
  section: Section;
  pic: TilePicture;
  keywords: string;
  pick: Pick;
}

/** The list of what's on the desk, among the sections of parts to put there. */
const ON_DESK = 'On this desk';
/** The parts the lesson that's up needs, and no others. */
const OF_LESSON = 'This lesson';
type Shown = 'All parts' | Section | typeof OF_LESSON;

export class Library {
  /** The colour the LED tile places; it follows the last colour picked for an LED. */
  ledColor: LedColor = 'red';
  /** The part looked for by its own name, which its tile then brings out. */
  private named: string | undefined;

  private readonly list = $('#plist');
  private readonly deskBox = $('#dlist');
  private deskList: DeskList | null = null;
  private readonly search = $<HTMLInputElement>('#q');
  private readonly entries: Entry[] = [];
  private section: Shown | typeof ON_DESK = 'All parts';
  /** The section to go back to from the list of what's on the desk. */
  private before: Shown = 'All parts';
  private needed: readonly string[] | null = null;
  private recent: string[] = [];
  private activeKey = '';
  /** A drag just ended on a tile: its click isn't a pick. */
  private dragged = false;

  /** The desk's tools, once it's built: until then the tiles show but don't pick anything up. */
  private tools: Tools | null = null;

  constructor() {
    this.buildEntries();
    this.recent = this.readRecent();
    this.renderSections();
    this.render();
    this.search.addEventListener('input', () => this.render());
    this.search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.search.blur();
      if (this.section !== ON_DESK || (e.key !== 'Enter' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      this.deskList?.enter(e.key === 'Enter');
    });
    this.list.addEventListener('click', (e) => {
      const tile = (e.target as Element).closest<HTMLElement>('.tile');
      if (!tile || this.dragged) return;
      const entry = this.entries.find((x) => x.id === tile.dataset.part);
      if (entry) this.pick(entry, this.isActive(entry));
    });
    this.list.addEventListener('pointerdown', (e) => {
      const tile = (e.target as Element).closest<HTMLElement>('.tile');
      const entry = tile && this.entries.find((x) => x.id === tile.dataset.part);
      // A finger on the list scrolls it; a tap picks the part up.
      if (entry && e.button === 0 && e.pointerType !== 'touch') this.dragOut(entry, e);
    });
    $('#menu-cat').addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('[data-cat]');
      if (!b) return;
      this.show(b.dataset.cat as Section);
      closeMenus();
    });
  }

  attach(tools: Tools, store: Store, sim: Simulation): void {
    this.tools = tools;
    this.deskList = new DeskList(this.deskBox, store, tools, sim);
    this.deskList.onPick = () => this.onPick();
    this.render();
  }

  private show(section: typeof this.section): void {
    if (section !== ON_DESK) this.before = section;
    this.section = section;
    $('#cat-l').textContent = section;
    this.search.value = '';
    this.renderSections();
    this.render();
    this.list.scrollTop = 0;
  }

  /** The tiles a lesson needs, by id: only they show, unless something else is picked from the menu. Null when it's over. */
  set lesson(tiles: readonly string[] | null) {
    if (!tiles && !this.needed) return;
    this.needed = tiles;
    if (tiles) this.show(OF_LESSON);
    else if (this.section === OF_LESSON) this.show('All parts');
    else {
      if (this.before === OF_LESSON) this.before = 'All parts';
      this.renderSections();
    }
  }

  get showsDesk(): boolean {
    return this.section === ON_DESK;
  }

  /** The D key: the list of what's on the desk, or back to the parts. */
  toggleDesk(on = !this.showsDesk): void {
    if (on !== this.showsDesk) this.show(on ? ON_DESK : this.before);
  }

  /** Lights the tile of whatever is being placed or carried, or brings the list of what's on the desk up to date. */
  refresh(): void {
    this.deskList?.refresh();
    const key = this.entries.find((x) => this.isActive(x))?.id ?? '';
    if (key === this.activeKey) return;
    this.activeKey = key;
    this.list.querySelectorAll<HTMLElement>('.tile').forEach((t) => t.classList.toggle('on', t.dataset.part === key));
  }

  focusSearch(): void {
    this.search.focus();
    this.search.select();
  }

  /** The tile picture of a part, for the ghost dragged out. */
  private picture(entry: Entry): string {
    return pictureSVG(entry.pic);
  }

  /** The panel's tiles, from the catalogue the phone app shares. */
  private buildEntries(): void {
    for (const c of CATALOGUE) {
      const p = c.pick;
      const pick: Pick =
        p.kind === 'part'
          ? { kind: 'part', def: () => PARTS[this.named && SAME_TILE[this.named] === p.part ? this.named : p.part] }
          : p.kind === 'led'
            ? { kind: 'part', def: () => PARTS[`led-${this.ledColor}`] }
            : p;
      this.entries.push({ ...c, pick });
    }
  }

  private isActive(e: Entry): boolean {
    const t = this.tools;
    if (!t) return false;
    switch (e.pick.kind) {
      case 'part': {
        const def = e.pick.def();
        if (def.kind === 'uno') return t.carrying === 'uno';
        if (!t.placing) return false;
        if (e.id === 'led') return t.placing.kind === 'led';
        // A tile stands for the kinds its card can switch between while placing.
        if (e.id === '7seg-cc') return t.placing.kind === 'display';
        return t.placing.id === def.id || SAME_TILE[t.placing.id] === e.id;
      }
      case 'board':
        return t.carryingBoard === e.pick.type;
      case 'desk':
        return t.carrying === e.pick.what;
      case 'probe':
        return t.mode === 'probe';
    }
  }

  /** Called when a part is picked up from the list. */
  onPick: () => void = () => {};

  /** Picks a tile's part up (or puts it back, if it's already in hand). */
  private pick(e: Entry, again: boolean): void {
    const t = this.tools;
    if (!t) return;
    if (!again) this.onPick();
    if (again) {
      t.cancel();
      return;
    }
    this.addRecent(e.id);
    switch (e.pick.kind) {
      case 'part':
        return t.startPlacing(e.pick.def());
      case 'board':
        t.boardType = e.pick.type;
        return t.carry('board');
      case 'desk':
        return t.carry(e.pick.what);
      case 'probe':
        t.setMode('probe');
    }
  }

  private renderSections(): void {
    const item = (n: string, key = ''): string =>
      `<button class="mi${n === this.section ? ' cur' : ''}" data-cat="${n}">${n}${key && `<kbd>${key}</kbd>`}</button>`;
    $('#menu-cat').innerHTML =
      `${item(ON_DESK, 'D')}<div class="msep"></div>${[...(this.needed ? [OF_LESSON] : []), 'All parts', ...SECTIONS].map((n) => item(n)).join('')}`;
  }

  private tileHTML(e: Entry): string {
    return `<button class="tile${this.isActive(e) ? ' on' : ''}" data-part="${e.id}">${this.picture(e)}<b>${e.name}</b><span>${e.sub}</span></button>`;
  }

  private render(): void {
    const desk = this.showsDesk;
    this.list.hidden = desk;
    this.deskBox.hidden = !desk;
    if (desk) return this.deskList?.search(this.search.value);
    const q = this.search.value.trim().toLowerCase();
    const lesson = this.section === OF_LESSON ? this.needed : null;
    const found = searchParts(lesson && !q ? this.entries.filter((x) => lesson.includes(x.id)) : this.entries, q);
    // "Blue LED" brings out a blue one.
    this.ledColor = colorIn(q) ?? this.ledColor;
    // And "BC547" one of those, not the transistor whose tile it shares.
    this.named = Object.keys(SAME_TILE).find((id) => id.toLowerCase() === q);
    let html = '';
    if (!q && this.section === 'All parts' && this.recent.length)
      html += `<div class="sect"><h3>Recent</h3><div class="grid">${this.recent
        .map((id) => this.entries.find((x) => x.id === id))
        .filter((x): x is Entry => !!x)
        .map((x) => this.tileHTML(x))
        .join('')}</div></div>`;
    for (const name of SECTIONS) {
      if (!q && !lesson && this.section !== 'All parts' && this.section !== name) continue;
      const hits = found.filter((x) => x.section === name);
      if (!hits.length) continue;
      html += `<div class="sect"><h3>${name}</h3><div class="grid">${hits.map((x) => this.tileHTML(x)).join('')}</div></div>`;
    }
    const safe = q.replace(/[<>&"]/g, '');
    // Wires aren't a part to pick up, so looking for one here says where they are.
    const wire = /^(jumper|wire|cable|dupont)/.test(q);
    this.list.innerHTML =
      html || `<div class="none">${wire ? 'Wires come from the Wire tool (W)' : `Nothing called “${safe}”`}</div>`;
    this.activeKey = '\0';
    this.refresh();
  }

  private readRecent(): string[] {
    const list = readJson('recentParts', []);
    if (!Array.isArray(list)) return [];
    // Earlier versions kept the part's id and value; a tile id or a part's id both find their tile.
    const ids = list
      .map((r: unknown) => (typeof r === 'string' ? r : r && typeof r === 'object' && 'def' in r ? String(r.def) : ''))
      .map((id) => (id.startsWith('led-') ? 'led' : id.startsWith('7seg-') ? '7seg-cc' : (SAME_TILE[id] ?? id)))
      .filter((id) => this.entries.some((x) => x.id === id));
    return [...new Set(ids)].slice(0, RECENT_MAX);
  }

  /** Recent fills in above the list; the list scrolls by the same amount so nothing you're looking at moves. */
  private addRecent(id: string): void {
    const next = [id, ...this.recent.filter((x) => x !== id)].slice(0, RECENT_MAX);
    if (next.join() === this.recent.join()) return;
    this.recent = next;
    writeJson('recentParts', this.recent);
    const h = this.list.scrollHeight;
    this.render();
    const d = this.list.scrollHeight - h;
    if (d > 0) this.list.scrollTop += d;
  }

  /** Pressing a tile and dragging brings its part out onto the desk; a plain click still picks it up. */
  private dragOut(e: Entry, down: PointerEvent): void {
    const canvas = $('#viewport');
    const ghost = $('#ghost');
    const over = (ev: PointerEvent): boolean => document.elementFromPoint(ev.clientX, ev.clientY) === canvas;
    let dragging = false;
    const t = this.tools;
    if (!t) return;
    const move = (ev: PointerEvent): void => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - down.clientX, ev.clientY - down.clientY) < 6) return;
        dragging = true;
        document.body.classList.add('dragging');
        ghost.innerHTML = this.picture(e);
        this.addRecent(e.id);
        switch (e.pick.kind) {
          case 'part':
            t.beginDragIn(e.pick.def());
            break;
          case 'board':
            t.boardType = e.pick.type;
            t.beginDragIn('board');
            break;
          case 'desk':
            t.beginDragIn(e.pick.what);
            break;
          case 'probe':
            t.setMode('probe');
        }
      }
      // Over the 3D view the part itself shows where it'll go; elsewhere a picture follows the pointer.
      const inside = over(ev);
      ghost.classList.toggle('show', !inside);
      ghost.style.left = `${ev.clientX}px`;
      ghost.style.top = `${ev.clientY}px`;
      t.moveDragIn(ev, inside);
    };
    const up = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!dragging) return;
      this.dragged = true;
      window.setTimeout(() => (this.dragged = false), 0);
      document.body.classList.remove('dragging');
      ghost.classList.remove('show');
      if (e.pick.kind === 'probe') t.dropProbe(over(ev) ? ev : null);
      else t.endDragIn(ev, over(ev));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
}
