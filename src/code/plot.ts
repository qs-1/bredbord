// The numbers in what a program prints, to draw as a graph: "23.5", "Light: 512", "Temp: 23.5 °C  Humidity: 40 %",
// "x=1, y=2" or columns under a line of names. A line that says anything else has none, however many digits it has.

export interface Series {
  name: string;
  /** Which of the lines with numbers each value was on, and what it was. */
  at: number[];
  value: number[];
}

export interface Plot {
  series: Series[];
  /** How many lines had numbers. */
  lines: number;
}

const NUMBER = /^([-+−]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-zµ°%Ω/²³]{0,5})$/i;
const UNIT = /^[a-zµ°%Ω/²³]{1,12}$/i;
/** More words than this before a number are a sentence, not its name. */
const WORDS = 4;

/** The numbers on one line with the names they're given ('' for none), or null if that isn't all there is on it. */
export function numbersIn(line: string): { name: string; value: number }[] | null {
  const words = line
    .replace(/[()[\]{}]/g, ' ')
    // "x = 1", "x= 1" and "x=1" are the same.
    .replace(/\s+([:=])(?=\s|$)/g, '$1')
    .replace(/([:=])(?=[-+−.\d\s]|$)/g, '$1 ')
    .replace(/[,;|]/g, ' , ')
    .split(/\s+/)
    .filter(Boolean);
  const marked = words.some((w) => /[:=]$/.test(w));
  const out: { name: string; value: number }[] = [];
  let waiting: string[] = [];
  /** Nothing but words since the last number: the first of them may be its unit. */
  let after = false;
  const unit = (list: string[]): boolean => after && list.length > 0 && UNIT.test(list[0]);
  for (const word of words) {
    const found = NUMBER.exec(word);
    if (!found) {
      if (word === ',') {
        if (waiting.length > 1 || (waiting.length && !unit(waiting))) return null;
        waiting = [];
        after = false;
      } else waiting.push(word);
      continue;
    }
    // "23 °C Humidity: 40": the first word goes with the number before it.
    // "5 cm 10 cm": so it does with no names about. But "Temp 23 Hum 40" has them.
    if ((marked || out[0]?.name === '') && unit(waiting)) waiting.shift();
    const name = waiting.join(' ').replace(/\s*[:=]$/, '');
    if (waiting.length > WORDS || /[:=]/.test(name) || (name && !/^[a-z_µ°ΔΩ]/i.test(name))) return null;
    out.push({ name, value: Number(found[1].replace('−', '-')) });
    waiting = [];
    after = true;
  }
  if (!out.length || waiting.length > 1 || (waiting.length && !unit(waiting))) return null;
  return out;
}

/** The names a line gives the columns under it ("time,temp,hum"), or null if it isn't one. */
function headingOf(line: string): string[] | null {
  const names = line.split(/[,;|\t]/).map((s) => s.trim());
  return names.length > 1 && names.every((n) => /^[a-z_][\w °%/().-]{0,23}$/i.test(n)) ? names : null;
}

/** The values in all that has been printed. The last line isn't done till it's ended; `cut` says the first is a remnant. */
export function plotOf(text: string, cut = false): Plot {
  const all = text.split('\n').slice(cut ? 1 : 0, -1);
  const byName = new Map<string, Series>();
  let headings: string[] | null = null;
  let lines = 0;
  for (const raw of all) {
    const line = raw.trim();
    if (!line) continue;
    const numbers = numbersIn(line);
    if (!numbers) {
      headings = headingOf(line) ?? headings;
      continue;
    }
    const named = headings?.length === numbers.length ? headings : null;
    numbers.forEach(({ name, value }, i) => {
      const called = name || named?.[i] || (numbers.length > 1 ? `Value ${i + 1}` : '');
      let series = byName.get(called);
      if (!series) byName.set(called, (series = { name: called, at: [], value: [] }));
      // The same name twice on a line: the later one counts.
      if (series.at.at(-1) === lines) series.value[series.value.length - 1] = value;
      else {
        series.at.push(lines);
        series.value.push(value);
      }
    });
    lines++;
  }
  // One number in passing ("Found 3 devices") isn't something to follow.
  return { series: [...byName.values()].filter((s) => s.at.length > 1), lines };
}

/** Round numbers from under `low` to over `high`, about `count` steps of them, to rule a graph by. */
export function ticksOf(low: number, high: number, count: number): number[] {
  if (!(high > low)) {
    const room = Math.abs(low) * 0.1 || 1;
    [low, high] = [low - room, high + room];
  }
  const rough = (high - low) / count;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((k) => k * ten).find((s) => s >= rough * 0.999)!;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}
