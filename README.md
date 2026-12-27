# Bredbord

A free 3D breadboard simulator that runs in the browser.

**Try it:** [bredbord](https://bredbord.vercel.app/)

![An 8-bit computer on fourteen breadboards, counting through the Fibonacci numbers](media/bredbord.gif)

Ben Eater's breadboard computer [videos](https://www.youtube.com/playlist?list=PLowKtXNTBypGqImE405J2565dvjafglHU) were a huge inspiration for this. Most of the chips from his 8-bit and 6502 builds are here, and a whole [8-bit computer](https://bredbord.vercel.app/app/?example=6) and a [6502 computer that runs BASIC](https://bredbord.vercel.app/app/?example=13) are two of the examples. There are probably some issues so beware.

There's also an Android app, with the same simulator and Community: [bredbord-app](https://github.com/qs-1/bredbord-app).

<img src="media/app/simulator.jpg" width="240" alt="The simulator"> <img src="media/app/community.jpg" width="240" alt="Community"> <img src="media/app/profile.jpg" width="240" alt="A person's page">

On a phone, the site opens the app's own screens in the browser.

## Lessons

[Ten step-by-step lessons](https://bredbord.vercel.app/lessons): LEDs, Ohm's law, series and parallel, transistors, the 555, NAND gates and Arduino.

## Parts

![Every part](media/parts.png)

- Breadboards, power rails, a power module (5 V / 3.3 V)
- Resistors, resistor networks, capacitors, LEDs, RGB LEDs, diodes, transistors, an IRLZ44N MOSFET, potentiometers, 5 V and 3.3 V regulators
- Push buttons, slide switches, DIP switches, a 4×4 keypad, a joystick, a rotary encoder, a tilt switch, an infrared remote and its receiver
- 7-segment displays with one or four digits, LED bar graph, 16×2 LCD (with or without I2C), 0.96" OLED, 1.8" ST7735 TFT, a TM1637 clock display, an 8×8 MAX7219 matrix, WS2812 stick, ring, panel and strip
- Sensors: light, sound, water level, soil, thermistor, TMP36, LM35, DS18B20, DHT11, DHT22, BME280, MPU-6050, HC-SR04, HC-SR501, an RC522 RFID reader with a card and a key fob, and a DS3231 clock
- A servo, a DC motor, a stepper motor with its driver, L293D and ULN2003A motor drivers, a relay, buzzers, a small speaker, and one on a MAX98357A
- 74LS00, 02, 04, 08, 10, 11, 14, 27, 32, 47, 74, 76, 86, 107, 125, 138, 139, 157, 161, 173, 189, 193, 245, 273, 283, 74HC153, 165, 595, CD4017, CD4026, CD4511, CD40106, NE555
- LM358, MCP6002, TL072 and LM741 op-amps, LM393 comparator, LM386 amplifier
- 28C16 and AT28C256 EEPROMs, 62256 RAM, W65C02S CPU, W65C22 VIA, W65C51 ACIA, crystals, clock oscillators and a USB serial adapter with a terminal to type into
- Arduino Uno and Nano (Arduino C++ compiled in the browser, or ATmega328P `.hex` files), with the libraries people use for these parts: Adafruit's, FastLED, NewPing, IRremote, Keypad, MD_Parola and more
- A bench supply, a signal generator that can also play a guitar, drums, a sound file, or your own guitar or microphone live, a multimeter, an oscilloscope with two or four channels that also shows the frequencies in a signal, and logic probes
- Raspberry Pi Pico (MicroPython, or any RP2040 `.uf2`; Doom comes with it)
- ESP32 (a NodeMCU-32S with MicroPython), on a WiFi network of its own: the web page it serves opens beside the desk

Probes read I2C, SPI, serial and LED data off the wires, and can be listened to: play a guitar into the [fuzz pedal](https://bredbord.vercel.app/app/?example=12) and hear what each part of it does. Any circuit can be seen as a schematic, and common wiring mistakes are pointed out.

![The 6502 Hello world example: a W65C02S, an EEPROM holding its program and an LCD that types Hello, world!](media/6502.gif)

The [6502 with BASIC](https://bredbord.vercel.app/app/?example=13) example is a whole computer: 32K of ROM, 16K of RAM, a serial port and eight lights, running Microsoft's own BASIC from 1978. Type a program into its terminal and it runs on the chips on the breadboards.

![Typing a BASIC program into the 6502 computer's terminal: it prints square roots while a light runs along the bar graph](media/basic.gif)

The [WiFi lamp](https://bredbord.vercel.app/app/?example=14) is an ESP32 with a ring of lights and a web page to set them from, served by the program on the board.

## Accuracy

Checked against ngspice: a 555's period comes out within 2 %, and a 2N3904 switch's base and collector currents within 2 % and 6 %. A transistor amplifier's gain and an oscillator's period come within 0.3 % of a full solution of the same equations. The 6502 passes Klaus Dormann's functional tests.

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

MIT. Third-party libraries, fonts and the firmware the Pico and the ESP32 run are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
