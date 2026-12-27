import { describe, expect, it } from 'vitest';
import { boardSpec } from '../src/engine/breadboard';
import { holeKey, occupancy } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { PARTS } from '../src/engine/parts';
import { Facts, isHoleName, isKind } from '../src/lessons/facts';
import { LESSONS } from '../src/lessons/list';
import { loadLesson } from '../src/lessons/load';
import { Watcher } from '../src/lessons/check';
import { endNow, spotsOf } from '../src/lessons/spots';
import { CATALOGUE } from '../src/ui/catalogue';
import { coveredHoles } from '../src/view/covered';
import { firmware } from './helpers/sketch';
import { Learner } from './helpers/learner';

type Doing = (l: Learner) => unknown;

/** Does a lesson's steps one by one, each of which has to be done by what's done for it and not before. */
async function doneBy(id: string, doing: readonly Doing[]): Promise<Learner> {
  const l = await Learner.of(id);
  expect(doing, `${id} has as many steps`).toHaveLength(l.lesson.steps.length);
  for (const [i, act] of doing.entries()) {
    expect(l.verdict.done, `${id}, step ${i + 1} before anything's done for it`).toBe(false);
    await act(l);
    l.wait(4);
    expect(l.verdict, `${id}, step ${i + 1}`).toEqual({ done: true });
    l.next();
  }
  return l;
}

/** A lesson with its first steps done. */
async function upTo(id: string, doing: readonly Doing[]): Promise<Learner> {
  const l = await Learner.of(id);
  for (const act of doing) {
    await act(l);
    l.wait(4);
    expect(l.next(), l.verdict.wrong).toBe(true);
  }
  return l;
}

const RIGHT: Record<string, readonly Doing[]> = {
  light: [
    (l) => l.power(true),
    (l) => l.put('led-red', 'c11 c12'),
    (l) => l.put('resistor', 'T+10 a11', { value: 470 }),
    (l) => l.wire('a12 T-11'),
  ],
  button: [
    (l) => l.put('button', 'e16 f16 e18 f18'),
    (l) => l.wire('a12 a16'),
    (l) => l.wire('a18 T-16'),
    (l) => l.press(),
  ],
  brightness: [
    (l) => l.set('resistor', { value: 10_000 }),
    (l) => l.set('resistor', { value: 330 }),
    (l) => l.set('resistor', { value: 680 }),
  ],
  'two-lights': [
    (l) => l.put('led-green', 'e12 e13'),
    (l) => l.wire('a13 T-12'),
    (l) => l.take('led', 1),
    (l) => l.wire('a12 T-11').put('resistor', 'T+16 a19', { value: 220 }).put('led-red', 'c19 c20').wire('a20 T-17'),
    (l) => l.take('led'),
  ],
  dimmer: [
    (l) => l.put('pot', 'd14 d15 d16').set('pot', { value: 10_000 }),
    (l) => l.wire('a14 T-12', 'a16 T+14'),
    (l) => l.put('resistor', 'a15 a21', { value: 470 }).put('led-red', 'c21 c22').wire('a22 T-19'),
    (l) => l.turn(),
  ],
  fade: [
    (l) => l.press(),
    (l) => l.put('cap-electrolytic', 'g20 g21', { value: 1000e-6 }).wire('j21 B-18'),
    (l) => l.press(),
  ],
  transistor: [
    (l) => l.put('2N3904', 'd14 d15 d16'),
    (l) => l.wire('a14 T-12'),
    (l) => l.put('resistor', 'T+17 a20', { value: 470 }).put('led-red', 'c20 c21').wire('a21 a16'),
    (l) => l.put('button', 'e5 f5 e7 f7').wire('a5 T+5').put('resistor', 'a7 a15', { value: 10_000 }),
    (l) => l.press(),
  ],
  blink: [
    (l) => l.put('NE555', 'f12 f13 f14 f15 e15 e14 e13 e12'),
    (l) => l.wire('a12 T+10', 'j12 B-11'),
    (l) => l.wire('j15 B+13', 'g13 d14'),
    (l) => l.put('cap-electrolytic', 'j13 B-12', { value: 10e-6 }),
    (l) => l.put('resistor', 'T+11 a13', { value: 1000 }).put('resistor', 'b13 b19', { value: 47_000 }).wire('a19 a14'),
    (l) => l.put('resistor', 'j14 j20', { value: 470 }).put('led-red', 'h20 h21').wire('j21 B-18'),
  ],
  lock: [
    (l) => l.put('slide-switch', 'h3 h4 h5').put('slide-switch', 'h21 h22 h23'),
    (l) => l.wire('j3 B+3', 'j5 B-5', 'j21 B+18', 'j23 B-20'),
    (l) => l.wire('j4 j11', 'j22 j12'),
    (l) => l.put('resistor', 'j13 j8', { value: 470 }).put('led-red', 'g8 g9').wire('j9 B-8').trySwitches(),
    (l) =>
      l
        .wire('i13 i14', 'h14 h15')
        .put('resistor', 'j16 j25', { value: 470 })
        .put('led-green', 'g25 g26')
        .wire('j26 B-22')
        .trySwitches(),
  ],
  nano: [
    (l) => l.put('resistor', 'j12 j4', { value: 470 }).put('led-red', 'g4 g5').wire('j5 j11'),
    async (l) => l.set('nano', { firmware: await firmware(sourceOf(l)) }),
    async (l) => l.set('nano', { firmware: await firmware(blinking(l, 500)) }),
    async (l) => l.set('nano', { firmware: await firmware(blinking(l, 100)) }),
  ],
};

