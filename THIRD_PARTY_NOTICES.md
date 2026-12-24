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

## Microsoft BASIC

The 6502 computer runs [Microsoft BASIC for the 6502](https://github.com/microsoft/BASIC-M6502), version 1.1 (MIT,
© Microsoft Corporation). `firmware/basic/` has its source, its license and the steps that assemble it into
`src/engine/basic6502.ts`.

## Raspberry Pi Pico

The RP2040 emulator and its block compiler, the `rp2040-wasm` package (MIT), are Bredbord's own code,
written from the
[RP2040 datasheet](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf) and the ARMv6-M
Architecture Reference Manual. [rp2040js](https://github.com/wokwi/rp2040js) (MIT, © Uri Shaked) was
used only during development, as a reference to test against; none of it is in the app. What runs on it:

| Work                                                                                       | License      | Copyright                       |
| ------------------------------------------------------------------------------------------ | ------------ | ------------------------------- |
| [RP2040 boot ROM](https://github.com/raspberrypi/pico-bootrom-rp2040), the official build of tag b2, in the `rp2040-wasm` package as `dist/bootrom-b2.bin` | BSD-3-Clause; its floating-point library (`bootrom/mufplib.S`, `bootrom/mufplib-double.S`) under GPL-2.0, its source [at tag b2](https://github.com/raspberrypi/pico-bootrom-rp2040/tree/b2/bootrom) | © Raspberry Pi (Trading) Ltd.; the floating-point library © Mark Owen |
| [MicroPython](https://micropython.org/download/RPI_PICO/) v1.29.0 for the Pico, the official build, in `public/pico/micropython.uf2` | MIT, with the licenses of what it bundles ([list](https://github.com/micropython/micropython/blob/master/LICENSE)) | © Damien P. George and contributors |
| Doom, in `public/pico/doom.uf2`: see below                                                 | GPL-2.0      | as below                        |

### Doom

`public/pico/doom.uf2` is built from the works below with the patch in `firmware/pico-doom/`, whose
README has the exact commit and the steps; those, with the links here, are its source, as the GPL asks.

| Work                                                                                    | License      | Copyright                                    |
| --------------------------------------------------------------------------------------- | ------------ | -------------------------------------------- |
| [rp2040-doom-LCD](https://github.com/rsheldiii/rp2040-doom-LCD), rsheldiii's port for SPI and I2C screens | GPL-2.0      | as below                                     |
| [RP2040 Doom](https://github.com/kilograham/rp2040-doom), Graham Sanderson's port       | GPL-2.0      | © Graham Sanderson                           |
| [Chocolate Doom](https://github.com/chocolate-doom/chocolate-doom), which it builds on  | GPL-2.0      | © id Software, Simon Howard and contributors |
| [Raspberry Pi Pico SDK](https://github.com/raspberrypi/pico-sdk) 1.5.1 and pico-extras  | BSD-3-Clause | © Raspberry Pi (Trading) Ltd.                |
| [TinyUSB](https://github.com/hathach/tinyusb), as the Pico SDK has it                   | MIT          | © Ha Thach                                   |

Its game data, at 0x10040000 in the same file, is the Doom shareware episode (`DOOM1.WAD`, © id Software)
as converted by RP2040 Doom's tools (`doom1.whx`). The shareware episode may be shared freely but is not
open source.

## ESP32

What an ESP32 runs on is in `public/esp32/`, built by `native/esp32/`:

| Work | License | Copyright |
| ---- | ------- | --------- |
| [esp32sim](https://github.com/mikroverk/esp32sim) v0.5.0, the emulator, with the changes in `native/esp32/esp32sim.patch`, in `core.wasm.gzip` | MIT, its text [here](https://github.com/mikroverk/esp32sim/blob/458f461d3ac5a7b7b91a54ca6d6ca82326ffcbb7/LICENSE) | © 2026 Joakim Eriksson (@joakimeriksson), Alice (@aliceisjustplaying) and Mattia Fiumara (@mfiumara) |
| [ESP32 boot ROM](https://github.com/espressif/esp-rom-elfs), revision 3, in `rom.elf.gzip` | Apache-2.0 | © Espressif Systems |
| [MicroPython](https://micropython.org/download/ESP32_GENERIC/) v1.29.0 for the ESP32, the official build, in `micropython.bin.gzip` | MIT, with the licenses of what it bundles ([list](https://github.com/micropython/micropython/blob/master/LICENSE)), Espressif's ESP-IDF (Apache-2.0) among them | © Damien P. George and contributors; © Espressif Systems |
