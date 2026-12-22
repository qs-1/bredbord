// The chip on each module (`ModuleDef` in parts.ts), by the part's id.

import type { ChipModel } from '../chips';
import { SSD1306_MODEL } from './ssd1306';

/** What a module's model keeps while it has power (`ChipState.module`). */
export interface ModuleState {
  /** What it's doing, in a few words for its card: "Turned to 90°". */
  says?(): string;
  /** What's harming it or stopping it, as a problem of the circuit's: null for nothing. `keep` as in `Problem`. */
  trouble?(): { message: string; keep?: number } | null;
}

export const MODULE_MODELS: Readonly<Record<string, ChipModel>> = {
  'oled-ssd1306': SSD1306_MODEL,
};
