# Doom for the simulated Pico

An ordinary RP2040 program: the simulator knows nothing about it beyond what any
.uf2 says about itself. It is rsheldiii/rp2040-doom-LCD (Graham Sanderson's
RP2040 Doom), commit `14a2b48c07bb7e6fab57939909960e4dae965da0`, plus
`bredbord.patch`:

- a `doom_tiny_bredbord` target: ST7735 160x128 (landscape) on spi0, DC=GP16,
  CS=GP17, SCK=GP18, MOSI=GP19, RST=GP20; the picture fills all 128 rows
  (`SCREEN_FILL_HEIGHT`), averaged from 320x200, in true colours
  (`MIPI_DISPLAY_INVERT=0`: the fork's display code inverts them otherwise)
- each row goes out by DMA while the next is made, and the window is set once a
  frame, so the core that draws doesn't wait for the bus
- keys over USB serial (the Pico SDK's `stdio_usb`), as bytes 26, 0=down /
  1=up, SDL scancode. The SDK's TinyUSB is used in device mode, and the default
  alarm pool it runs on is kept for this target
- sound over I2S: DIN=GP26, BCLK=GP27, LRC=GP28. Waits for the other core to mix
  sound and then sleeps in WFE instead of spinning, and a lock keeps both cores
  from mixing at once
- it says what it is with the Pico SDK's binary info (what `picotool info`
  prints): its name, what each pin is for ("TFT SCL"), and a group called "Keys"
  with a line per key, `<KeyboardEvent.code>=<what it does>`. Bredbord reads
  these from any .uf2 (`src/engine/sim/pico/program.ts`) for the wiring, the list
  of keys and the phone's pad; only a program with a "Keys" group is sent keys
- the fork's USB screen targets are fenced off (`BREDBORD_OTHER_SCREENS`)

`public/pico/doom.uf2` is the program with the shareware WHX (`doom1.whx`,
shipped with the fork) at flash 0x10040000, in one file, so it goes onto a Pico
in one drop like any other .uf2.

## Build (Windows, everything on D:)

Toolchain used: xpack arm-none-eabi-gcc 9.2.1 (the fork recommends 9.2.1 for
code size), pico-sdk 1.5.1 with its TinyUSB submodule, pico-extras sdk-1.5.1,
prebuilt pico-sdk-tools 1.5.1 (pioasm, elf2uf2), cmake and ninja from pip.

```sh
git clone https://github.com/rsheldiii/rp2040-doom-LCD doom
cd doom && git checkout 14a2b48c07bb7e6fab57939909960e4dae965da0
git apply ../path/to/bredbord.patch
cmake -S . -B ../build -G Ninja -DCMAKE_BUILD_TYPE=MinSizeRel -DPICO_BOARD=pico \
  -DPICO_SDK_PATH=<pico-sdk> -DPICO_EXTRAS_PATH=<pico-extras> \
  -DPICO_TINYUSB_PATH=<pico-sdk>/lib/tinyusb \
  -Dpico-sdk-tools_DIR=<sdktools> -DCMAKE_PROJECT_INCLUDE=<sdktools>/pico-sdk-tools-config.cmake
cmake --build ../build --target doom_tiny_bredbord
node uf2-add.mjs ../build/src/doom_tiny_bredbord.uf2 doom1.whx 0x10040000 <bredbord>/public/pico/doom.uf2
```

## Check it

`npx vitest run tests/pico.test.ts` runs it on the simulated Pico wired to a
screen and an amplifier, and checks it draws, plays and answers a key.
