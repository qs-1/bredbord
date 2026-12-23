// Libraries a sketch can include besides the ones Arduino comes with: the ones people use with the parts on the
// desk. They're written for Bredbord, with the names and the functions sketches expect of the real ones, each a
// header with its code in it, since a sketch is compiled as one file. The compiler only reads what's included.

import { ASCII_FONT } from '../../engine/sim/lcd';

const found = import.meta.glob<string>('./libraries/*.{h,hpp}', { query: '?raw', import: 'default', eager: true });

/** The 5 × 7 letters screens are written with, as columns with the top dot in bit 0, for 0x20–0x7F. */
function font(): string {
  const columns = [...ASCII_FONT];
  // The LCD's ROM has a yen sign and an arrow where these belong.
  columns.splice((0x5c - 0x20) * 5, 5, 0x02, 0x04, 0x08, 0x10, 0x20);
  columns.splice((0x7e - 0x20) * 5, 5, 0x08, 0x04, 0x08, 0x10, 0x08);
  return `#pragma once\n#include <avr/pgmspace.h>\nstatic const unsigned char bredbordFont[] PROGMEM = {${columns.join(',')}};\n`;
}

/**
 * Each by the name it's included by. That's its file's, less a note in brackets, for two that differ only in their
 * capitals: Windows would take those for one file.
 */
export const LIBRARIES: ReadonlyMap<string, string> = new Map([
  ['BredbordFont.h', font()],
  ...Object.entries(found).map(
    ([path, text]) =>
      [
        path
          .split('/')
          .pop()!
          .replace(/ \(.*\)/, ''),
        text,
      ] as const,
  ),
]);

/** Where the compiler finds them: beside Arduino's own headers. */
export const libraryFiles = (): [string, Uint8Array][] =>
  [...LIBRARIES].map(([name, text]) => [`/arduino/core/${name}`, new TextEncoder().encode(text)]);