const sourceOf = (l: Learner): string => l.doc.parts.find((p) => p.def === 'nano')!.source!;
const blinking = (l: Learner, ms: number): string =>
  sourceOf(l).replace('  delay(500);\n', `  delay(${ms});\n  digitalWrite(2, LOW);\n  delay(${ms});\n`);

/** Things done wrong: after how many steps, what's done instead, and what the lesson says about it, if it says anything. */
const WRONG: Record<string, readonly [why: string, steps: number, act: Doing, says?: RegExp][]> = {
  light: [
    ['an LED with both legs in one column', 1, (l) => l.put('led-red', 'c11 d11'), /same strip of holes/],
    ['no resistor', 2, (l) => l.wire('a11 T+10', 'a12 T-11'), /^Too much current|^Nothing holds the current back/],
    ['a resistor that’s far too big', 2, (l) => l.put('resistor', 'T+10 a11', { value: 47_000 }), /is 47 kΩ/],
    [
      'an LED that’s in backwards',
      2,
      (l) => l.put('resistor', 'T+10 a12', { value: 470 }).wire('a11 T-9'),
      /backwards/,
    ],
    ['the last wire a column off', 3, (l) => l.wire('a13 T-11')],
  ],
  button: [
    ['no button at all: a wire', 3, (l) => l.wire('b16 b18').press(), /with the button up/],
    ['a wire between legs that are always joined', 2, (l) => l.wire('j16 B-14').press(), /with the button up/],
    ['a button that goes nowhere', 1, (l) => l.wire('a12 a20')],
  ],
  brightness: [
    ['the resistor left as it was', 0, (l) => l],
    ['too little for the second step', 1, (l) => l.set('resistor', { value: 1000 })],
    ['a resistor that’s about twice what it should be', 2, (l) => l.set('resistor', { value: 1500 })],
    ['a resistor that lets far too much through', 1, (l) => l.set('resistor', { value: 10 }), /^Too much current/],
  ],
  'two-lights': [
    ['two LEDs that don’t meet', 0, (l) => l.put('led-red', 'e14 e15')],
    [
      'two LEDs that share a resistor',
      3,
      (l) => l.wire('a12 T-10', 'b11 b19').put('led-red', 'c19 c20').wire('a20 T-17'),
      /share a resistor/,
    ],
    ['a second LED that’s in backwards', 1, (l) => l.take('led', 1).put('led-red', 'e13 e12').wire('a13 T-11')],
  ],
  dimmer: [
    ['a knob of 1 MΩ', 0, (l) => l.put('pot', 'd14 d15 d16'), /is 1 MΩ/],
    [
      'the light on an outer leg',
      2,
      (l) => l.put('resistor', 'b14 b21', { value: 470 }).put('led-red', 'c21 c22').wire('a22 T-19').turn(),
    ],
    [
      'both outer legs on +',
      1,
      (l) =>
        l
          .wire('a14 T+12', 'a16 T+14')
          .put('resistor', 'a15 a21', { value: 470 })
          .put('led-red', 'c21 c22')
          .wire('a22 T-19')
          .turn(),
    ],
  ],
  fade: [
    ['a capacitor of 1 µF', 1, (l) => l.put('cap-electrolytic', 'g20 g21').wire('j21 B-18').press(), /is 1 µF/],
    [
      'a capacitor that’s in backwards',
      1,
      (l) => l.put('cap-electrolytic', 'g21 g20', { value: 1000e-6 }).wire('j21 B-18').press(1),
      /backwards|^Reversed/,
    ],
    [
      'a capacitor on the wrong side of the button',
      1,
      (l) => l.put('cap-electrolytic', 'h14 h15', { value: 1000e-6 }).wire('j15 B-13').press(),
    ],
  ],
  transistor: [
    [
      'the LED’s current through the button',
      3,
      (l) =>
        l.put('button', 'e5 f5 e7 f7').wire('a5 T-5', 'a7 b16').put('resistor', 'j7 T+20', { value: 10_000 }).press(),
    ],
    [
      'no resistor to its B leg',
      3,
      (l) => l.put('button', 'e5 f5 e7 f7').wire('a5 T+5', 'a7 a15').press(),
      /too much current goes into the B leg/,
    ],
    [
      'its E leg and C leg swapped',
      1,
      (l) => l.wire('a16 T-14').put('resistor', 'T+17 a20', { value: 470 }).put('led-red', 'c20 c21').wire('a21 a15'),
    ],
  ],
  blink: [
    ['power the wrong way round', 1, (l) => l.wire('a12 T-10', 'j12 B+11'), /backwards|joined to −/],
    [
      'a capacitor so small that it blinks too fast to see',
      3,
      (l) =>
        l
          .put('cap-ceramic', 'j13 B-12', { value: 100e-9 })
          .put('resistor', 'T+11 a13', { value: 1000 })
          .put('resistor', 'b13 b19', { value: 47_000 })
          .wire('a19 a14')
          .put('resistor', 'j14 j20', { value: 470 })
          .put('led-red', 'h20 h21')
          .wire('j21 B-18')
          .wait(6),
      /is 0\.1 µF/,
    ],
    [
      'pins 2 and 6 not joined',
      2,
      (l) =>
        l
          .wire('j15 B+13')
          .put('resistor', 'T+11 a13', { value: 1000 })
          .put('resistor', 'b13 b19', { value: 47_000 })
          .wire('a19 a14')
          .put('cap-electrolytic', 'a14 T-12', { value: 10e-6 })
          .put('resistor', 'j14 j20', { value: 470 })
          .put('led-red', 'h20 h21')
          .wire('j21 B-18')
          .wait(5),
    ],
  ],
  lock: [
    [
      'both inputs on one switch',
      2,
      (l) => {
        expect(l.wire('j4 j11', 'i11 i12').next()).toBe(true);
        l.put('resistor', 'j13 j8', { value: 470 }).put('led-red', 'g8 g9').wire('j9 B-8').trySwitches();
      },
      /on in 2 of the 4 settings/,
    ],
    [
      'only two of the four ways tried',
      3,
      (l) =>
        l
          .put('resistor', 'j13 j8', { value: 470 })
          .put('led-red', 'g8 g9')
          .wire('j9 B-8')
          .set('slide', { state: 1 })
          .wait(0.5),
    ],
    [
      'the green light on the first gate too',
      4,
      (l) => l.put('resistor', 'i13 j25', { value: 470 }).put('led-green', 'g25 g26').wire('j26 B-22').trySwitches(),
      /No light is on in exactly 1/,
    ],
  ],
  nano: [
    ['the light on D3', 0, (l) => l.put('resistor', 'j13 j4', { value: 470 }).put('led-red', 'g4 g5').wire('j5 j11')],
    ['nothing written to it', 1, (l) => l.wait(3)],
    ['a light that never goes off', 2, (l) => l.wait(12), /lit all the time/],
    [
      'blinking no faster than before',
      3,
      async (l) => l.set('nano', { firmware: await firmware(blinking(l, 400)) }).wait(3),
      /blinks once in/,
    ],
  ],
};

