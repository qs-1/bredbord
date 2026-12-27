// Whether what a lesson's step asks for is true: from the circuit itself, and from watching it run. It never
// compares the circuit with a right answer. When something is nearly right it says what's wrong.

import type { CircuitDoc, Id, PartDoc } from '../engine/circuit';
import type { Connectivity } from '../engine/netlist';
import { buttonPairs, formatOhms, PARTS } from '../engine/parts';
import { harms, type SimResult } from '../engine/sim/simulator';
import { capitalise, endName, Facts, formatValue, partName, valueOf } from './facts';
import type { Need, Range, Step, Ways } from './lesson';

/** An LED any dimmer than this looks dark. */
const LIT = 0.1;
/** One turned down this far is dim, and one this bright is properly on: a blue one gets to 0.38 through 1 kΩ. */
const DIM = 0.2;
const BRIGHT = 0.3;
/** One that hasn't changed for this long isn't blinking, seconds. */
const STUCK = 5;
/** How long two switches have to stay put before the light counts, seconds: the circuit answers a moment later. */
const SETTLED = 0.05;

/** The circuit as it is right now. */
export interface World {
  doc: CircuitDoc;
  conn: Connectivity;
  on: boolean;
  result: SimResult;
  /** Circuit time, seconds. It goes on when nothing in the circuit changes, which `result`'s doesn't. */
  time: number;
  pressed(id: Id): boolean;
}

export interface Verdict {
  done: boolean;
  /** What's wrong, when it's nearly right. */
  wrong?: string;
  /** Nothing wrong, but something to know: how far it has got. */
  note?: string;
}

interface Found {
  ok: boolean;
  wrong?: string;
  note?: string;
}
const YES: Found = { ok: true };
const NO: Found = { ok: false };
const wrong = (text: string): Found => ({ ok: false, wrong: text });

type Kind = Need['is'];
type Of<K extends Kind> = Extract<Need, { is: K }>;

/** What can be told from how it's wired. The others have to be seen running. */
const STILL = new Set<Kind>(['power', 'put', 'joined', 'light', 'between']);

/** What's been seen of the running circuit, for a need that takes watching. */
interface Seen {
  /** By LED: how dark and how bright it's been, and when it last came on or went off. */
  leds: Map<Id, { low: number; high: number; lit: boolean; since: number; rises: number[] }>;
  knob?: string;
  turned?: boolean;
  /** Lit while no button was down, and while one was. */
  up?: boolean;
  down?: boolean;
  /** Lit through a transistor, and with little going into its base. */
  through?: boolean;
  gently?: boolean;
  /** When the button was let go with the LED lit, and how long it has been lit since. */
  letGo?: number;
  lasted?: number;
  /** For each way the switches have been set, the LEDs that were lit. */
  settings: Map<string, ReadonlySet<Id>>;
  setting?: { key: string; since: number };
}

const within = (v: number, [low, high]: Range): boolean => v >= low * 0.999 && v <= high * 1.001;
const milliamps = (amps: number): string => `${Number((amps * 1000).toPrecision(2))} mA`;
const seconds = (s: number): string => `${Number(s.toPrecision(2))} s`;

/** What to set a part to, when it's set to something else. */
function wrongValue(p: PartDoc, name: string, range: Range): string {
  const [low, high] = range.map((v) => formatValue(name, v));
  const is = `The ${partName(name)} is ${formatValue(name, valueOf(p))}.`;
  return low === high ? `${is} Click it and set it to ${low}.` : `${is} Click it and pick one from ${low} to ${high}.`;
}

export class Watcher {
  private facts: Facts | null = null;
  /** What the wiring says about each need, worked out once for a circuit. */
  private readonly still = new Map<Need, Found>();
  private readonly seen = new Map<Need, Seen>();
  private time = 0;
  /** The step being done, and how things were wired when it began. */
  private began: { at: number; wiring?: string } | null = null;

  constructor(private readonly steps: readonly Step[]) {}

