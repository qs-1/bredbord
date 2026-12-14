// An Arduino sketch made into the C++ file the compiler takes, as the Arduino IDE does it: Arduino.h comes
// in by itself, and a function can be called above where it's written.

import { parser } from '@lezer/cpp';
import type { SyntaxNode } from '@lezer/common';

/** What the compiler is told the sketch and the declarations added to it are called. */
export const SKETCH = 'sketch.ino';
export const ADDED = 'added';

/** The declarator inside `*` and `&`, if it's a plain function's: `T::f`, operators and `ISR(…)` don't count. */
function functionIn(definition: SyntaxNode): SyntaxNode | null {
  let node = definition.lastChild?.prevSibling ?? null;
  while (node && /^(Pointer|Reference)Declarator$/.test(node.name)) node = node.lastChild;
  if (node?.name !== 'FunctionDeclarator' || node.firstChild?.name !== 'Identifier') return null;
  return definition.firstChild!.from === node.from ? null : node;
}

/** `int add(int a, int b = 2)` from its definition. A value given to a parameter may only be said once. */
function declaration(source: string, definition: SyntaxNode): string {
  const cuts: [number, number][] = [];
  const parameters = functionIn(definition)!.getChild('ParameterList');
  for (const p of parameters?.getChildren('OptionalParameterDeclaration') ?? []) {
    const equals = source.indexOf('=', p.from);
    if (equals < p.to) cuts.push([equals, p.to]);
  }
  let text = '';
  let at = definition.from;
  for (const [from, to] of cuts) {
    text += source.slice(at, from);
    at = to;
  }
  return `${(text + source.slice(at, definition.lastChild!.from))
    .replace(/\/\/.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim()};`;
}

export function toCpp(sketch: string): string {
  const functions = parser
    .parse(sketch)
    .topNode.getChildren('FunctionDefinition')
    .filter((f) => f.lastChild?.name === 'CompoundStatement' && functionIn(f));
  // Everything they might mention, such as a struct, comes before the first one or isn't needed yet.
  const at = functions.length ? sketch.lastIndexOf('\n', functions[0].from) + 1 : sketch.length;
  const line = sketch.slice(0, at).split('\n').length;
  return [
    '#include <Arduino.h>',
    `#line 1 "${SKETCH}"`,
    `${sketch.slice(0, at)}${at && sketch[at - 1] !== '\n' ? '\n' : ''}#line 1 "${ADDED}"`,
    ...functions.map((f) => declaration(sketch, f)),
    `#line ${line} "${SKETCH}"`,
    sketch.slice(at),
    '',
  ].join('\n');
}
