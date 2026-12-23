# Bredbord

A free 3D breadboard simulator that runs in the browser.

**Try it:** [bredbord](https://bredbord.vercel.app/)

![An 8-bit computer on fourteen breadboards, counting through the Fibonacci numbers](media/bredbord.gif)

Ben Eater's breadboard computer [videos](https://www.youtube.com/playlist?list=PLowKtXNTBypGqImE405J2565dvjafglHU) were a huge inspiration for this. Most of the chips from his 8-bit and 6502 builds are here, and a whole [8-bit computer](https://bredbord.vercel.app/app/?example=6) is one of the examples. There are probably some issues so beware.

There's also an Android app, with the same simulator and Community: [bredbord-app](https://github.com/qs-1/bredbord-app).

<img src="media/app/simulator.jpg" width="240" alt="The simulator"> <img src="media/app/community.jpg" width="240" alt="Community"> <img src="media/app/profile.jpg" width="240" alt="A person's page">

On a phone, the site opens the app's own screens in the browser.

## Parts

![Every part](media/parts.png)

- Breadboards, power rails, a power module (5 V / 3.3 V)
- Resistors, capacitors, LEDs, diodes, transistors, potentiometers
- Push buttons, slide switches, DIP switches, 7-segment displays, LED bar graph, 16×2 LCD
- 74LS00, 02, 04, 08, 10, 11, 14, 27, 32, 47, 74, 76, 86, 107, 125, 138, 139, 157, 161, 173, 189, 193, 245, 273, 283, 74HC153, 165, 595, NE555
- LM358, MCP6002, TL072 and LM741 op-amps, LM393 comparator
- 28C16 and AT28C256 EEPROMs, 62256 RAM, W65C02S CPU
- Arduino Nano (Arduino C++ compiled in the browser, or ATmega328P `.hex` files)
- A bench supply, a signal generator, a multimeter, a two-channel oscilloscope and logic probes
- Raspberry Pi Pico (MicroPython, or any RP2040 `.uf2`; Doom comes with it), 1.8" ST7735 TFT, MAX98357A I2S amplifier

![The 6502 Hello world example: a W65C02S, an EEPROM holding its program and an LCD that types Hello, world!](media/6502.gif)

## Accuracy

Checked against ngspice: a 555's period comes out within 2 %, and a 2N3904 switch's base and collector currents within 2 % and 6 %. Transistors are modelled for switching, so amplifiers won't be accurate. The 6502 passes Klaus Dormann's functional tests.

## Running it locally

Needs Node 22 or later.

```bash
npm install
npm run dev
```

`npm test` runs the tests, `npm run typecheck` checks types, `npm run format` formats the code. [ARCHITECTURE.md](ARCHITECTURE.md) explains how the code is laid out.

## Contributing

Issues and pull requests are welcome!

## License

MIT. Third-party libraries, fonts and the firmware the Pico runs are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
