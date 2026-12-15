// The 1.8" colour TFT module: a 128 × 160 panel with an ST7735 controller, on pins 1–8 GND, VCC, SCL,
// SDA, RES, DC, CS, BL (the backlight, an LED behind a resistor on the module, is in the simulator).
//
// The controller takes bytes over SPI the way the datasheet has it: a bit on each rising SCL while CS is
// low, eight to a byte, DC low for a command and high for its parameters or pixels. RES low, or a
// software reset, puts it back to its power-on state: asleep, display off, which on the panel is white.
// It draws into its memory through the window set by CASET and RASET, in the order MADCTL says, in
// 16-bit or 18-bit colour (COLMOD). Driven by a microcontroller with nothing else on SCL and SDA, it's
// handed bytes whole (`word`) instead of following the clock. Where all its signals come from a Pico that runs on
// a thread of its own, the controller runs there with it (see pico/apart.ts) and what it has drawn comes here whole (`show`).

import type { ChipIO, ChipModel, ChipState } from './chips';

/** The panel, as the controller addresses it: 128 columns, 160 rows. */
export const TFT_PANEL_W = 128;
export const TFT_PANEL_H = 160;
/** The picture as the module sits on the desk: landscape, the panel's first column along the top. */
export const TFT_W = 160;
export const TFT_H = 128;

const SCL = 3;
const SDA = 4;
const RES = 5;
const DC = 6;
const CS = 7;

export interface TftState {
  /** The panel's memory, RGB 5-6-5 by row from the top left, red in the top bits. */
  ram: Uint16Array;
  cmd: number;
  args: number[];
  xs: number;
  xe: number;
  ys: number;
  ye: number;
  x: number;
  y: number;
  madctl: number;
  /** Bits per pixel: 16, or 18 sent as three bytes. */
  depth: 16 | 18;
  /** The bytes of a pixel so far, and how many. */
  part: number;
  parts: number;
  asleep: boolean;
  on: boolean;
  inverted: boolean;
  /** Counts changes to what's shown, so a picture is only redrawn when it's changed. */
  seq: number;
  /** A byte coming in bit by bit. */
  bits: number;
  acc: number;
  reset: boolean;
}

export function freshTft(): TftState {
  return {
    ram: new Uint16Array(TFT_PANEL_W * TFT_PANEL_H),
    cmd: 0,
    args: [],
    xs: 0,
    xe: TFT_PANEL_W - 1,
    ys: 0,
    ye: TFT_PANEL_H - 1,
    x: 0,
    y: 0,
    madctl: 0,
    depth: 18,
    part: 0,
    parts: 0,
    asleep: true,
    on: false,
    inverted: false,
    seq: 0,
    bits: 0,
    acc: 0,
    reset: false,
  };
}

/** Back to how it powers up; what's in its memory stays. */
export function resetTft(t: TftState): void {
  const { ram, seq } = t;
  Object.assign(t, freshTft(), { ram, seq: seq + 1 });
}

function pixel(t: TftState, rgb: number): void {
  const { madctl } = t;
  // Row and column exchange (MV), then each mirrored (MY, MX), from the window's address to the panel's.
  let col = madctl & 0x20 ? t.y : t.x;
  let row = madctl & 0x20 ? t.x : t.y;
  if (madctl & 0x40) col = TFT_PANEL_W - 1 - col;
  if (madctl & 0x80) row = TFT_PANEL_H - 1 - row;
  if (col >= 0 && col < TFT_PANEL_W && row >= 0 && row < TFT_PANEL_H) {
    // The panel's sub-pixels are BGR: with MADCTL's BGR bit the controller swaps, so red comes first.
    if (!(madctl & 0x08)) rgb = ((rgb & 0x1f) << 11) | (rgb & 0x07e0) | (rgb >> 11);
    t.ram[row * TFT_PANEL_W + col] = rgb;
  }
  if (++t.x > t.xe) {
    t.x = t.xs;
    if (++t.y > t.ye) t.y = t.ys;
  }
}

