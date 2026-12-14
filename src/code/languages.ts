// Every language the Code editor knows, by its id.

import { ASM6502 } from './asm6502';
import type { Language } from './language';

export const LANGUAGES: Readonly<Record<string, Language>> = { [ASM6502.id]: ASM6502 };
