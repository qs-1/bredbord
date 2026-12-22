// The chip on each module (`ModuleDef` in parts.ts), by the part's id.

import type { ChipModel } from '../chips';
import { SSD1306_MODEL } from './ssd1306';

export const MODULE_MODELS: Readonly<Record<string, ChipModel>> = {
  'oled-ssd1306': SSD1306_MODEL,
};