  /** Whether step `at` is done. Asked every frame while the circuit runs, so nothing it does goes unseen. */
  look(at: number, world: World): Verdict {
    this.follow(world);
    const step = this.steps[at];
    if (!step) return { done: false };
    if (this.began?.at !== at) this.began = { at, wiring: this.facts?.wiring };
    const own = step.need.map((need) => this.check(need, world));
    // One that's on the way is done too once the step it leads to is.
    const end = step.onTheWay ? this.steps.slice(at).find((s) => !s.onTheWay) : undefined;
    const goal = end?.need.map((need) => this.check(need, world)) ?? [];

    const { problems, live } = world.result;
    // One that stays listed harms a part: that has to be put right first, whatever else is.
    const harm = world.on && problems.find((p) => harms(p, live));
    if (harm) return { done: false, wrong: harm.message };
    const met = (found: readonly Found[]): boolean => found.length > 0 && found.every((f) => f.ok);
    if (met(own) || met(goal)) return { done: true };
    const says = [...own, ...goal].find((f) => f.wrong)?.wrong;
    if (says) return { done: false, wrong: says };
    if (step.need.some((n) => !STILL.has(n.is))) {
      if (!world.on) return { done: false, note: 'The power is off. Turn it on with Power on.' };
      // What isn't joined up yet is the very thing the step is asking for: no word of it till something has been tried.
      const tried = this.began.wiring !== this.facts?.wiring;
      const trouble = problems.find((p) => !p.hint) ?? (tried ? problems[0] : undefined);
      if (trouble) return { done: false, wrong: trouble.message };
    }
    return { done: false, note: own.find((f) => f.note)?.note };
  }

  /** Works things out afresh for a circuit that has changed, and forgets what it did if it's wired differently now. */
  private follow({ doc, conn, time }: World): void {
    // The power has been off and on: it starts from nothing again.
    if (time < this.time) this.seen.clear();
    this.time = time;
    if (this.facts?.conn === conn) return;
    const facts = new Facts(doc, conn);
    if (facts.wiring !== this.facts?.wiring) this.seen.clear();
    this.facts = facts;
    this.still.clear();
  }

  private check(need: Need, world: World): Found {
    if (need.is === 'power') return world.on && world.result.live ? YES : NO;
    if (!STILL.has(need.is)) return world.on ? this.watch(need, world) : NO;
    let found = this.still.get(need);
    if (!found) this.still.set(need, (found = this.wired(need, this.facts!)));
    return found;
  }

  // ---- from the wiring ----

  private wired(need: Need, facts: Facts): Found {
    switch (need.is) {
      case 'put':
        return this.put(need, facts);
      case 'joined':
        return this.joined(need, facts);
      case 'light':
        return this.light(need, facts);
      case 'between':
        return this.between(need, facts);
      default:
        return NO;
    }
  }

  private put({ part, count = 1, value }: Of<'put'>, facts: Facts): Found {
    const parts = facts.parts(part);
    const apart = parts.filter((p) => {
      const nets = facts.nets(p);
      // Two legs, or three, each go to something else. Longer ones have legs that belong together.
      return nets.length > 3 || new Set(nets).size === nets.length;
    });
    const set = apart.filter((p) => !value || within(valueOf(p), value));
    if (set.length >= count) return YES;
    if (apart.length < parts.length && apart.length < count)
      return wrong(
        `Two legs of the ${partName(part)} are in the same strip of holes, which joins them. Move one a column along.`,
      );
    const off = apart.find((p) => !set.includes(p));
    return value && off && apart.length >= count ? wrong(wrongValue(off, part, value)) : NO;
  }

  private joined({ a, b }: Of<'joined'>, facts: Facts): Found {
    const [from, to] = [facts.at(a), facts.at(b)];
    if ([...from].some((n) => to.has(n))) return YES;
    if (b === '+' && [...from].some((n) => facts.minus.has(n)))
      return wrong(`${capitalise(endName(a))} is joined to −. It goes to +.`);
    if (b === '-' && [...from].some((n) => facts.plus.has(n)))
      return wrong(`${capitalise(endName(a))} is joined to +. It goes to −.`);
    if ([...from].some((n) => facts.isWired(n)))
      return wrong(`There’s something on ${endName(a)}, but it doesn’t get to ${endName(b)}.`);
    return NO;
  }