/** A byte on its bus: a command, or data for the last one. */
export function tftByte(t: TftState, data: boolean, b: number): void {
  if (!data) {
    t.cmd = b;
    t.args = [];
    t.part = t.parts = 0;
    switch (b) {
      case 0x01:
        resetTft(t);
        break;
      case 0x10:
        t.asleep = true;
        break;
      case 0x11:
        t.asleep = false;
        break;
      case 0x20:
      case 0x21:
        t.inverted = b === 0x21;
        break;
      case 0x28:
      case 0x29:
        t.on = b === 0x29;
        break;
      case 0x2c:
        t.x = t.xs;
        t.y = t.ys;
        break;
    }
    t.seq++;
    return;
  }
  const { args } = t;
  switch (t.cmd) {
    case 0x2a:
    case 0x2b:
      args.push(b);
      if (args.length === 4) {
        const from = (args[0] << 8) | args[1];
        const to = (args[2] << 8) | args[3];
        if (t.cmd === 0x2a) [t.xs, t.xe] = [from, to];
        else [t.ys, t.ye] = [from, to];
      }
      break;
    case 0x36:
      if (!args.length) t.madctl = b;
      args.push(b);
      break;
    case 0x3a:
      // 5: 16 bits a pixel; 6: 18; 3 (12 bits) isn't taken.
      if (!args.length && (b & 7) >= 5) t.depth = (b & 7) === 5 ? 16 : 18;
      args.push(b);
      break;
    case 0x2c:
    case 0x3c:
      t.part = (t.part << 8) | b;
      if (++t.parts < (t.depth === 16 ? 2 : 3)) break;
      if (t.depth === 16) pixel(t, t.part);
      else pixel(t, ((t.part >> 8) & 0xf800) | ((t.part >> 5) & 0x07e0) | ((t.part >> 3) & 0x1f));
      t.part = t.parts = 0;
      t.seq++;
      break;
  }
}

/** What the screen shows, TFT_W × TFT_H RGBA from the top left: white while it's asleep or off. */
export function tftPicture(t: TftState, out: Uint8Array = new Uint8Array(TFT_W * TFT_H * 4)): Uint8Array {
  const blank = t.asleep || !t.on;
  const flip = t.inverted ? 0xffff : 0;
  for (let r = 0; r < TFT_H; r++) {
    for (let c = 0; c < TFT_W; c++) {
      const v = blank ? 0xffff : t.ram[(TFT_PANEL_H - 1 - c) * TFT_PANEL_W + r] ^ flip;
      const o = (r * TFT_W + c) * 4;
      out[o] = ((v >> 11) & 31) * 8.226;
      out[o + 1] = ((v >> 5) & 63) * 4.048;
      out[o + 2] = (v & 31) * 8.226;
      out[o + 3] = 255;
    }
  }
  return out;
}

const listening = (io: ChipIO, s: ChipState): TftState | null => {
  const t = (s.tft ??= freshTft());
  return io.get(RES) ? t : null;
};

export const TFT_MODEL: ChipModel = {
  family: 'CMOS',
  vcc: 2,
  gnd: 1,
  inputs: [SCL, SDA, RES, DC, CS],
  outputs: [],
  minVcc: 2.8,
  reads: { mode: 'serial', clock: SCL, data: SDA, select: CS, also: [RES, DC] },
  eval(io, s) {
    const t = (s.tft ??= freshTft());
    if (!io.get(RES)) {
      if (!t.reset) resetTft(t);
      t.reset = true;
      return;
    }
    t.reset = false;
    if (io.get(CS)) {
      t.bits = t.acc = 0;
      return;
    }
    if (!io.rose(SCL)) return;
    t.acc = (t.acc << 1) | io.get(SDA);
    if (++t.bits === 8) {
      tftByte(t, io.get(DC) === 1, t.acc & 0xff);
      t.bits = t.acc = 0;
    }
  },
  word(io, s, value) {
    const t = listening(io, s);
    if (t && !io.get(CS)) tftByte(t, io.get(DC) === 1, value);
  },
  show(s, tft) {
    const { seq, reset } = (s.tft ??= freshTft());
    Object.assign(s.tft, tft, { seq: seq + 1, reset });
  },
};
