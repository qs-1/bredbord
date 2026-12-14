// Every language the Code editor knows, by its id.

import { ARDUINO } from './arduino/arduino';
import { ASM6502 } from './asm6502';
import type { Language } from './language';

export const LANGUAGES: Readonly<Record<string, Language>> = Object.fromEntries(
  [ASM6502, ARDUINO].map((l) => [l.id, l]),
);
