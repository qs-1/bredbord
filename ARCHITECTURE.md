# How Bredbord works

Bredbord is a TypeScript app built with Vite, with Three.js for the 3D workbench. It uses no
framework. The simulator runs entirely in the browser; the only server is Supabase, which keeps
accounts and shared circuits (see "Accounts and sharing" below). It has four layers, and each one only
imports from the layers below it:

```
src/ui/      panels around the 3D view (DOM)
src/app/     the document store, the tools, the running simulation, keeping the scene in step
src/view/    Three.js: models, textures, wires, the renderer and camera
src/engine/  no graphics: boards, parts, the saved document, the netlist, the simulator
```

`src/engine/` imports nothing from the other three and nothing from Three.js, so the whole
simulator runs in Node. Most of the tests in `tests/` use it that way.

The landing page (`index.html`, `src/landing/`) is a separate entry with its own small Three.js
scene; the simulator itself is `app/index.html`, which `src/main.ts` boots. A third entry,
`embed/index.html` (`src/embed.ts`), is the desk alone, which the phone app shows. A circuit somebody
shared is played in `play/index.html` (`src/play/`), in a frame over its page (see Play below).

## The document

A circuit is one plain JSON object, `CircuitDoc` (`src/engine/circuit.ts`). It holds boards with
their desk positions, and parts whose pins are hole references (`{ board, hole: 'a10' }`). It also
holds wires (two hole references plus optional bends), probes, bench instruments, and any EEPROM or
firmware bytes. Nothing in the document is derived: which holes are joined, where the 3D models
sit, and what the simulator works out are all computed from it.

An Arduino Uno lies on the desk with wires in its sockets, and it's two things there: a board, whose holes are those
sockets, and a part, whose pins are all of them. So wires, leads and probes go to it as to any hole, and its card, its
program and the simulator have a part like any other. `desk-boards.ts` puts the two down together and finds one from the
other; whoever counts or numbers breadboards asks it for them (`breadboardsOf`). Two of its sockets can be one pin, as
SDA and A4 are (`isPinAgain` in `uno.ts`).

`Store` (`src/app/store.ts`) owns the document. Every change goes through
`store.update(doc => ...)`, which records an undo step (unless asked not to, as for a turned knob),
notifies subscribers and autosaves to `localStorage`. `readDoc` (`src/engine/document.ts`) loads
saved or opened files. It upgrades old versions and leaves out anything it can't make sense of,
with a note, rather than failing. It also says whether that was all of it (`whole`): a circuit with parts
this version doesn't know can be looked at and run, but is never saved over.

## Drawing the desk

- `Connectivity` (`src/engine/netlist.ts`) turns the boards' internal clips and the wires into
  nets, using union-find over holes.
- `SceneSync` (`src/app/scene-sync.ts`) keeps the 3D scene in step with the document. It also
  answers "what's under the cursor?" with a hole, a part, a wire, or an instrument's knob.
- Part models (`src/view/components.ts`) are described as pieces: shared geometry, a material
  and a matrix. `batcher.ts` draws every copy of the same piece in one instanced draw call, so a
  desk the size of Ben Eater's computer (50 chips, 500 wires) takes a handful of draw calls.
  Textures (board print, chip markings, resistor bands) are painted on canvases at startup.
- Wires (`src/view/wires.ts`, `routing.ts`) are laid in straight lanes, side by side in bundles
  (`harness.ts`, with `separate.ts` to space them), and hop over whatever they cross, or go under what stands
  high enough. Leads to the bench instruments are loose, and have their own way of lying (`leads.ts`).
  Where there are many, an edit doesn't wait for that: they keep the lanes they have, with a new one laid on top, till a
  thread has worked out how they all lie (`dress-thread.ts`). It comes to the same as working it out at once.
- Sensors, screens, motors and the like are _modules_ (`src/view/modules/`): each a file with its shapes, the room it
  takes, what moves or lights up on it, and what can be pressed. One that lies on the desk beside the board has a lead,
  and a version of itself for behind the board.
- The renderer (`src/view/view.ts`) only draws when something has changed, so an idle workbench
  uses no GPU time. Low graphics (a setting) draws one pixel per screen pixel with simpler wires,
  coarser shadows and flat holes; pictures of a circuit are still taken at full detail. On a computer
  that can't keep up, the desk moves itself to Low once, unless someone has picked High (`onSlow`).
- **2D and 3D are one desk**, seen two ways: `View.set2D`. In 2D the camera is held straight above with no perspective,
  nothing tilts or turns it, and what's on the desk can't be pushed off the side. The scope, the bench supply and the
  signal generator lie on their backs there, faces up (`pose.ts`), inside the room they take standing, so a circuit
  needs no second layout and nothing in it changes. Whoever draws, picks or wires to an instrument asks its layer where
  it is (`post`, `pick`, `expand`) rather than working it out from the document.
- **The switch between them** lays everything out as it will be first, then moves it there: `View.turnTo` goes from 0
  (3D) to 1 (2D) and the camera, the perspective and the instruments all follow that one number, so they can't come
  apart. Pressed again halfway it carries on from where it is at the speed it had (`glide.ts`). Leads bend from the way
  they ran to the way they will (`swing.ts`); the wires on the boards are laid out the same in both, for instruments
  that stand, and aren't touched. `grounding.ts` keeps the soft shadows of both and fades from one to the other, so only
  the first switch after an edit has any to paint.
- **Shade and light** (`src/view/grounding.ts`). The soft shadow under and between things is painted
  into one picture seen from above: how much of the sky each spot sees, and how much of the lamp. It
  adds up a shadow map drawn from many directions, a few each frame at the pace the graphics card
  keeps, and only when something has moved. A second small picture holds the coloured light thrown by
  LEDs and screens. Every material on the desk reads both (`grounded`), so a frame costs the same
  however much is lit. The desk past what's on it is drawn smaller the further out it is, so a scope's
  long shadow fits and the ones on the boards stay sharp.
