# Doom firmware for the simulated Pico

The firmware is rsheldiii/rp2040-doom-LCD (Graham Sanderson's RP2040 Doom),
commit `14a2b48c07bb7e6fab57939909960e4dae965da0`, plus `bredbord.patch`:

- adds a `doom_tiny_bredbord` target: ST7735 160x128 (landscape) on spi0,
  DC=GP16, CS=GP17, SCK=GP18, MOSI=GP19, RST=GP20, WHX data at flash 0x10040000
- keyboard over UART0 (bytes 26, 0=down / 1=up, SDL scancode)
- sound over I2S: DIN=GP26, BCLK=GP27, LRC=GP28. Waits for the other core mix
  sound and then sleep in WFE instead of spinning, and a lock keeps both cores
  from mixing at once
- the picture fills all 128 rows (`SCREEN_FILL_HEIGHT`), averaged from 320x200
- it says what it is with the Pico SDK's binary info (what `picotool info`
  prints): its name, what each pin is for ("TFT SCL"), and a group called "Keys"
  with a line per key, `<KeyboardEvent.code>=<what it does>`. Bredbord reads
  these from any .uf2 (`src/engine/sim/pico/program.ts`) for the wiring, the list
  of keys and the phone's pad; only a program with a "Keys" group is sent keys
- the fork's USB screen targets are fenced off (`BREDBORD_OTHER_SCREENS`)

The UF2 and the WHX (`doom1.whx` ships with the fork) are build outputs and are
not committed.

## Build (Windows, everything on D:)

Toolchain used: xpack arm-none-eabi-gcc 9.2.1 (the fork recommends 9.2.1 for
code size), pico-sdk 1.5.1, pico-extras sdk-1.5.1, prebuilt pico-sdk-tools
1.5.1 (pioasm, elf2uf2), cmake and ninja from pip.

```sh
git clone https://github.com/rsheldiii/rp2040-doom-LCD doom
cd doom && git checkout 14a2b48c07bb7e6fab57939909960e4dae965da0
git apply ../path/to/bredbord.patch
cmake -S . -B ../build -G Ninja -DCMAKE_BUILD_TYPE=MinSizeRel -DPICO_BOARD=pico \
  -DPICO_SDK_PATH=<pico-sdk> -DPICO_EXTRAS_PATH=<pico-extras> \
  -Dpico-sdk-tools_DIR=<sdktools> -DCMAKE_PROJECT_INCLUDE=<sdktools>/pico-sdk-tools-config.cmake
cmake --build ../build --target doom_tiny_bredbord
```

## Run headless

```sh
node scripts/build-rp2040.mjs          # native/rp2040/rp2040.c -> src/engine/sim/pico/rp2040.wasm
node scripts/pico-headless.mjs --uf2 build/src/doom_tiny_bredbord.uf2 --whx doom/doom1.whx \
  --seconds 12 --keys "4500:enter,5500:enter,6500:enter,7500:enter" --png shot.png \
  --live --wav sound.wav            # keep up with the wall clock, as the app does; record the sound
node scripts/pico-jit-fuzz.mjs src/engine/sim/pico/rp2040.wasm src/engine/sim/pico/jit.mjs 3000
```

`--prof <ms> --dis <file.dis>` prints a per-function profile of both cores and the
speed from that point on; `--no-jit` runs the interpreter alone.