  private light({ ways, ohms, count = 1 }: Of<'light'>, facts: Facts): Found {
    const right: { ohms: number; through: readonly string[] }[] = [];
    let backwards = false;
    for (const led of facts.parts('led')) {
      const [plus, minus] = facts.nets(led);
      if (plus === minus) continue;
      const line = this.inLine(ways, plus, minus, facts);
      if (line) right.push(line);
      else backwards ||= !!this.inLine(ways, minus, plus, facts);
    }
    // One resistor shared by two LEDs is in line with neither by itself.
    const used = new Set<string>();
    let good = 0;
    for (const line of right) {
      if (!within(line.ohms, ohms) || line.through.some((id) => used.has(id))) continue;
      for (const id of line.through) used.add(id);
      good++;
    }
    if (good >= count) return YES;
    if (right.some((line) => line.ohms === 0))
      return wrong('Nothing holds the current back. The LED needs a resistor in line with it.');
    const [low, high] = ohms.map(formatOhms);
    const off = right.find((line) => !within(line.ohms, ohms));
    if (off) return wrong(`There’s ${formatOhms(off.ohms)} in line with the LED. Use ${low} to ${high}.`);
    if (right.length >= count && count > 1) return wrong('The LEDs share a resistor. Give each one its own.');
    if (backwards) return wrong('The LED is in backwards. Click it and turn it round with Rotate.');
    return NO;
  }

  /** The resistance in line with an LED that has `plus` towards the first end of one of `ways` and `minus` towards the second. */
  private inLine(ways: Ways, plus: number, minus: number, facts: Facts): { ohms: number; through: string[] } | null {
    const [above, below] = [facts.reach(plus), facts.reach(minus)];
    let best: { ohms: number; through: string[] } | null = null;
    for (const [from, to] of ways)
      for (const a of facts.at(from))
        for (const b of facts.at(to)) {
          const [up, down] = [above.get(a), below.get(b)];
          // Not round the LED by a resistor that's across it.
          if (!up || !down || up.through.some((id) => down.through.includes(id))) continue;
          const ohms = up.ohms + down.ohms;
          if (!best || ohms < best.ohms) best = { ohms, through: [...up.through, ...down.through] };
        }
    return best;
  }

  private between({ part, ways, value, legs = [0, 1], count = 1 }: Of<'between'>, facts: Facts): Found {
    let nearly: Found = NO;
    let right = 0;
    for (const p of facts.parts(part)) {
      const nets = facts.nets(p);
      const def = PARTS[p.def];
      // A button has two sides, whichever of its legs are used.
      const ends = def?.kind === 'button' ? buttonPairs(p.pins).map(([leg]) => leg) : legs;
      const [one, two] = ends.map((leg) => nets[leg]);
      if (one === two) continue;
      const turned = [
        [one, two],
        [two, one],
      ];
      // One with a + and a − goes one way round only.
      if (def?.kind === 'capacitor' && def.style === 'electrolytic') {
        const [plus] = ways.find(([a, b]) => facts.at(a).has(two) && facts.at(b).has(one)) ?? [];
        if (plus) {
          nearly = wrong(`The ${partName(part)} is in backwards. Its + leg goes to ${endName(plus)}.`);
          continue;
        }
      }
      if (ways.some(([a, b]) => turned.some(([x, y]) => facts.at(a).has(x) && facts.at(b).has(y)))) {
        if (value && !within(valueOf(p), value)) nearly = wrong(wrongValue(p, part, value));
        else right++;
        continue;
      }
      // One that goes to the supply has a job of its own, and one that's nowhere yet isn't done being put in.
      if (nearly.wrong || turned[0].some((n) => facts.plus.has(n) || facts.minus.has(n) || !facts.isWired(n))) continue;
      for (const [a, b] of ways) {
        const to = turned.some(([x]) => facts.at(a).has(x)) ? b : turned.some(([x]) => facts.at(b).has(x)) ? a : null;
        if (!to) continue;
        nearly = wrong(`One leg of the ${partName(part)} is right. The other has to get to ${endName(to)}.`);
        break;
      }
    }
    return right >= count ? YES : nearly;
  }