describe('Lessons', () => {
  it('are all here, each with a file of its own', async () => {
    expect(Object.keys(RIGHT)).toEqual(LESSONS.map((l) => l.id));
    for (const { id } of LESSONS) expect(await loadLesson(id), id).toBeTruthy();
    expect(await loadLesson('nothing')).toBeNull();
    expect(await loadLesson('toString')).toBeNull();
  });

  describe.each(LESSONS.map((l) => l.id))('%s', (id) => {
    it('is done by a finished circuit, step by step', () => doneBy(id, RIGHT[id]), 120_000);

    it.each(WRONG[id])(
      'isn’t done by %s',
      async (_, steps, act, says) => {
        const l = await upTo(id, RIGHT[id].slice(0, steps));
        await act(l);
        l.wait(1);
        expect(l.verdict.done).toBe(false);
        if (says) expect(l.verdict.wrong).toMatch(says);
      },
      120_000,
    );

    it('starts from a circuit that opens whole, with parts there are', async () => {
      const { start, parts, steps } = (await loadLesson(id))!;
      const read = readDoc(start);
      expect(read).toMatchObject({ whole: true, notes: [] });
      expect('doc' in read && read.doc).toEqual(start);
      const tiles = CATALOGUE.map((c) => c.id);
      for (const part of parts) expect(tiles).toContain(part);
      for (const step of steps) {
        for (const text of [step.say, step.tap ?? step.say]) expect(text).toMatch(/^.+[.;]$/s);
        expect(step.title).toMatch(/^[A-Z].*[^.]$/);
        for (const need of step.need)
          if ('part' in need)
            expect(Object.values(PARTS).some((d) => isKind({ id: '', def: d.id, pins: [] }, need.part))).toBe(true);
      }
    });

    it('names the holes things go in', async () => {
      const l = await Learner.of(id);
      for (const [i, act] of RIGHT[id].entries()) {
        await act(l);
        l.wait(4);
        l.next();
        const used = [...l.doc.parts.flatMap((p) => p.pins), ...l.doc.wires.flatMap((w) => [w.a, w.b])].map(
          (r) => r.hole,
        );
        for (const hole of l.lesson.steps[i].say.match(/\b[a-j]\d{1,2}\b/g) ?? [])
          expect(used, `step ${i + 1}`).toContain(hole);
      }
    }, 60_000);

    it('has hints that point at holes that are there and free, as far as it has been built', async () => {
      const l = await Learner.of(id);
      for (const [i, act] of RIGHT[id].entries()) {
        const facts = new Facts(l.doc, new Connectivity(l.doc));
        const [taken, covered] = [occupancy(l.doc), coveredHoles(l.doc)];
        const { at: named } = l.lesson.steps[i];
        for (const end of named.flatMap((e) => e.split('|')).filter(isHoleName))
          expect(boardSpec('bb400').hole(end), end).toBeTruthy();
        const at = named.map((end) => endNow(end, facts));
        const spots = spotsOf(at, facts, (ref) => !taken.has(holeKey(ref)) && !covered.has(holeKey(ref)));
        // A leg named before its part is there has no hole yet.
        const here = at.filter((end) => isHoleName(end) || end === '+' || end === '-' || facts.at(end).size);
        expect(spots.holes.length + new Set(spots.parts).size, `${id}, step ${i + 1}`).toBeGreaterThanOrEqual(
          here.length,
        );
        expect(new Set(spots.holes.map(holeKey)).size).toBe(spots.holes.length);
        for (const ref of spots.holes) expect(taken.has(holeKey(ref)) || covered.has(holeKey(ref))).toBe(false);
        // A hole that's named is where it says, so that the words about it are right.
        for (const end of at.filter(isHoleName))
          expect(
            spots.holes.map((h) => h.hole),
            `${id}, step ${i + 1}`,
          ).toContain(end);
        await act(l);
      }
    }, 120_000);
  });

  it('let a circuit be built in another order, or another way', async () => {
    const l = await upTo('light', RIGHT.light.slice(0, 2));
    // The resistor on the other side of the LED.
    l.wire('a11 T+10').put('resistor', 'a12 T-11', { value: 1000 });
    expect(l.next()).toBe(true);
    expect(l.verdict).toEqual({ done: true });

    // The 555's whole circuit before its steps are looked at.
    const timer = await Learner.of('blink');
    for (const act of RIGHT.blink) act(timer);
    timer.wait(4);
    for (const _ of timer.lesson.steps) {
      timer.wait(4);
      expect(timer.next(), `step ${timer.at + 1}: ${timer.verdict.wrong}`).toBe(true);
    }
  });

  it('take a button wired on either side of the gap', async () => {
    const l = await upTo('button', RIGHT.button.slice(0, 1));
    expect(l.wire('a12 j16').next(), l.verdict.wrong).toBe(true);
    expect(l.wire('j18 B-16').next(), l.verdict.wrong).toBe(true);
    // Both wires on one of its sides go round it, not through it.
    const round = await upTo('button', RIGHT.button.slice(0, 2));
    expect(round.wire('j16 B-14').verdict.done).toBe(false);
  });

  it('take any colour of LED and any resistor they say will do', async () => {
    const l = await upTo('dimmer', RIGHT.dimmer.slice(0, 2));
    l.put('resistor', 'a15 a21', { value: 1000 }).put('led-blue', 'c21 c22').wire('a22 T-19');
    expect(l.next(), l.verdict.wrong).toBe(true);
    expect(l.turn().verdict).toEqual({ done: true });
  });

  it('don’t call a light stuck that only blinks slowly', async () => {
    const l = await upTo('nano', RIGHT.nano.slice(0, 3));
    l.set('nano', { firmware: await firmware(blinking(l, 1500)) });
    const said = new Set<string | undefined>();
    for (let t = 0; t < 14; t += 0.1) said.add(l.wait(0.1).verdict.wrong);
    expect([...said].filter((text) => text && !/^It blinks once in/.test(text))).toEqual([]);
    expect([...said].some((text) => text?.startsWith('It blinks once in 3 s.'))).toBe(true);
  }, 120_000);

  it('point at the parts where they were put, not where they might have been', async () => {
    const strips = async (id: string, step: number, ...build: Doing[]): Promise<string[]> => {
      const l = await Learner.of(id);
      for (const act of build) await act(l);
      const taken = occupancy(l.doc);
      const facts = new Facts(l.doc, new Connectivity(l.doc));
      const { holes } = spotsOf(l.lesson.steps[step].at, facts, (ref) => !taken.has(holeKey(ref)));
      const spec = boardSpec('bb400');
      return holes.map(({ hole }) => (spec.hole(hole)!.kind === 'rail' ? hole.slice(0, 2) : hole.replace(/^./, '')));
    };
    // The button a long way from where the lesson would have had it: one side of it, then the other.
    expect((await strips('button', 1, (l) => l.put('button', 'e24 f24 e26 f26')))[1]).toBe('24');
    const wired: Doing = (l) => l.put('button', 'e24 f24 e26 f26').wire('a12 j24');
    expect((await strips('button', 2, wired))[0]).toBe('26');
    // All four outer legs of two switches, and only those of the second once the first is wired.
    const switches: Doing = (l) => l.put('slide-switch', 'h7 h8 h9').put('slide-switch', 'h25 h26 h27');
    expect((await strips('lock', 1, switches)).slice(0, 4).sort()).toEqual(['25', '27', '7', '9']);
    const first: Doing = (l) => switches(l) && l.wire('j7 B+5', 'j9 B-7');
    expect((await strips('lock', 1, first)).slice(0, -2).sort()).toEqual(['25', '27']);
    // An LED that's in already, and where one could go when there's none.
    const led: Doing = (l) => l.put('led-red', 'c27 c28');
    expect(await strips('transistor', 2, RIGHT.transistor[0])).toEqual(expect.arrayContaining(['20', '21']));
    expect(await strips('transistor', 2, RIGHT.transistor[0], led)).toEqual(expect.arrayContaining(['27', '28']));
  });

  it('light holes that can be seen: in front of a part, and in a power row clear of what’s beside them', async () => {
    const l = await Learner.of('light');
    l.power(true).put('led-red', 'c11 c12');
    const lit = (step: number): string[] => {
      const taken = occupancy(l.doc);
      const facts = new Facts(l.doc, new Connectivity(l.doc));
      return spotsOf(l.lesson.steps[step].at, facts, (ref) => !taken.has(holeKey(ref))).holes.map((h) => h.hole);
    };
    // Behind the LED, a11 and b11 are hidden by it. The + hole is the one a resistor turned with R reaches c11's column from.
    expect(lit(2)).toEqual(['d11', 'T+10']);
    l.put('resistor', 'T+10 a11', { value: 470 }).put('capacitor', 'T-10 T+9', { value: 1e-7 });
    expect(lit(3)).toEqual(['d12', 'T-11']);
  });

  it('light the + hole by what goes to +, and the − one by what goes to −', async () => {
    const l = await Learner.of('blink');
    l.put('NE555', 'f12 f13 f14 f15 e15 e14 e13 e12');
    const taken = occupancy(l.doc);
    const facts = new Facts(l.doc, new Connectivity(l.doc));
    const { holes } = spotsOf(l.lesson.steps[1].at, facts, (ref) => !taken.has(holeKey(ref)));
    expect(holes.map((h) => h.hole.replace(/\d+$/, ''))).toEqual(['d', 'g', 'T+', 'B-']);
  });

  it('say nothing of a leg that goes nowhere yet until something has been tried', async () => {
    const l = await Learner.of('light');
    l.power(true).put('led-red', 'c11 c12').put('resistor', 'T+10 a11', { value: 470 });
    const watcher = new Watcher(l.lesson.steps);
    // As the desk has it, with its own hints among the problems.
    const loose = { message: 'The LED’s leg at c12 isn’t connected to anything.', hint: true };
    const look = (conn: Connectivity, ...more: { message: string }[]) => {
      const result = { ...l.result, problems: [loose, ...more] };
      return watcher.look(3, { doc: l.doc, conn, on: true, result, time: 1, pressed: () => false });
    };
    const before = new Connectivity(l.doc);
    expect(look(before)).toEqual({ done: false, note: undefined });
    // The same circuit worked out again, as when a page has just been loaded, is nothing tried.
    expect(look(new Connectivity(l.doc)).wrong).toBeUndefined();
    // What's really wrong is said straight away.
    expect(look(before, { message: 'Too hot' }).wrong).toBe('Too hot');
    l.wire('d12 d14');
    expect(look(new Connectivity(l.doc)).wrong).toBe(loose.message);
  });

  it('can ask for a voltage somewhere', async () => {
    const { start } = (await loadLesson('dimmer'))!;
    const text = { title: '', say: '', at: [] };
    const l = new Learner({
      start,
      parts: [],
      steps: [{ ...text, need: [{ is: 'volts', at: 'pot.2', value: [2, 3] }] }],
    });
    l.put('pot', 'd14 d15 d16', { value: 10_000, state: 900 });
    expect(l.verdict).toEqual({ done: false });
    l.wire('a14 T+12', 'a16 T-14');
    expect(l.verdict.wrong).toMatch(/middle leg is at \d\.\d V\. It should be 2 to 3 V\.$/);
    l.set('pot', { state: 500 });
    expect(l.verdict).toEqual({ done: true });
  });

  it('forget what a circuit did once it’s wired differently', async () => {
    const l = await upTo('button', RIGHT.button.slice(0, 3));
    l.press(0.1);
    expect(l.verdict.done).toBe(true);
    const other = await upTo('button', RIGHT.button.slice(0, 3));
    other.wire('b16 b18').wait(0.1);
    expect(other.verdict.wrong).toMatch(/with the button up/);
    other.doc.wires.pop();
    other.wire('g25 g26').press();
    expect(other.verdict.done).toBe(true);
  });

  it('say the power’s off when that’s why nothing happens', async () => {
    const l = await upTo('button', RIGHT.button.slice(0, 3));
    l.power(false);
    expect(l.verdict).toEqual({ done: false, note: 'The power is off. Turn it on with Power on.' });
  });
});