- What metal and plastic reflect is a small painted room (`studio.ts`). The board's holes are flat,
  with their depth worked out per pixel (`holes.ts`).
- An LED's light is another small picture (`paintSpill` in `grounding.ts`), painted when what's lit
  changes: how much of it reaches the boards, the tops of things and the desk. It's stopped by what
  stands in its way, found from a map of how high everything is. Wires, bare legs and clear plastic
  don't stop it.
- The scope and the bench supply (`scope.ts`, `supply.ts`) are built from the same pieces
  (`instrument.ts`) and follow real ones. A control on their front panels has to do something.
- The scope comes with two or four channels: the same instrument with another front. What its channels are set to is
  only read and changed through `channelOf` and `channelChange` (`src/engine/scope.ts`). Its frequencies are worked out
  in `src/engine/spectrum.ts` from the same recording its waves are drawn from.
- What's in the way of the hole you're aiming at fades round the pointer (`lens.ts`): the boards alone are drawn again
  round that spot and laid over what's nearer. The little model of the desk in the corner (`src/ui/gizmo.ts`) turns
  with the view and turns it.
- The desk lamp (`src/ui/switches.ts`, the O key) turns everything down but what glows. It's kept in the
  browser, not in the circuit.
- Shaders for things that aren't on the desk yet are compiled from a sample of everything
  (`sample.ts`) while the page is idle. A new kind of material should be in it.
- Every shader is asked for before the first picture (`View.warmUp`, `warm.ts`), those the shadows are painted with too:
  one that isn't ready holds the page up as it's first used. `renderer.info.programs` lists them, for checking that
  nothing drawn in a new way has been missed.
- The soft shadows take dozens of passes, so they're painted again only for what moves: `SceneSync.sync` asks when a
  board, part, instrument or wire has, and a module's `update` says `'moved'` for what's moved by hand. A name, a value
  or a servo turning paints none.

## Tools

`src/app/tools/` turns the mouse, keyboard and fingers into edits. `Tools` (`tools.ts`) holds the current
mode (select, wire, probe, place), the selection, and one `gesture`: what the current mouse press
has turned into, such as a drag, a pan, a box select or a knob being turned. The gesture is a
tagged union, so only one can be under way at a time. The code behind each tool is in plain
functions beside it, most of them testable without a browser:

| File            | What it decides                                                                          |
| --------------- | ---------------------------------------------------------------------------------------- |
| `placement.ts`  | where a part's legs go with the pointer over a hole, and whether it fits                 |
| `fit.ts`        | free holes, room for a part's body, where pins land when shifted                         |
| `group.ts`      | moving several parts and wires by whole holes; copy and paste                            |
| `desk.ts`       | where a board or instrument lands on the desk: snapped into line, pushed clear of others |
| `edits.ts`      | the document changes themselves: add, move, delete, resize rails, instrument settings    |
| `describe.ts`   | the status bar's words and the labels drawn over the view                                |
| `highlights.ts` | the selection boxes, handles and ghost previews drawn over the scene                     |
| `wheel.ts`      | whether a wheel event is a mouse's wheel or fingers on a trackpad, and what it does in 2D |

On a touch screen one finger works like the mouse button. Two fingers move the view instead:
`View.touchMove` pans, zooms and turns it. While a finger aims at a hole, `View.setLoupe` shows a
magnified circle of the spot, which the finger itself hides. On phones (`.phone` on `<html>`, set
before the first paint) the CSS moves the tools to a bottom bar of equal tiles and the parts list
and card into sheets from the bottom, as the phone app has them; `src/ui/selection-bar.ts` puts
Rotate, Duplicate, Cut and Delete in a column at the right edge after a touch. Placing a part, a finger
that lands off the holes moves the view. On Android, the first visit offers the app (`src/main.ts`).

What's copied (`src/app/copied.ts`) is kept in the browser as a small circuit of its own and read back
through `readDoc`, so it's there after a reload, on another circuit and in another tab. It makes way
when the browser has no room for a circuit, and leaves a short mark, so another tab doesn't paste what it
had from before. In the phone app a circuit's page has no storage, so the app keeps it and hands it to the
next one (`mobile/src/copied.ts`).

The parts panel can also list what's on the desk (`src/ui/desk-list.ts`). What's in the list and how
it's searched is in `src/shared/on-desk.ts`, which the app's list is made from too.

`Tools.playOnly` makes the desk run only: power, buttons, switches, knobs and the view work, and
nothing can be picked, moved, wired or deleted. The phone's Look uses it, and so does the schematic. A
circuit that's played uses `Tools.visit`: the same, but a click picks a thing for its card.

## The simulator

`src/engine/sim/` is event driven: nothing is stepped at a fixed rate.

**The analog side** (`electrical.ts`). Each net gets a voltage. Nets joined through resistors,
switches, diodes and capacitors form _clusters_. Supply rails have a fixed voltage, so they split
clusters apart instead of joining them. A bench supply's voltage moves only when it reaches its current
limit: it then runs in constant current, and `regulate()` in `simulator.ts` finds the voltage at
which the circuit draws exactly the limit. A coil's current can't be told that way, as it's the same at any
voltage for the moment. So a supply with a coil on it isn't a rail: it's an amplifier in the coil's cluster that
gives its voltage and no more than its limit (`giveFreely()`). Chip outputs and TTL inputs feed into a cluster as Thevenin
sources (a voltage behind a resistance). A cluster is solved again by nodal analysis only when
something feeding it changes.

- _Diodes and LEDs_ are a forward voltage plus a small series resistance, either on or off. The
  solver flips them until the result is consistent. When flipping one at a time can't settle, it
  tries combinations, up to a limit.
- _Transistors_ (Ebers–Moll, simplified) are two junction diodes plus a collector current of
  βF × the base–emitter diode's current minus βR × the base–collector diode's. Cut-off, active and
  saturated are then just those diodes turning on and off. A circuit that settles somewhere unstable
  (the two half-on transistors of a multivibrator at power-up) is nudged to one side.