  // ---- from watching it ----

  private watch(need: Need, world: World): Found {
    let seen = this.seen.get(need);
    if (!seen) this.seen.set(need, (seen = { leds: new Map(), settings: new Map() }));
    switch (need.is) {
      case 'volts':
        return this.volts(need, world);
      case 'lit':
        return this.lit(need, world);
      case 'amps':
        return this.amps(need, world);
      case 'pressed':
        return this.pressed(need, world, seen);
      case 'dims':
        return this.dims(world, seen);
      case 'fades':
        return this.fades(need, world, seen);
      case 'blinks':
        return this.blinks(need, world, seen);
      case 'settings':
        return this.settings(need, world, seen);
      default:
        return NO;
    }
  }

  private litNow({ result }: World): Set<Id> {
    return new Set([...result.leds].flatMap(([id, led]) => (led.brightness > LIT ? [id] : [])));
  }

  private volts({ at, value }: Of<'volts'>, { result }: World): Found {
    for (const { part, leg } of this.facts!.legs(at)) {
      const v = result.volts(part.pins[leg]);
      if (v === null || Number.isNaN(v)) continue;
      if (within(v, value)) return YES;
      return wrong(`${capitalise(endName(at))} is at ${v.toFixed(1)} V. It should be ${value[0]} to ${value[1]} V.`);
    }
    return NO;
  }

  private lit({ count, of }: Of<'lit'>, world: World): Found {
    const there = this.facts!.parts('led').length;
    if (of !== undefined && there !== of) return NO;
    const lit = this.litNow(world).size;
    if (count === 0 ? lit === 0 : lit >= count) return YES;
    if (count === 0) return wrong('It’s still lit.');
    return lit ? wrong(`${lit === 1 ? 'One is' : `${lit} are`} lit. ${count} should be.`) : NO;
  }

  private amps({ value }: Of<'amps'>, { result }: World): Found {
    const amps = Math.max(0, ...[...result.leds.values()].map((l) => l.current));
    if (within(amps, value)) return YES;
    if (amps < 1e-6) return NO;
    const [low, high] = value.map(milliamps);
    return { ok: false, note: `${milliamps(amps)} goes through the LED now. It should be ${low} to ${high}.` };
  }

  private pressed({ through }: Of<'pressed'>, world: World, seen: Seen): Found {
    const buttons = this.facts!.parts('button');
    if (!buttons.length) return NO;
    const lit = this.litNow(world).size > 0;
    if (buttons.some((b) => world.pressed(b.id))) {
      seen.down = lit;
      const working = [...world.result.transistors.values()].filter((t) => t.collector > 1e-3);
      seen.through = working.length > 0;
      seen.gently = working.some((t) => t.base < t.collector / 2);
    } else seen.up = lit;
    if (seen.up) return wrong('It’s lit with the button up. The current has to go through the button to get to it.');
    if (seen.down === false) return wrong('The button has been down and it stayed dark.');
    if (seen.down && through && !seen.through)
      return wrong('It lights, but its current comes through the button. It should go through the transistor.');
    if (seen.down && through && !seen.gently)
      return wrong('It lights, but far too much current goes into the B leg. Put a 10 kΩ resistor in line with it.');
    return seen.up === false && seen.down ? YES : NO;
  }

