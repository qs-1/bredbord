# The Arduino compiler

Builds what compiles sketches in the browser: GCC's C++ compiler, the assembler and the linker as
WebAssembly, and the headers and libraries for an Arduino Nano (ATmega328P, 16 MHz).

- `sources.txt`: every source it's made from, with its SHA-256.
- `build.sh <stage> <folder>`: the stages are `fetch`, `native`, `wasm`, `pack`. It needs Linux, the usual
  build tools with bison and flex, Node 22 and Emscripten 4.0.10.
- `pack.mjs`: builds the libraries, checks the result, and packs it. The check compiles sketches with the
  browser's tools and an ordinary `avr-g++` of the same version; the programs must be the same, byte for byte.

`.github/workflows/avr-tools.yml` runs it on GitHub when something here changes. It takes about an hour, less
once its parts are cached. Then copy the result in and commit it:

    gh run download <run> -n avr -D <folder>

`<folder>/arduino` goes to `public/arduino`, `<folder>/kit` to `src/code/arduino/kit`.

To add a library, add its source to `sources.txt` and its folder to `pack.mjs`.