- _Capacitors_ make a cluster run in time. Between events everything in it is linear, so its node
  voltages follow `x(t) = x0 − G·(h ∘ e^(−λ(t − t0)))`. When the cluster changes, the time constants
  are found once, from an eigen-decomposition the size of its capacitor count. The next moment a
  watched voltage is crossed (a chip input's threshold, a diode's knee) is then predicted directly.
  A 555 running at a few hundred hertz costs a few hundred small solves a second. The curve is
  exact for one capacitor. For several capacitors around a transistor held half on, the time
  constants come from the symmetric part of the matrix and are approximate.

- _Op-amps and comparators_ (`opamps.ts`) are worked out with the parts round them, as each output hangs on its
  inputs and the other way round, within what their datasheets say of their swing, speed and current. An LM386 (`lm386.ts`)
  is one with the resistors that are inside it, and so is a module with a comparator on its board.

**Signals** (`stepped/`). A diode that's on or off, and a transistor made of two of them, are right for anything that
switches and wrong for anything that amplifies. So a cluster is gone through in small steps instead, with the real
curves, where those show: with a transistor in it, a diode that isn't an LED, or an LED or op-amp beside a capacitor or
the signal generator (`bends` in `makeCluster`). The curves are Shockley's for a junction and Ebers and Moll's for a
transistor, and an op-amp has a bandwidth and a slew rate. A chip's output that only gives or only takes (`oneWay` in
its model: a regulator, a motor driver, a TMP36) is a valve in both: nothing one way, and the other way a resistance
past a voltage, which the chip changes as it goes. It's no reason by itself to go through a cluster in steps.

- Once nothing in it moves it rests, and costs nothing till something disturbs it. An oscillator stands still too,
  balanced on a point, so `modes.ts` first asks whether any way it could move would grow; if one would, it's started.
  Where nothing takes any time (no capacitor, no generator) it goes straight to where it ends up.
- One that chips switch faster than there's time to follow (`leaveAside`) goes back to being on or off, and comes back
  once it's switched less. One that the generator drives never does: that would sooner be slow than wrong. Above
  about 20 kHz it is slow.

- `stepped.ts` is the solver. Its steps are TR-BDF2, as long as the last one's error allows, 48 at least to a turn of
  what drives it. It works a short stretch ahead and is read from that, so to `electrical.ts` it's like any other
  cluster: a curve till something disturbs it. A step is made to end where a watched voltage is passed.
- `elimination.ts` works out, once for a circuit, what has to be done to solve its equations. What only resistors and
  capacitors touch is done once for a length of step, and only the rest at every look at the junctions.
- `kernel.ts` writes all of a solve as WebAssembly for that one circuit (`wasm.ts` is the assembler), once there's been
  enough to solve for that to pay. The same thing in plain TypeScript, in `stepped.ts`, does it till then, and where a
  browser won't make code, and the tests hold one to the other.
- A cluster with a coil in it is always gone through this way. There are transformers in it too, which no part uses yet.
- What a battery gives is added up over the steps (`tally` in `electrical.ts`), and exactly in clusters that aren't
  stepped. Its card goes by the average of the last second while that goes up and down (`modules/battery.ts`).

**Sound.** The speaker, and a probe with headphones on (the button on its lane), each have an `Ear` (`ear.ts`). As the
simulator goes from one event to the next, `Network.sum` gives it the area under a net's voltage for every 192,000th
of a second, worked out from the curve the net is on rather than from readings of it: a square wave comes out clean,
and what's too quick to hear comes out as nothing instead of as some other tone. The buzzers and the I2S amplifier make
their own samples (`Voice`). All of it goes to the computer's speakers through `AmpSound` in `src/app/pico/host.ts`,
as fast as the circuit runs, and not at all when it runs too slowly to be more than a stutter. Muted (the M key), the
app doesn't ask for the speakers in the first place.

The signal generator can play a sound into a circuit instead of a wave (`src/engine/sounds.ts`): a guitar and a drum
kit, worked out there, or the first 8 seconds of a file (`src/app/sound-file.ts`), which are kept in the circuit, a
byte a sample. To a cluster that's a `Wave` with a `play`, so it's always gone through in steps.

**Live sound.** A generator can also play what comes in from a microphone or a guitar's lead (`src/app/live/`). It's
opened only from the generator's card, never by a circuit, and what comes in isn't kept. The desk waits for the screen,
which is over 100 ms too late to play an instrument to, so what's heard is worked out by itself:

- `worklet.ts`, on the computer's audio thread, hands over what came in and plays what comes back, 128 samples at a
  time. `line.ts` is its queue. As many samples go out as come in, so its length is the delay: more after a gap, and
  given back when it's never needed. About 8 ms does for the fuzz pedal; the computer's own input and output add theirs.
- `src/engine/sim/live/` is a second `Simulator` on a thread of its own, with the same circuit, buttons and knobs.
  `LiveIn` (`src/engine/live-in.ts`) says how far the sound is known, and the stepped solver doesn't look past that.
- The desk's own simulator gets the same sound 60 ms late, for the scope and the probes, and plays nothing meanwhile.

With a Nano or a Pico on the desk there's no second circuit, as its program and serial line are only there once: it's
played from the desk, late.

**The digital side** (`chips.ts`, `simulator.ts`). Each chip model works pin by pin, with
electrical traits per logic family: 74LS outputs high at about 3.4 V with inputs floating at about
1.6 V; 74HC rail to rail with high-impedance inputs. At each predicted moment, chips whose inputs
changed react in passes, one gate delay each, until nothing changes. That way flip-flops see clean
edges, and logic that never settles is reported. Chip state and capacitor charge are kept across
edits while the power stays on, as on a real breadboard.