  private dims(world: World, seen: Seen): Found {
    const knobs = this.facts!.parts('pot');
    if (!knobs.length) return NO;
    const at = knobs.map((k) => k.state ?? 500).join();
    seen.turned ||= seen.knob !== undefined && seen.knob !== at;
    seen.knob = at;
    let best = 0;
    let bright = 0;
    for (const [id, { brightness }] of world.result.leds) {
      const led = seen.leds.get(id) ?? { low: brightness, high: brightness, lit: false, since: 0, rises: [] };
      led.low = Math.min(led.low, brightness);
      led.high = Math.max(led.high, brightness);
      seen.leds.set(id, led);
      if (led.low <= DIM && led.high >= BRIGHT) return seen.turned ? YES : NO;
      best = Math.max(best, led.high - led.low);
      bright = Math.max(bright, led.high);
    }
    if (!seen.turned || !seen.leds.size) return NO;
    if (bright <= LIT) return wrong('It stays dark as the knob turns.');
    if (best < 0.05) return wrong('It’s just as bright wherever the knob is.');
    return { ok: false, note: 'Turn it from one end to the other.' };
  }

  private fades({ seconds: least }: Of<'fades'>, world: World, seen: Seen): Found {
    const buttons = this.facts!.parts('button');
    const { time } = world;
    const lit = this.litNow(world).size > 0;
    if (buttons.some((b) => world.pressed(b.id))) {
      seen.down = lit;
      seen.letGo = undefined;
      seen.lasted = undefined;
      return NO;
    }
    if (!seen.down) return NO;
    seen.letGo ??= time;
    // Dark: the light has gone out since the button was let go.
    if (!lit) seen.lasted ??= time - seen.letGo;
    if (seen.lasted === undefined) return NO;
    return seen.lasted >= least
      ? YES
      : wrong('It goes dark as soon as the button’s up. The capacitor holds too little to keep it lit.');
  }

  private blinks({ every }: Of<'blinks'>, world: World, seen: Seen): Found {
    const { time } = world;
    let slow: number | undefined;
    let steady: boolean | undefined;
    for (const [id, { brightness }] of world.result.leds) {
      const lit = brightness > LIT;
      const led = seen.leds.get(id) ?? { low: 0, high: 0, lit, since: time, rises: [] };
      seen.leds.set(id, led);
      if (lit !== led.lit) {
        led.lit = lit;
        led.since = time;
        if (lit) led.rises = [...led.rises.slice(-2), time];
      }
      const [a, b, c] = led.rises;
      // One that blinks more slowly than it should isn't stuck.
      const last = led.rises.length > 1 ? led.rises.at(-1)! - led.rises.at(-2)! : 0;
      if (time - led.since > Math.max(every[1], STUCK, last * 1.5)) steady = lit;
      if (c === undefined) continue;
      if (within(b - a, every) && within(c - b, every)) return YES;
      slow = c - b;
    }
    if (steady !== undefined)
      return wrong(steady ? 'It’s lit all the time, or blinks too fast to see.' : 'It stays dark.');
    if (slow !== undefined)
      return wrong(`It blinks once in ${seconds(slow)}. It should be ${seconds(every[0])} to ${seconds(every[1])}.`);
    return NO;
  }

  private settings({ lit: want }: Of<'settings'>, world: World, seen: Seen): Found {
    const switches = this.facts!.parts('slide').slice(0, 2);
    if (switches.length < 2) return NO;
    const key = switches.map((s) => (s.state ? 1 : 0)).join('');
    const { time } = world;
    if (seen.setting?.key !== key) seen.setting = { key, since: time };
    if (time - seen.setting.since >= SETTLED) seen.settings.set(key, this.litNow(world));
    const tried = seen.settings.size;
    if (tried < 4) return { ok: false, note: tried ? `${tried} of the 4 ways to set the switches tried.` : undefined };
    const counts = this.facts!.parts('led').map((l) => [...seen.settings.values()].filter((on) => on.has(l.id)).length);
    if (counts.includes(want)) return YES;
    return wrong(
      counts.length > 1
        ? `No light is on in exactly ${want} of the 4 settings.`
        : `The light is on in ${counts[0] ?? 0} of the 4 settings. It should be ${want}.`,
    );
  }
}
