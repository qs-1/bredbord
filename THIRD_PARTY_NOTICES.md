# Third-party notices

Bredbord is MIT licensed (see `LICENSE`). It builds on the work below; each keeps its own license.

## Libraries bundled into the app

| Library                                        | License | Copyright                        |
| ---------------------------------------------- | ------- | -------------------------------- |
| [three.js](https://github.com/mrdoob/three.js) | MIT     | © 2010-2026 three.js authors     |
| [avr8js](https://github.com/wokwi/avr8js)      | MIT     | © 2019-2025 Uri Shaked           |
| [CodeMirror](https://codemirror.net) and Lezer | MIT     | © Marijn Haverbeke and others    |

The full license texts ship with each package in `node_modules/<name>/LICENSE`.

## Fonts

Atkinson Hyperlegible Next and Mono, Barlow Semi Condensed and Sometype Mono are bundled from the
[Fontsource](https://fontsource.org) packages and are under the SIL Open Font License 1.1; the license
texts ship in `node_modules/@fontsource*/<name>/LICENSE`.

## The Arduino compiler

Sketches are compiled in the browser by GCC, built for it from the official sources. `native/avr/` has
the address and checksum of each source and the steps that build it. The compiler is a program of its own
that Bredbord runs; its files are in `public/arduino/` and `src/code/arduino/kit/`.

| Work                                                                          | License                                          | Copyright                           |
| ----------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------- |
| [GCC](https://gcc.gnu.org) 14.3.0                                             | GPL-3.0-or-later, with the Runtime Library Exception | © Free Software Foundation      |
| [GNU Binutils](https://www.gnu.org/software/binutils/) 2.44                   | GPL-3.0-or-later                                 | © Free Software Foundation          |
| [GMP](https://gmplib.org), [MPFR](https://www.mpfr.org), [MPC](https://www.multiprecision.org/mpc/), in GCC | LGPL-3.0-or-later | © Free Software Foundation, INRIA |
| [AVR-LibC](https://github.com/avrdudes/avr-libc) 2.2.1                        | BSD-3-Clause                                     | © its authors                       |
| [Arduino AVR core](https://github.com/arduino/ArduinoCore-avr) 1.8.6 and its libraries | LGPL-2.1-or-later                       | © Arduino and contributors          |
| [Servo](https://github.com/arduino-libraries/Servo), [LiquidCrystal](https://github.com/arduino-libraries/LiquidCrystal), [Stepper](https://github.com/arduino-libraries/Stepper) | LGPL-2.1-or-later | © Arduino and contributors |

[Emscripten](https://emscripten.org) (MIT) made the JavaScript around them.

## Raspberry Pi Pico and Doom

The RP2040 emulator (`native/rp2040/`, built to `src/engine/sim/pico/rp2040.wasm`) and its block
compiler (`src/engine/sim/pico/jit.mjs`) are Bredbord's own code, written from the
[RP2040 datasheet](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf) and the ARMv6-M
Architecture Reference Manual. [rp2040js](https://github.com/wokwi/rp2040js) (MIT, © Uri Shaked) was
used only during development, as a reference to test the instruction set and interpolator against; none
of it is in the app.

The Doom firmware the Pico runs is not in this repository; `firmware/pico-doom/` has the patch and steps
to build it. It is made from:

| Work                                                                                    | License      | Copyright                                     |
| --------------------------------------------------------------------------------------- | ------------ | --------------------------------------------- |
| [rp2040-doom-LCD](https://github.com/rsheldiii/rp2040-doom-LCD), rsheldiii's port for SPI and I2C screens | GPL-2.0      | as below                                      |
| [RP2040 Doom](https://github.com/kilograham/rp2040-doom), Graham Sanderson's port       | GPL-2.0      | © Graham Sanderson                  |
| [Chocolate Doom](https://github.com/chocolate-doom/chocolate-doom), which it builds on  | GPL-2.0      | © id Software, Simon Howard and contributors |
| [Raspberry Pi Pico SDK](https://github.com/raspberrypi/pico-sdk) and pico-extras        | BSD-3-Clause | © Raspberry Pi (Trading) Ltd.            |

Its game data, `doom1.whx`, is the Doom shareware episode (`DOOM1.WAD`, © id Software) converted by
RP2040 Doom's tools. The shareware episode may be shared freely but is not open source; anywhere that
serves the built firmware and data must also offer the firmware's source (the links above and the patch
in `firmware/pico-doom/`), as the GPL requires.