**The 6502** (`cpu65.ts`) is a generator. Every `yield` is one bus cycle (address, read or write,
data), so dummy reads, stack traffic and page-crossing penalties appear on the pins clock by clock,
the same as on a real W65C02S. It passes Klaus Dormann's 6502 functional test and 65C02 extended
opcode test (`tests/dormann.test.ts`, run in CI).

**A 6502 computer** (`machine.ts`): a million clocks a second is too many to put on the wires one by one. So where a
6502 has only memories, a W65C22, a W65C51 and gates round it, `Computer` works out from the wiring which addresses each
one answers to, and runs them together ahead of the circuit with a second core (`fast65.ts`) that keeps count of clocks.
It stops at whatever the rest can see: a port that changes, an interrupt, a byte on the serial line, a button. With a
probe on its bus, or anything there it doesn't know, it's back to clock by clock. Both ways have to come to the same,
and `tests/machine.test.ts` runs programs both ways to see that they do.

`w65c22.ts` and `w65c51.ts` are the two chips, `serial.ts` the bits of a serial line, and `terminal.ts` (`src/engine/`)
what the USB adapter's terminal shows. Microsoft BASIC is assembled from their source by `firmware/basic/build.mjs` into
`basic6502.ts`, which a program takes in with `.include "basic"`.

**Modules** (`src/engine/sim/modules/`) are the same kind of model, one file each, written from the datasheet: a sensor
answers on its wire with the real timing, at whatever temperature or distance its card is set to (`around.ts`). Parts
on I2C are written once as a device (`i2c.ts`), whether their bytes come edge by edge or whole.

