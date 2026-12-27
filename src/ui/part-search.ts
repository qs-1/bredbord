// Finding a part by what people call it. Every word typed has to fit a tile somewhere, in any order: "red
// led", "timer 555" and "74hc00" all find theirs. A word can be the start of the tile's, another name
// for it, or one letter out.

import type { LedColor } from '../engine/parts';

/** What a tile is searched by. */
export interface Searchable {
  name: string;
  sub: string;
  keywords: string;
}

/** Words said for one another. Any in a group finds tiles with any other. */
const SAME: readonly (readonly string[])[] = [
  ['led', 'lamp', 'bulb'],
  ['supply', 'battery', 'psu', 'source'],
  ['button', 'pushbutton', 'tact'],
  ['cap', 'capacitor'],
  ['pot', 'potentiometer', 'knob', 'dial'],
  ['screen', 'display'],
  ['scope', 'oscilloscope'],
  ['speaker', 'buzzer', 'piezo', 'sound'],
  ['cpu', 'processor', 'microprocessor'],
  ['microcontroller', 'mcu', 'arduino', 'pico', 'esp32'],
  ['memory', 'ram', 'eeprom', 'rom'],
  ['inverter', 'inverters', 'not'],
  ['switches', 'multiplexer', 'mux', 'selector'],
  ['flop', 'latch'],
  ['adder', 'add', 'sum'],
  ['breadboard', 'protoboard', 'board'],
  ['ground', 'gnd', 'vcc', '5v', 'power'],
  ['seven', '7'],
];

/** Words that say nothing about which part. */
const SKIP = new Set(['a', 'an', 'the', 'of', 'for', 'with', 'and', 'chip', 'chips', 'ic', 'part']);

/** 74LS00, 74HC00, SN7400N: one chip in different families, searched for as 7400. */
const logic = (word: string): string =>
  word.replace(/^(?:sn|dm|cd|mm)?(74|54)(?:ls|hct|hc|als|act|ac|as|f|s)?(\d{2,3})[a-z]*$/, '$1$2');

function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9.×]+/)) {
    if (!raw) continue;
    out.push(logic(raw));
    // A part number is known by its number too: NE555 by 555, W65C02S by 6502.
    const number = /^[a-z]{1,2}(\d{3,})[a-z]*$/.exec(raw);
    if (number) out.push(number[1]);
  }
  return out;
}

/** Whether two words are the same but for one letter wrong, missing, extra or swapped with the next. */
function nearly(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [restA, restB] = [a.slice(i), b.slice(i)];
  if (restA.slice(1) === restB.slice(1)) return true;
  if (restA.slice(1) === restB || restA === restB.slice(1)) return true;
  return restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2);
}

function fits(typed: string, words: readonly string[], typos: boolean): boolean {
  const long = typed.length >= 3;
  if (words.some((w) => w.startsWith(typed) || (long && w.includes(typed)))) return true;
  // An s on the end: "leds", "resistors".
  if (long && typed.endsWith('s') && words.some((w) => w === typed.slice(0, -1))) return true;
  for (const group of SAME) if (group.includes(typed) && group.some((w) => words.includes(w))) return true;
  // Numbers one digit out are other parts, so only words are forgiven.
  return typos && typed.length >= 4 && !/\d/.test(typed) && words.some((w) => w.length >= 4 && nearly(typed, w));
}

/**
 * The tiles that fit what's typed. When none fits all of it ("10k resistor"), those that fit the most of it,
 * and only when nothing fits as it's spelt is a slip of the finger allowed for.
 */
export function searchParts<T extends Searchable>(tiles: readonly T[], query: string): T[] {
  const whole = query.trim().toLowerCase();
  const typed = wordsOf(query).filter((w) => !SKIP.has(w));
  if (!typed.length) return whole ? [] : [...tiles];
  const texts = tiles.map((t) => `${t.name} ${t.sub} ${t.keywords}`);
  const words = texts.map(wordsOf);
  for (const typos of [false, true]) {
    const scores = words.map((w, i) =>
      texts[i].toLowerCase().includes(whole) ? typed.length : typed.filter((t) => fits(t, w, typos)).length,
    );
    const best = Math.max(...scores);
    if (best > 0) return tiles.filter((_, i) => scores[i] === best);
  }
  return [];
}

/** Only what fits all of what's typed: of the parts on a desk, the nearest to it isn't what was asked for. */
export function searchAll<T extends Searchable>(things: readonly T[], query: string): T[] {
  const typed = wordsOf(query).filter((w) => !SKIP.has(w));
  return searchParts(things, query).filter((t) => {
    const text = `${t.name} ${t.sub} ${t.keywords}`;
    if (text.toLowerCase().includes(query.trim().toLowerCase())) return true;
    const words = wordsOf(text);
    return typed.every((w) => fits(w, words, true));
  });
}

const COLORS: readonly LedColor[] = ['red', 'green', 'yellow', 'blue', 'white'];

/** The LED colour named in what's typed, if one is. */
export function colorIn(query: string): LedColor | undefined {
  const typed = query.toLowerCase().split(/[^a-z]+/);
  return COLORS.find((c) => typed.includes(c));
}
