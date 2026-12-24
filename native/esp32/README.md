# The ESP32

Builds what an ESP32 on the desk runs on, into `public/esp32/`: the chip itself as WebAssembly, its boot ROM, and
MicroPython.

- `src/`: the chip for a page to run in step with a circuit. Pins, analog inputs, buses handed over whole, the serial
  port, and a network with the page on the other end of it. It's called from `src/engine/sim/esp32/core.ts`.
- `esp32sim.patch`: what's changed in [esp32sim](https://github.com/mikroverk/esp32sim), the emulator it's made from:
  - I2C, SPI and serial ports 1 and 2 on the pins (`esp32/src/wires.rs`), for chips there to answer. A bus with nothing
    on it but parts that take whole bytes is handed over a byte at a time.
  - Its devices' time goes by in steps rather than an instruction at a time.
  - Pulls and open drains, and inputs that settle as a capacitor charges.
- `build.sh [work folder]`: fetches esp32sim at the commit it names, runs its tests, and builds. It needs Rust with the
  `wasm32-unknown-unknown` target (made with 1.100.1), Git and curl, and takes a few minutes. The phone app's desk asks
  the site for these files, so the core's functions can be added to, but one an app out there calls has to stay.

To change the patch: change the clone in the work folder, then in it
`git add -N . && git diff > <this folder>/esp32sim.patch`.