**The Arduino Nano and Uno** (`nano.ts`, `avr.ts`) have one chip and one model of it, which goes by the names of their
pins; what's different about a board is in `boards.ts` and `board-power.ts`. An Uno with enough on VIN lets go of its USB's
5 V, as the real one does (`offUsb` in `sources.ts`), and from there on is one with its USB out. It runs either a built-in sketch, written as
a generator that yields how long until its next step, or ATmega328P Intel HEX firmware through
[avr8js](https://github.com/wokwi/avr8js)'s peripherals, with its GPIO wired to the simulated board. The program itself
is compiled to JavaScript a block at a time (`avr-jit.ts`). It runs up to a millisecond ahead of the circuit, and stops
where it looks at a pin or changes one that matters.

**The Raspberry Pi Pico** (`src/engine/sim/pico/chip.ts`) is a whole RP2040, emulated in C and built to
WebAssembly in its own package, `rp2040-wasm`, with its build, tests
and JIT fuzz: both Cortex-M0+ cores, flash, and the peripherals, each kept to the time on one scheduler:
GPIO, PIO, DMA, UART, SPI, I2C, PWM, ADC, timers, RTC, the cores' FIFOs and spinlocks, and USB as a
device. Raspberry Pi's boot ROM, which comes with the package, is copied into it at start-up. Hot code is
compiled to WebAssembly a block at a time (`rp2040-wasm/jit`). A core waiting in a loop for something to change
(a timer, a status bit) skips the times round that would come out the same, which is most of what a
program does while it waits.

The chip runs a little ahead of the circuit and every change on a wired pin lands at its own moment, one
at a time. Where something wired to a pin could answer (another chip that drives a pin, or another pin of
its own), it stops at the change until the circuit has answered, so what it reads back is what the circuit
did. A bus to a part that reads it whole, a TFT (`src/engine/sim/tft.ts`) or an I2S amplifier
(`src/engine/sim/amp.ts`), is handed over a word at a time when nothing else is on those wires, and
followed edge by edge when something is. `src/app/pico/host.ts` fetches the core and firmware and plays
what the amplifiers are handed. The Nano's screens and LED strips are handed over the same way, and so is a wire read by
the length of its pulses, on either board: `BusLink` in `chips.ts`. A part on the Nano's SPI can answer that way too, a
byte for each byte. A probe or a scope on such a wire puts every edge
back on the circuit, and both ways have to come to the same.

Two chips that run ahead and are wired together have to wait for each other. Neither can know what the other will do
next, so the one that last broke a silence goes a little ahead (`slack` in `chips.ts`), a small part of the time between
two changes on the wires they share.

It's powered over USB from a computer, the Code panel, whose serial monitor is its USB serial port. It runs
MicroPython (`public/pico/micropython.uf2`, the official build): saving the editor's code writes main.py
over the raw REPL as an editor on a computer does, and a traceback shows on its line. While typing, the
code is compiled by MicroPython itself on a second Pico with nothing wired to it
(`src/engine/sim/pico/check.ts`). It can run another .uf2 instead: Doom (`public/pico/doom.uf2`, built by
`firmware/pico-doom/`), or a person's own file. Nothing in the app is about Doom: a program says its name,
pins and keys in its binary info, read from the .uf2 (`src/engine/sim/pico/program.ts`) for the wiring
(`src/engine/sim/pico/wiring.ts`) and the keys, which reach it over USB serial while the Pico or its
screen is selected or the screen is shown big (`src/ui/pico-screen.ts`).

**The ESP32** (`src/engine/sim/esp32/`) is a NodeMCU-32S: [esp32sim](https://github.com/mikroverk/esp32sim), built to
WebAssembly with a layer of our own (`native/esp32/`), running Espressif's boot ROM and the official MicroPython. What
it shares with the Pico is in `src/engine/sim/board/`: `BoardRun` runs a chip ahead of the circuit, lands its changes at
their moments and hands whole buses over, `core.ts` is what a chip has to offer for that, and the Code panel's side of
MicroPython is the same for both. An I2C bus with only parts that take whole bytes goes a byte at a time, each part
still seeing every bit (`BoardRun.wholeStep`).

Its WiFi has one access point, "Bredbord", and nobody on it but the board and us. `BoardWeb` (`esp32/web.ts`) makes a
TCP connection to the board and asks for a page as a browser would, in circuit time. `src/ui/page-window.ts` shows it: a
sandboxed frame made from the answer (`board-page.ts`), its scripts, styles and pictures fetched from the board first,
and its links, forms and `fetch` calls sent back out to be asked of the board. The frame has no origin and a policy
that lets it fetch nothing, so a page can reach the board and nothing else. The app shows the same window over its desk
(message `page`).
In somebody else's circuit, or a remix, the frame gets nothing from the web until the visitor allows it (`policyFor`), and
`frame-src` on the desk's own pages keeps it from going to another site.

**Problems.** The simulator also reports: a chip with no power, outputs fighting, too much current
through an LED, a transistor or a chip's output pin, a chip's supply above its absolute maximum, an
electrolytic capacitor in backwards, a short across the supply, a bench supply at its current limit,
logic that never settles. Ones that would harm a part stay listed at their worst once seen, until the
circuit changes or the power goes off, so a problem that only happens while a blinking output is high
doesn't flicker. Output and supply currents are judged once capacitors have charged, so the moment
one charges doesn't count.

**Hints** (`src/engine/check.ts`) are for a circuit that does nothing with nothing wrong in any part: an
LED in backwards, a wire one hole off, a rail that isn't connected, an input nothing holds high or low. They're
listed after the problems once they've held for 2 seconds with the power on, and not while a part or
a wire is being moved. A hint has to be right to be worth showing, so when in doubt it says nothing.

`Simulation` (`src/app/simulation.ts`) drives all of this in real time. It rebuilds the circuit
when something the simulator reads changes (`electricalKey`), so a new name or a bent wire is nothing
to a running program, and a rebuilt circuit carries on from where it was. It advances circuit time each
frame (or slower, at a chosen speed), and averages LED brightness over each frame. Fast blinking
therefore looks dimmer, and multiplexed displays look steady. A circuit that can't keep up gets more of each second and
the drawing less, easing in and out (`pace.ts`).

**Seeing the electricity** (`src/app/seeing.ts`, the E key) draws every wire in the colour of its voltage, with marks that
go along it as the current does, and lights each logic pin of a chip. It's kept in the browser, not in the circuit, and
off, nothing of it is worked out or drawn.

- The simulator knows a net's voltage but not which of its wires carries what. `Simulator.legs` says what every leg
  gives and draws. `WireFlow` (`src/engine/flow.ts`) has that find its way through the strips and wires, and where wires
  make a ring, shares it as if each had the same resistance. A new kind of part has to be in `legs`; every example is
  tested for all its current coming back to where it came from.
- What a source gives isn't known by itself: its pins at one voltage are a hub, whose current is what's left over once
  the rest of the net is counted. Where two sources feed a net side by side nobody can say which gives how much, so
  those wires show no current, and neither do any whose legs don't add up.
- `Currents` (`src/engine/sim/currents.ts`) looks at the legs at some 50 moments picked at random between one reading and
  the next, so what switches fast shows as its average, smoothed from reading to reading. A wire whose current has
  come out the same three times running isn't smoothed: a light that has gone out has no current.
- A bus that's handed over whole, or a 6502's, stands still in the circuit while its edges are only counted. Its wires
  are coloured by how much of the time they're high, and show no current (`InWires.unseen`).
- `WireLook` (`src/view/wire-look.ts`) draws all the wires as one mesh. A small picture has a dot for each wire, its
  colour and how far its marks have gone, which the shader reads: only that is sent again as they change.

**Reading wires.** `src/engine/decode.ts` reads I2C, SPI, serial and LED colours off probed wires, the way a logic
analyser does, and the panel under the desk (`src/ui/dock.ts`) puts them in words under the traces.

**The schematic** (`src/engine/schematic/`, `src/ui/schematic-view.ts`) is laid out from the circuit alone, sheet by
sheet, as SVG on the page and as PDF to keep.

## Lessons

A lesson (`src/lessons/all/`, one file each, fetched when it's opened) is data: a circuit to start from, the
parts panel's tiles it needs, and steps. `lesson.ts` is the format, and `list.ts` has what the list of them says.
Each step has a title, what to do, what the hint lights up, and what has to be true to go on. Its picture is the
board with the step done, `public/lesson-pictures/<lesson>-<step>.jpg`.

What's true is never a comparison with a right answer. `check.ts` works out what it can from the wiring when the
circuit changes ("an LED the right way round with 220 Ω to 1 kΩ in line, from + to −"), and watches the rest as it
runs ("lit only while the button's down"), so any way of building it that works will do. When something is nearly
right it says what's wrong, and the simulator's own problems come before anything a step asks for. `facts.ts` turns
the lessons' names for places ('+', 'NE555.OUT', 'led.-') into nets, and `spots.ts` into free holes to light up:
'led.+|c20' is that leg wherever the LED was put, and the hole till there is one.
`tests/lessons.test.ts` builds each lesson step by step, and wrong ones that mustn't pass.

`src/ui/lesson-panel.ts` is the panel, and `src/ui/lessons.ts` decides which is up. A lesson goes on the desk as an
example does: it joins My circuits on the first change, and the circuit that was there stays as it was. How far each
one is, and which circuit it's in, is kept in this browser (`progress.ts`). `/app/?lesson=light` opens one.

To add one: a file in `all/`, its pictures, a line in `load.ts`, `list.ts` and `public/sitemap.xml`, and in the tests a circuit
that's right and a few that are wrong.

## The Code panel

`src/code/` is the editor, the same one on the desktop and the phone. What a part runs is said once, in
`programs.ts`: its language or its programs to choose from, the file it loads, what to show about it.
The cards' Code button, the panel and the phone all ask `programmable(part)`; nothing else names a part.
A language (`language.ts`; 6502 assembly is `asm6502.ts`) brings its colours, suggestions, Format and
the symbols for the bar over a phone's keyboard. To make a part programmable, add it to `programs.ts`.

Two halves talk in plain messages (`protocol.ts`), so they can be in one page or two:

- `CodeSession` sits beside the circuit. It checks what's typed, keeps it in the part's `source` (half a
  second after the typing stops, and at once on closing, writing or leaving the page), and writes the
  chip. Code is kept broken or not; only Write changes the chip.
- `CodeView` is what's seen: CodeMirror (`editor.ts`), find and replace, the themes (`themes.ts`).

Each message names the circuit it was typed in (`Store.opened`), so late typing can't land in the next
one. The editor has its own undo; undoing a change to the circuit leaves code alone. Code longer than
`SOURCE_MAX` is cut on opening, with a note saying so.

Building can take a while (`build` in `programs.ts` may return a promise). The session then says how it's
going, and writes the chip when it's done if Write was pressed meanwhile.

Arduino C++ (`src/code/arduino/`) is compiled in the browser by the real GCC, so nothing is sent anywhere.
`sketch.ts` makes the sketch a C++ file as the Arduino IDE does, `worker.ts` gets the compiler (about 5 MB,
once, from `public/arduino/`) and `toolchain.ts` runs its three programs, told which board it's for (`forBoard`).
`native/avr/` builds it all.
The libraries sketches include for the parts here are in `libraries/`, written for Bredbord with the names and
functions of the well-known ones; a new header there is found by itself. The Pico's drivers are in `src/code/pico/`,
and are saved on it when a program imports them.

On the desktop `src/ui/codepanel.ts` joins the two, fetching the view in a quiet moment or when it's opened. On the
phone the session is in the desk's page and the view is a page of its own, `embed/code.html`, which
`mobile/src/CodeScreen.tsx` shows and keeps clear of the keyboard.

## Accuracy

Spot checks against ngspice put a 555's period within 2 %. A red LED with 220 Ω is fitted to
ngspice's generic red LED model. In a 2N3904 switch the base current comes out within 2 % and the
collector current within 6 %. A transistor switched too fast to be gone through in steps has a fixed junction drop for
its Vbe rather than the exponential curve.

Signals are checked against a second solver that shares nothing with the first (`tests/helpers/reference.ts`): an
amplifier's gain comes out within 0.3 %, a fuzz face driven far into clipping within 2 %, and a phase-shift oscillator's
period within 0.3 %. A two-transistor flip-flop's is within 0.1 % of its equations gone through on their own. Left out
are the Early effect, temperature and how gain falls off at high currents.

## The phone app

The Android app (React Native with Expo) is its own repository ([qs-1/bredbord-app](https://github.com/qs-1/bredbord-app)), checked out as `mobile/` here. It draws every
screen, bar and sheet natively, and shows the desk in a WebView: `npm run build:desk` builds
`embed/index.html` into one self-contained file, `mobile/assets/desk.html`, with its script, styles
and fonts inside it. The app and the desk talk in messages, typed in `src/embed.ts`: the app sends
`ToDesk` (load a document, pick a tool, a wire colour, power on), the desk sends `FromDesk` (its state
for the bars, the selected part's settings and pins, the document after each change, notes and
problems). So the simulator, the tools and the 3D view are the same code on the site and on the
phone.

The parts list is shared too: `src/ui/catalogue.ts` is the one list of parts and their sections. The
site's Library builds from it, and `build:desk` writes it into the app as
`mobile/src/generated/catalogue.ts`. It also draws every part picture to a PNG in
`mobile/assets/parts/` (listed in `mobile/src/generated/images.ts`), so the phone shows images rather
than building SVGs, and copies the examples' pictures (`public/examples/`) into `mobile/assets/examples/`.

### The phone site

On a phone, the site's pages are the app itself, built for the browser with react-native-web.
`npm run build:phone` exports `mobile/` into `public/m/` (committed, since Vercel only sees this
repo), and `middleware.ts` serves `public/m/index.html` to phones at `/community`, `/mine`, `/c/…`,
`/u/…`, `/account` and `/app`. The dev server does the same in `vite.config.ts`. The landing page,
`/privacy` and the embeds stay the site's own. Tablets, crawlers and link previews get the site.

In the browser the app's `.web.ts` files stand in for what only Android has. Circuits are kept in
IndexedDB (`storage.web.ts`). The desk is a frame of the site's `/embed/` (`DeskPage.web.tsx`), not
a copy of it. Each screen has an address (`links.ts`), and the browser's Back closes what's open
before the screen, as Android's does (`back.web.ts`). Circuits the site saved in the same browser
show up in My circuits (`siteImport.web.ts`). After changing the app's screens, rebuild and commit
`public/m/`.

## Accounts and sharing

[Supabase](https://supabase.com) keeps accounts, people's names and pictures, and circuits. Its setup
and its rules are in `supabase/` (`supabase/README.md` has the steps and a table of who may do
what). The security is in the database: row-level rules in `supabase/migrations/` decide who reads
and writes each row, and limits (circuits a day, size) are enforced there, not in the clients. The
app and the site hold only the publishable key. The one function that needs the secret key,
`delete-account`, runs inside Supabase. `node scripts/check-supabase.mjs` checks the rules from
outside with the publishable key, and `tests/database-rules.test.ts` runs the migrations in a Postgres of its own and
tries to get round them.

Before a circuit is shared, its programs are looked through for passwords and keys (`src/app/secrets.ts`, which
`build:desk` copies into the app).

A circuit row has a visibility: `private` (only its owner can read it), `link` (anyone with its
link code, through `circuit_by_link`) or `public` (in Community). The phone keeps every circuit of
a signed-in account in that account, private ones too, so signing in elsewhere brings them back:
changes go up a few seconds after they're made, and the account's copies come down on sign-in and
when the app returns to the front. Pictures are 1200 by 900 (`src/view/picture.ts`), WebP or, from Safari, which can't
make that, JPEG. They're in a public storage bucket, each person writing only their own folder, and each circuit's has
one name, which ends in .jpg for both kinds: its content type says which it is. On the website, a shared circuit open on the desk
gets a picture in 2D, with everything on it framed and the bench tools face up, each time a change of it is
saved (`View.pictureAbove`). A picture framed by hand in the app (`picture_custom`) is never replaced; a
shared circuit not opened on the desk since keeps whatever picture it had (or the drawing of its
biggest part). One from when pictures were 480 by 360 is taken again the next time its owner has the circuit on the desk.

### On the website

The website has what the phone has: accounts, My circuits kept in the account, sharing and
Community. Pages, each its own Vite page so none of them loads the simulator (only `/app/` does):

| Address      | Files                                                | What            |
| ------------ | ---------------------------------------------------- | --------------- |
| `/community` | `community/index.html`, `src/site/community-page.ts` | public circuits |
| `/lessons` | `lessons/index.html`, `src/site/lessons-page.ts` | the lessons |
| `/lessons/<name>` | made from `/lessons` by `vite.config.ts` | one lesson |
| `/c/<code>`  | `c/index.html`, `src/shared/shared.ts`               | one circuit     |
| `/mine`      | `mine/index.html`, `src/site/mine-page.ts`           | your circuits   |
| `/u/<name>`  | `u/index.html`, `src/site/profile-page.ts`           | a person's page |
| `/account`   | `account/index.html`, `src/site/account-page.ts`     | moderation      |
| `/privacy`   | `privacy/index.html`, `src/privacy/privacy.ts`       | what's kept     |

Vercel serves them by rewrites in `vercel.json`; the dev server does the same in `vite.config.ts`.
`src/site/site.ts` is what they share: the top bar (logo; Community and My circuits as plain links,
the page you're on underlined; search, an icon that grows into a field over the links, ✕ in its place, and searches
Community, also on /; + New with New circuit, Open simulator and the examples; your picture, or Sign
in when signed out; on a phone the links go under ☰ and + New is just the plus),
the desk's menus, dropdowns and tooltips (`menus.ts`), short messages, circuit cards, and a small
dialog. `src/site/site.css` uses the desk's `styles.css` for those controls and `shared.css` for the
page's type, and makes the page scroll. Going between pages is a quick cross-fade with the bar held still (view transitions), and a link is
fetched ahead when it's hovered (speculation rules). The first page of each feed fetched (Community's
choices, a person's circuits) and the people looked up are kept in this browser
(`src/community/feed-cache.ts`), so the next visit draws them at once and swaps in the fresh list only
if it differs; pictures the browser already has show without fading in again. Small motions are in `src/ui/motion.ts`
(the heart's pop and the count's roll, a copy button's tick, and cards moving to their places when a
filter changes a grid), and the current page's underline slides between pages; buttons give a little
when pressed. None of it runs for people who've asked for less motion. The queries are in
`src/community/community.ts`, the same as
the phone's `mobile/src/community.ts`.

- **Community**: its name in the logo's pixel capitals (`src/ui/pixel-text.ts`), search by title,
  Popular (most liked), New or Most remixed, filter by tags, 24 at a time with Show more. What's
  picked is kept in the address. Changing a filter dims the cards until the new ones arrive.
- **The landing page** has the 8 most liked circuits below the board, and a link to Community
  (`src/landing/community-strip.ts`). They're fetched only when nearly scrolled to; with nothing
  shared, or no Supabase, the section isn't there. Cards are `src/site/cards.ts`, which doesn't bring
  the desk's styles, so the landing page can use it.
- **A circuit's page**, `/c/<link code>` (the address the app hands out): picture (or a drawing of
  its biggest part), title, maker (linking to their page), description and parts (pictures and names
  from `src/ui/part-picture.ts`, which `build:desk` also uses for the app's copy). Edit on your own
  circuit or Remix on someone else's, a like (signed out, it asks to sign in; the count changes at
  once and goes back if saving fails) and Copy link. A remix has Remixed from, a card linking to the
  circuit it was copied from ("Original removed" once that's gone or can't be seen). The ⋯ menu has Report (spam or offensive; needs
  an account) and, for the admin, Hide; on your own circuit it has who can see it and Delete instead.
  One of your own that isn't shared has the same page at `/c/?mine=<id>`, drawn from this browser:
  Edit, and ⋯ with Edit details, Share and Delete (no like or link to copy). My circuits' cards open
  a circuit's page; their ⋯ has Open (the simulator), Edit details, Share and Delete.
- **Play, Edit and Remix** follow one model: the simulator only ever shows your own
  circuits.
  - **Play** (over the picture, or `/c/<code>?play` straight away) opens `/play/` in a frame over the
    whole page, so none of the desk is fetched until it's asked for, and Back comes back to the page.
    `src/play/play.ts` is small and shows at once: the bar, what the circuit is, and what it's waiting
    for. The page sends it the circuit in `postMessage` (`messages.ts`), and then `player.ts` builds the
    desk from the workbench's own pieces: the tools, the cards, the dock, the notes, the running and the
    view buttons (`run-bar.ts`, `view-buttons.ts` and `sheets.ts` in `src/ui/` are both's).
    What a hand does at a bench works, a button, a knob, what a sensor feels, an instrument. What the
    circuit is built of is there to read: the cards say it instead of asking (`Card.setting`), Code
    shows the program a part really runs, never the editor's example or what was typed and not written to it
    (`sourceOf`), and takes what's typed into its serial monitor. Under all of it the store takes no edits (`Store.playedOnly`), so
    nothing that's missed can change it either, and the player has no way to save anything: it
    never loads My circuits or the account. The code editor and the schematic are fetched when
    they're first opened. `visit.ts` starts the circuit, here and on the phone app's desk.
    Windows under 900 px have the phone layout. Old `/app/?play=<code>` links go to the circuit's page, and so does
    that address from a phone, where it's a circuit being played.
  - **Edit** goes to `/app/?edit=<code>`: your own circuit opens as itself, the one in My circuits
    (brought into this browser first if it isn't here yet), and its changes update the shared one.
  - **Remix** goes to `/app/?remix=<code>`: a copy in My circuits, credited to the original
    (`remixOf`, saved as `remix_of` and `is_remix`, as the phone does). Remixing works signed out;
    the remix joins the account on sign-in like any other circuit. The older `/app/?c=<code>` edits
    or remixes, whichever fits.
  - Opening either way (or from My circuits, `/app/?open=<id>`), the loader stays up until the
    circuit is in and its shaders are compiled in the background (`boot.ready`, `view.warmUp`), so
    the last circuit doesn't show first and the loader doesn't stall; then it fades away. The code
    comes off the address so a reload doesn't open it again.
- **A person's page**: picture, name, when they joined, counts of public circuits, likes and remixes,
  and their public circuits. In the app and on the phone site your picture opens Settings, where View
  public profile opens your own page.
- **Your profile** (`/u/<you>`) is your page as others see it: your public circuits only, so nothing
  is listed twice. Your picture and name open Edit profile (name and picture, `profile-edit.ts`);
  Delete account (the `delete-account` function) is a quiet link at the foot of Edit profile. `/account` sends you
  there with Edit profile open; for the admin it is Moderation: open reports (one row per circuit,
  with its reasons; Dismiss or Hide) and hidden circuits (Unhide).
- **My circuits.** The site keeps a list of circuits in the browser (`src/app/circuits.ts`, the same
  shape and rules as the phone's `mobile/src/circuits.ts`), and the desk works on one of them at a
  time. The store's autosave works as before; the list follows it (`src/app/desk-keeper.ts`), which
  remembers the version the desk's changes were made to. If another one is there by now (another
  tab's, another device's), that's kept as a copy first; changes to a circuit from a newer version of
  Bredbord go into a copy; and a save the browser refuses is said ("Not saved") and tried again. New
  circuit, Open file, the examples and shared links each open as a new circuit in the list, so
  nothing on the desk is lost and they no longer ask to save first. My circuits (`/mine`) lists
  them all, private ones too, to open, edit, share or delete, signed in or not. Signed in, its Liked
  filter shows the public circuits you've liked, the last liked first. Each tab has its own
  circuit on the desk, and the list is read again when another tab changes it. Each card shows the circuit's
  picture: the desk takes one in 2D a few seconds after the circuit settles (and when
  it's switched away from or the tab is left), kept in IndexedDB (`src/app/pictures.ts`) and sent up
  to the account, private circuits too, as the phone does. A circuit never yet open on the desk shows
  the account's picture, or else its biggest part. Circuits kept aside by the first version of shared links join the
  list once.
- **Kept in the account** when signed in (`src/community/sync.ts`, the same rules as the phone's
  `mobile/src/sync.ts`): every circuit of the account is kept there, private ones as `private`.
  Changes go up 6 seconds after the last one; the account's copies come down on sign-in and when the
  tab comes back to the front. The newest edit wins: a circuit changed here and not yet saved keeps
  this browser's version; if the account's copy was changed on another device meanwhile (told by a
  fingerprint of the circuit as it last matched, `docHash`, since likes move `updated_at` too), that
  version is kept as a private copy first. Circuits go up and come down as they're stored, never as
  this version reads them, so nothing a newer version put in one is dropped. Failed saves try again every half minute and when the
  browser is back online. Deleting in one place deletes everywhere (deletions made offline wait in a
  queue). Signing in, circuits made while signed out join the account; signing out, the account's
  circuits stay in the browser, out of sight, until it signs in again, and the desk moves to one of
  the browser's own (the sign-out box says so first). That's checked from the first load too, so a
  sign-out on another page still moves the desk. Limits from the database are shown as they come.
- **Share** (menu, or My circuits): who can open a circuit (Only me, Anyone with the link, Public),
  saved at once, and Copy link. Signed out, it asks to sign in.
- A circuit that was deleted, hidden or made private looks the same from outside (`circuit_by_link`
  returns nothing for all three), so the page says one plain thing for all of them.
- **Signing in** is Google only (no email). `src/ui/account-ui.ts` puts the account button in the
  top bar of the desk and of every page (once signed in, the person's part picture is the button
  itself) and a dialog with Google's button and, the first time, a name to pick. Signed in, the
  picture opens a menu headed by your picture and name (your page), then My circuits, Moderation for
  the admin, and Sign out (from the desk they open in a new tab). Signed out, the
  desk shows a plain person picture with My circuits and Sign in; the website's pages show a Sign in
  button instead. The landing page's bar has Community, My circuits, GitHub and Open simulator.
  `src/community/account.ts` has the same rules as the app's `mobile/src/account.ts`. Sign-in uses
  Google's own button and popup (Google Identity Services); Google's ID token is traded for a Supabase
  session with `signInWithIdToken`, so nobody sees a Supabase address and no redirect URL is needed.
  The sign-in is kept in localStorage (`bredbord-auth`).
- The Supabase client (`src/community/supabase.ts`) is loaded only when a link is opened, someone
  starts signing in, or this browser is already signed in, so the desk doesn't carry it otherwise. It
  reads `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and `VITE_GOOGLE_CLIENT_ID`
  (`.env.local` for development, Vercel's environment variables for the site). Without the first two
  the site works as before and links say shared circuits aren't available; without the Google client
  ID the Sign in button isn't shown.

A link to a shared circuit shows that circuit in a chat (its name, maker, description and picture):
`middleware.ts` puts the tags in the page for programs that read links, and nobody else.

Changing who can see a circuit or deleting it from its page goes straight to the account; a browser with
that circuit changed and not yet saved puts its own version back (the newest edit wins).

The app plays circuits too, on its own Workbench screen. It tells the desk so (`visit` in `src/embed.ts`)
before there's a circuit on it. From then on the desk takes only the messages marked in `PLAYED`, a card
says what would be an edit, no circuit is sent to be kept, and the desk says what there is to try.

## Tests and CI

`npm test` runs the fast tests, `npm run test:all` adds the slow ones, `npm run typecheck` checks
types and `npm run format:check` checks formatting. GitHub Actions runs all four on every push and
pull request (`.github/workflows/ci.yml`).
