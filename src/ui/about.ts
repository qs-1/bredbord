// What a part is for, in a few plain sentences, and where its datasheet is: the selection card's
// About fold. Only parts get one (not boards, wires or instruments), and only parts with a real
// part number get a datasheet: a resistor or a button has nothing worth opening.

import type { PartDef } from '../engine/parts';

export interface About {
  /** One to three short sentences: what it does and how it's used. */
  readonly text: string;
  /** The maker's datasheet (a PDF or the product's page), opened in a new tab. */
  readonly datasheet?: string;
}

const TI = (name: string): string => `https://www.ti.com/lit/ds/symlink/${name}.pdf`;
const ONSEMI = (name: string): string => `https://www.onsemi.com/pdf/datasheet/${name}.pdf`;

/** By part id: chips, diodes, transistors and modules, each with its own part number. */
const BY_ID: Readonly<Record<string, About>> = {
  '74LS00': {
    text: 'Each output goes low only when both its inputs are high. Every other gate can be built from NANDs alone.',
    datasheet: TI('sn74ls00'),
  },
  '74LS02': {
    text: 'Each output goes high only when both its inputs are low. Like the NAND, enough NORs can make any other gate.',
    datasheet: TI('sn74ls02'),
  },
  '74LS04': {
    text: 'Each output is the opposite of its input: high in, low out.',
    datasheet: TI('sn74ls04'),
  },
  '74LS14': {
    text: 'Inverters whose inputs switch at two different levels, so a slow or noisy signal comes out as clean edges. With a resistor and a capacitor, one makes a simple clock.',
    datasheet: TI('sn74ls14'),
  },
  '74LS08': {
    text: 'Each output goes high only when both its inputs are high.',
    datasheet: TI('sn74ls08'),
  },
  '74LS10': {
    text: 'Each output goes low only when all three of its inputs are high.',
    datasheet: TI('sn74ls10'),
  },
  '74LS11': {
    text: 'Each output goes high only when all three of its inputs are high.',
    datasheet: TI('sn74ls11'),
  },
  '74LS27': {
    text: 'Each output goes high only when all three of its inputs are low.',
    datasheet: TI('sn74ls27'),
  },
  '74LS32': {
    text: 'Each output goes high when either of its inputs is high.',
    datasheet: TI('sn74ls32'),
  },
  '74LS86': {
    text: 'Each output goes high when its two inputs differ. Handy for comparing bits, and for flipping a bit on command.',
    datasheet: TI('sn74ls86a'),
  },
  '74LS74': {
    text: 'On each rising edge of its clock, Q takes the level at D and holds it until the next. Preset and clear (active low) set or reset it at once.',
    datasheet: TI('sn74ls74a'),
  },
  '74LS76': {
    text: 'On each falling clock edge, J and K low holds, J high sets, K high resets, and both high toggles. Active-low preset and clear override the clock immediately.',
    datasheet: TI('sn54ls76a'),
  },
  '74LS107': {
    text: 'Two JK flip-flops triggered on the falling clock edge: J and K low holds, J high sets, K high resets, and both high toggles. Active-low clear resets Q to zero immediately.',
    datasheet: TI('sn74ls107a'),
  },
  '74LS138': {
    text: 'Three address inputs pick one of eight outputs and pull it low; the rest stay high. Often used for chip-select decoding to enable one device on a bus at a time.',
    datasheet: TI('sn74ls138'),
  },
  '74LS139': {
    text: 'Two address inputs pick one of four outputs and pull it low. Each half has its own enable, active low.',
    datasheet: TI('sn74ls139a'),
  },
  '74LS47': {
    text: 'Turns a number from 0 to 9 on four inputs into the seven segment lines of a digit. Its outputs pull low to light a segment, so it drives common anode displays, each segment through its own resistor.',
    datasheet: TI('sn74ls47'),
  },
  '74LS125': {
    text: 'Each buffer passes its input through while its enable is low. When enable is high, the output goes high-impedance, letting multiple chips share one wire.',
    datasheet: TI('sn74ls125a'),
  },
  '74LS157': {
    text: 'One select input chooses, for all four at once, whether each output follows its A input (low) or its B input (high).',
    datasheet: TI('sn74ls157'),
  },
  '74HC153': {
    text: 'Two select inputs choose which of four inputs each output follows. It is CMOS: its inputs must never be left floating.',
    datasheet: TI('sn74hc153'),
  },
  '74LS161': {
    text: 'Counts up in binary on each rising clock edge while both enables are high. It can load a value or clear to zero, and its carry output goes high at 15, to chain counters.',
    datasheet: TI('sn74ls161a'),
  },
  '74LS193': {
    text: 'Counts up on a pulse at one clock input and down on the other. It can load a value or clear, and its carry and borrow outputs chain counters.',
    datasheet: TI('sn74ls193'),
  },
  '74LS173': {
    text: 'Stores four bits on a rising clock edge while its load inputs are low. Its outputs can switch to high-impedance, letting the register connect directly to a shared bus.',
    datasheet: TI('sn74ls173a'),
  },
  '74LS245': {
    text: 'Passes eight bits from its A side to its B side, or back, as DIR says, while its enable is low. The usual way to put a register onto a shared bus.',
    datasheet: TI('sn74ls245'),
  },
  '74LS273': {
    text: 'Eight D flip-flops on one clock: on each rising edge all eight outputs take the levels at their inputs. Clear sets them all to zero.',
    datasheet: TI('sn74ls273'),
  },
  '74LS283': {
    text: 'Adds two 4-bit numbers and a carry in, giving a 4-bit sum and a carry out. Chain two for 8 bits; with XOR gates on one input it can subtract too.',
    datasheet: TI('sn74ls283'),
  },
  '74HC595': {
    text: 'Bits go in one at a time on a data pin and a clock, then a pulse on the latch clock copies all eight to the outputs at once. Three wires drive eight outputs, and more chips chain on.',
    datasheet: TI('sn74hc595'),
  },
  '74HC165': {
    text: 'Holding load low takes a snapshot of eight inputs; then each clock pulse shifts one of them out of a single pin. The usual way to read eight buttons with three wires.',
    datasheet: TI('sn74hc165'),
  },
  CD4017: {
    text: 'Each rising edge of CLK takes the one high output a step on, from Q0 to Q9 and round again. INH high stops it and RST high goes back to Q0. CO rises every ten, to clock the next. 3 to 18 V.',
    datasheet: TI('cd4017b'),
  },
  CD4026: {
    text: 'Each rising edge of CLK counts one, shown on a common cathode digit. DE IN has to be high for the digit to light. CO rises every ten, to clock the next digit. 3 to 18 V.',
    datasheet: TI('cd4026b'),
  },
  CD4511: {
    text: 'Turns a number from 0 to 9 into the segments of a common cathode digit, each through its own resistor. LE high holds the number; LT and BL go to + when not used. 3 to 18 V.',
    datasheet: TI('cd4511b'),
  },
  CD40106: {
    text: 'The 74LS14 for 3 to 18 V: its inputs switch up at about 0.6 of the supply and down at 0.4. With a resistor and a capacitor, one makes a clock.',
    datasheet: TI('cd40106b'),
  },
  NE555: {
    text: 'Two resistors and a capacitor make it a clock, at about 1.44 ÷ ((R1 + 2·R2) × C) hertz. Wired as a one-shot, a pulse on its trigger gives one output pulse 1.1 × R × C long.',
    datasheet: TI('ne555'),
  },
  LM358: {
    text: 'Each op-amp drives its output so that its two inputs come out level. With the output joined to − it copies a voltage; with two resistors it multiplies one, by 1 + R2 ÷ R1. It gets down to 0 V on a single supply.',
    datasheet: TI('lm358'),
  },
  MCP6002: {
    text: 'Like an LM358, but its output goes all the way up to the supply as well as down to 0 V. The one to pick at 3.3 V, or in front of a microcontroller’s analog pin.',
    datasheet:
      'https://ww1.microchip.com/downloads/en/DeviceDoc/MCP6001-1R-1U-2-4-1-MHz-Low-Power-Op-Amp-DS20001733L.pdf',
  },
  TL072: {
    text: 'Next to nothing flows into its inputs, and it adds little noise, so it’s common in audio. It can’t get within about 1.5 V of either supply, so it usually has one above 0 V and one below.',
    datasheet: TI('tl072'),
  },
  LM741: {
    text: 'From 1968, and still in many books. It wants plenty of supply, such as +9 V and −9 V, and can’t get near either end of it. For 5 V, take an LM358 or an MCP6002.',
    datasheet: TI('lm741'),
  },
  LM386: {
    text: 'Makes a signal of up to 0.4 V at IN+ 20 times bigger, and drives a speaker of 4 to 32 Ω through 250 µF from VOUT, which rests at half the supply. 10 µF from pin 1 to pin 8 makes it 200 times. IN− goes to GND.',
    datasheet: TI('lm386'),
  },
  LM393: {
    text: 'Says which of two voltages is higher: it pulls its output down while − is above +, and lets go while it isn’t. A resistor to the supply makes that a high. Good for turning a sensor’s voltage into yes or no.',
    datasheet: TI('lm393'),
  },
  W65C02S: {
    text: 'An 8-bit processor with 16 address lines, so it can reach 64K. At reset it reads where to start from $FFFC and $FFFD. Its clock can be slowed right down, or stopped, to watch it step.',
    datasheet: 'https://www.westerndesigncenter.com/wdc/documentation/w65c02s.pdf',
  },
  W65C22: {
    text: 'Gives a 6502 sixteen pins, each an input or an output, in two ports of eight. It has two timers as well, which can interrupt the processor or make a square wave on PB7, and a shift register for sending bits one after another. The processor reads and writes it as if it were 16 bytes of memory: RS0 to RS3 pick which.',
    datasheet: 'https://www.westerndesigncenter.com/wdc/documentation/w65c22.pdf',
  },
  W65C51: {
    text: 'Turns the bytes a 6502 gives it into bits one after another on TXD, and what comes in on RXD back into bytes. With a 1.8432 MHz crystal on XTLI and XTLO it does 50 to 19,200 baud. In the ones made now, the bit that says it’s ready for the next byte is always on, so a program has to wait as long as a byte takes before it sends another.',
    datasheet: 'https://www.westerndesigncenter.com/wdc/documentation/w65c51n.pdf',
  },
  oscillator: {
    text: 'Power it and it gives a steady square wave at the frequency printed on it, exact to a few parts in 10,000. The clock for a processor that’s to run at full speed; at a megahertz there is nothing to follow by eye. The square corner is by pin 1.',
  },
  crystal: {
    text: 'A slice of quartz that rings at one exact frequency. It does nothing by itself: put it across the two crystal pins of a chip, such as XTLI and XTLO on a W65C51, and the chip keeps it ringing and counts time by it. Either way round.',
  },
  'usb-serial': {
    text: 'Joins a circuit to a terminal on your computer. Its RXD goes to the pin that sends and its TXD to the one that receives. Both ends have to be set to the same speed, or only rubbish comes through. CTS, if you connect it, stops what you type from being sent while it’s high. Its VCC gives 5 V from USB, enough to power a small circuit.',
    datasheet: 'https://ftdichip.com/wp-content/uploads/2020/08/DS_FT232R.pdf',
  },
  AT28C256: {
    text: 'Memory that keeps its contents with the power off, and can be rewritten in the circuit. Fifteen address lines pick one of 32,768 bytes. It usually holds a processor’s program.',
    datasheet: 'https://ww1.microchip.com/downloads/en/DeviceDoc/doc0006.pdf',
  },
  '28C16': {
    text: 'Memory that keeps its contents with the power off. Eleven address lines pick one of 2,048 bytes, which makes it a handy lookup table: digits for a display, or a computer’s microcode.',
    datasheet: 'https://ww1.microchip.com/downloads/en/DeviceDoc/doc0540.pdf',
  },
  '62256': {
    text: 'Volatile static RAM storing 32,768 bytes, losing its contents when power is removed. Chip enable, output enable, and write enable are all active low.',
  },
  '74LS189': {
    text: 'Stores 16 words of 4 bits each. Data reads back inverted, and its outputs go high-impedance whenever the chip is deselected or writing.',
  },
  '1N4148': {
    text: 'Lets current through one way only, from anode to cathode; the black band marks the cathode. Small and fast, for signals and logic.',
    datasheet: 'https://www.vishay.com/docs/81857/1n4148.pdf',
  },
  '1N4007': {
    text: 'Lets current through one way only, up to 1 A; the band marks the cathode. Guards a circuit against its power being put in backwards.',
    datasheet: 'https://www.vishay.com/docs/88503/1n4001.pdf',
  },
  L293D: {
    text: 'Four outputs that can each push or pull up to 600 mA, enough to turn two small motors both ways. VCC1 is 5 V for the chip and VCC2, 4.5 to 36 V, is what the motors get, less about 2.6 V lost inside it. EN turns a pair on, and PWM on it sets the speed. The diodes a motor needs are in it.',
    datasheet: TI('l293d'),
  },
  ULN2003A: {
    text: 'Seven switches that each join a load to ground, up to 500 mA, when their input is high. Put the load between its + and OUT, and COM to that + so the diodes inside catch the kick of a motor or a relay. It can’t give out a voltage itself, only pull down.',
    datasheet: TI('uln2003a'),
  },
  '1N4733A': {
    text: 'Conducts like any diode from anode to cathode, and also backwards once there is more than 5.1 V across it. With a resistor in series it holds a voltage steady, or keeps a pin from getting more than it can take.',
    datasheet: 'https://www.vishay.com/docs/85816/1n4728a.pdf',
  },
  IRLZ44N: {
    text: 'A switch worked by voltage: 5 V on its gate joins drain to source with almost no resistance, for motors and strips of LEDs, and its gate takes no current. Put a 10 kΩ resistor from gate to source, or it stays however it was left. At 3.3 V it is only partly on.',
    datasheet: 'https://www.infineon.com/assets/row/public/documents/24/49/infineon-irlz44npbf-datasheet-en.pdf',
  },
  L7805: {
    text: 'Makes a steady 5 V from 7 V or more. What it takes off turns to heat, so with a high input or a big load it needs a heatsink. A capacitor on each side keeps it steady.',
    datasheet: 'https://www.st.com/resource/en/datasheet/l78.pdf',
  },
  LD1117V33: {
    text: 'Makes a steady 3.3 V from 4.4 V or more, up to 800 mA: enough for a Pico’s screens and sensors from a 5 V supply. Its legs are in another order than an L7805’s.',
    datasheet: 'https://www.st.com/resource/en/datasheet/ld1117.pdf',
  },
  'servo-sg90': {
    text: 'Turns its arm to an angle and holds it there. Brown goes to GND, red to 5 V, and orange (SIG) to a pin that sends it a pulse about 50 times a second: 0.5 ms for 0°, 1.5 ms for the middle, 2.4 ms for 180°. Servo.h sends them for you. It draws up to 650 mA as it turns, so more than one wants a supply of its own, with the grounds joined.',
    datasheet: 'https://components101.com/sites/default/files/component_datasheet/SG90%20Servo%20Motor%20Datasheet.pdf',
  },
  'battery-9v': {
    text: 'About 9.5 V when fresh, 550 mAh. For 5 V chips, add a regulator such as an L7805.',
    datasheet: 'https://data.energizer.com/pdfs/522.pdf',
  },
  'battery-2aa': {
    text: 'About 3.2 V when fresh, 2500 mAh.',
  },
  'battery-4aa': {
    text: 'About 6.3 V when fresh, 2500 mAh. Good for motors and servos.',
  },
  'battery-coin': {
    text: 'CR2032, 3 V. Only for small currents, a few milliamps at most.',
  },
  'motor-dc': {
    text: 'Spins with a voltage across it, and the other way with its leads swapped. It takes about 70 mA running free at 5 V but over half an amp as it starts, far more than a pin can give: switch it with a transistor or a MOSFET, or with an L293D to turn it both ways. A diode across it, stripe to +, catches the kick as it’s switched off. PWM sets its speed.',
  },
  'relay-5v': {
    text: 'A switch moved by an electromagnet, so what it switches is kept apart from what works it. 5 V across the coil, pins 1 and 16, moves both contacts from NC to NO with a click. The coil takes 100 mA, which is too much for a pin: drive it with a transistor or a ULN2003A, with a diode across the coil, stripe to +.',
    datasheet: 'https://components.omron.com/us-en/products/relays/G5V-2',
  },
  'buzzer-active': {
    text: 'Beeps by itself, always at the same pitch, for as long as it has 3 to 5 V across it, so digitalWrite is enough. The leg by the + goes to the higher voltage. It takes about 30 mA, more than a Pico’s pin should give.',
  },
  'buzzer-passive': {
    text: 'Has no sound of its own: it plays the tone it’s driven with, from tone() on an Arduino or PWM on a Pico, so it can play tunes. A steady voltage only makes it click.',
  },
  'speaker-8ohm': {
    text: 'Plays whatever voltage is across it, either way round. It’s only 8 Ω, so it takes far more current than a pin or an op-amp gives: put a transistor in front of it, and a capacitor of 100 µF or more in line to keep a steady voltage off it. Being so small it hardly plays anything under 600 Hz. More than half a watt ruins it.',
    datasheet: 'https://www.adafruit.com/product/1890',
  },
  'stepper-28byj48': {
    text: 'Turns in steps, 2048 to a turn, so a program always knows where it is. IN1 to IN4 switch its four coils through the ULN2003 on its board, with an LED for each, and + and − bring it 5 V. With Stepper.h, give its pins in the order IN1, IN3, IN2, IN4. Past about 15 turns a minute it misses steps.',
    datasheet: 'https://components101.com/sites/default/files/component_datasheet/28byj48-step-motor-datasheet.pdf',
  },
  '2N3904': {
    text: 'A small current into the base lets one about 150 times larger flow from collector to emitter, up to 200 mA. Switches an LED or buzzer from a logic output, with a resistor of a few kΩ on the base.',
    datasheet: ONSEMI('2n3903-d'),
  },
  '2N2222': {
    text: 'An NPN transistor that lets a small base current switch a much larger collector-to-emitter current, up to 600 mA. Drives heavier loads like a small motor or relay through a base resistor.',
    datasheet: ONSEMI('pn2222a-d'),
  },
  '2N3906': {
    text: 'A PNP transistor that conducts from emitter to collector when its base is pulled roughly 0.7 V below its emitter, up to 200 mA. Used to switch the positive (high) side of a load.',
    datasheet: ONSEMI('2n3906-d'),
  },
  BC547: {
    text: 'NPN, gain about 290, up to 100 mA. Its legs are the other way round from a 2N3904: collector, base, emitter.',
    datasheet: ONSEMI('bc546-d'),
  },
  BC557: {
    text: 'PNP, the BC547’s partner: gain about 290, up to 100 mA. Its legs are collector, base, emitter.',
    datasheet: ONSEMI('bc556b-d'),
  },
  S8050: {
    text: 'NPN, gain about 250, up to 500 mA. Its legs are emitter, base, collector.',
    datasheet: 'https://mccsemi.com/pdf/products/S8050(TO-92)-V1.pdf',
  },
  nano: {
    text: 'A small board around an ATmega328P microcontroller. It runs a program, reading and driving its pins: D0 to D13 digital, A0 to A7 analog inputs.',
    datasheet: 'https://docs.arduino.cc/hardware/nano',
  },
  uno: {
    text: 'ATmega328P, the same chip as the Nano. Powered from USB, or 7 to 12 V in the barrel jack or on VIN.',
    datasheet: 'https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf',
  },
  'lcd-1602': {
    text: 'Two rows of 16 characters, run by an HD44780 controller. RS chooses a command or a character, the data lines carry it, and a pulse on E sends it.',
    datasheet: 'https://www.sparkfun.com/datasheets/LCD/HD44780.pdf',
  },
  pico: {
    text: 'A Raspberry Pi board around the RP2040: two Arm Cortex-M0+ cores, 264 KB of RAM and 2 MB of flash. Here it runs Doom, or any .uf2 you load, with a TFT screen on its SPI pins and an I2S amplifier for the sound.',
    datasheet: 'https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf',
  },
  esp32: {
    text: 'A NodeMCU-32S: an ESP32 with two cores at up to 240 MHz, 520 KB of RAM, 4 MB of flash and WiFi. Here it runs MicroPython, and there’s a network for it to join, “Bredbord” with the password “breadboard”; the pages it serves open beside the desk. Its pins take 3.3 V. P34 to P39 only read, and with WiFi on, voltages can be read on P32 to P39 only.',
    datasheet: 'https://www.espressif.com/sites/default/files/documentation/esp32_datasheet_en.pdf',
  },
  'tft-st7735': {
    text: 'A 1.8" colour screen of 160 × 128 pixels, run by an ST7735 controller. Pixels arrive over SPI (SCL and SDA) while CS is low; DC says whether a byte is a command or data, and BL lights it.',
    datasheet: 'https://www.displayfuture.com/Display/datasheet/controller/ST7735.pdf',
  },
  'oled-ssd1306': {
    text: 'A 0.96" screen of 128 × 64 dots that light by themselves, run by an SSD1306 controller. It takes commands and picture bytes over I2C at address 0x3C: SCL is the clock and SDA the data. It works from 3.3 V or 5 V.',
    datasheet: 'https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf',
  },
  'lcd-1602-i2c': {
    text: 'The 16 × 2 LCD on four wires: a PCF8574 on the black board takes bytes over I2C at address 0x27 and works the LCD’s pins with them. The blue knob sets the contrast; if nothing shows, or only blocks, turn that first. It is made for 5 V; beside a Pico give it 3.3 V, since it pulls SDA and SCL up to whatever it gets.',
    datasheet: TI('pcf8574'),
  },
  'sensor-mpu6050': {
    text: 'Feels which way is down and how fast it is turning, on three axes each, and tells it over I2C at address 0x68, or 0x69 with AD0 high. It starts asleep, so a program has to wake it first. VCC can be 3.3 V or 5 V. XDA and XCL are for a second sensor and can be left out.',
    datasheet: 'https://cdn.sparkfun.com/datasheets/Sensors/Accelerometers/RM-MPU-6000A.pdf',
  },
  'sensor-bme280': {
    text: 'Measures temperature, humidity and air pressure, which also gives height. It speaks I2C at address 0x76, and many libraries look for it at 0x77 unless told. VIN can be 3.3 V or 5 V.',
    datasheet: 'https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/bst-bme280-ds002.pdf',
  },
  'sensor-ds3231': {
    text: 'Keeps the time and date to a few seconds a month, and goes on keeping them from its coin cell when the power is off. The clock is at I2C address 0x68, and 4 KB of memory on the same board at 0x57. SQW goes low for an alarm, or can beat once a second.',
    datasheet: 'https://www.analog.com/media/en/technical-documentation/data-sheets/ds3231.pdf',
  },
  'sensor-hcsr04': {
    text: 'Measures how far off something is, from 2 cm to 4 m, by how long a click too high to hear takes to come back. A 10 µs pulse on TRIG starts it, and ECHO is then high for 58 µs for each centimetre, or 38 ms if nothing answers. It needs 5 V, and gives 5 V on ECHO: into a Pico, bring that down with two equal resistors.',
    datasheet: 'https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf',
  },
  'sensor-dht22': {
    text: 'Measures temperature, from −40 to 80 °C, and humidity, both to a tenth, and sends them over one wire, OUT. Holding OUT low for a millisecond asks for a reading. It measures once in two seconds, and only when it is asked, so what it sends is the reading from the time before. It takes a second to wake up. + can be 3.3 V or 5 V; beside a Pico give it 3.3 V, since its board pulls OUT up to whatever it gets.',
    datasheet: 'https://cdn.sparkfun.com/assets/f/7/d/9/c/DHT22.pdf',
  },
  'pixels-ws2812-8': {
    text: 'Eight WS2812B LEDs, each any colour you like, on one data wire. Each keeps the first colour it is sent on DIN and passes the rest along, so DOUT can go to the DIN of another. They take 5 V, and 0.4 A with all of them at full white, so give a second stick a supply of its own, with its ground joined to the board’s. The 3.3 V of a Pico’s pin is a little under what they ask for on DIN, and nearly always works.',
    datasheet: 'https://cdn-shop.adafruit.com/datasheets/WS2812B.pdf',
  },
  'sensor-dht11': {
    text: 'Measures temperature, from 0 to 50 °C, and humidity, from 20 to 90 %, in whole numbers, and sends them over one wire, OUT. Holding OUT low for 18 ms asks for a reading. It measures once a second, and only when it is asked, so what it sends is the reading from the time before. + can be 3.3 V or 5 V; beside a Pico give it 3.3 V, since its board pulls OUT up to whatever it gets.',
    datasheet: 'https://ece-classes.usc.edu/ee459/library/datasheets/DHT11.pdf',
  },
  'sensor-ds18b20': {
    text: 'A thermometer from −55 to 125 °C, to a sixteenth of a degree, on 1-Wire: DQ carries everything both ways, and needs a 4.7 kΩ resistor up to VDD. Each has a number of its own, so many can share that wire and resistor. Measuring takes three quarters of a second after it is told to; before the first time it says 85 °C. VDD can be 3.3 V or 5 V, and here it has to be connected.',
    datasheet: 'https://www.analog.com/media/en/technical-documentation/data-sheets/ds18b20.pdf',
  },
  'sensor-tmp36': {
    text: 'A thermometer from −40 to 125 °C whose VOUT is a voltage: half a volt at 0 °C, and a hundredth more for each degree, whatever it is powered from. An analog pin reads it straight. It takes 2.7 to 5.5 V, and with +VS and GND swapped a real one gets hot enough to burn.',
    datasheet: 'https://www.analog.com/media/en/technical-documentation/data-sheets/tmp35_36_37.pdf',
  },
  'sensor-lm35': {
    text: '10 mV for each degree from 0 °C: 0.25 V at 25 °C. It needs 4 to 30 V, so 3.3 V is too little.',
    datasheet: TI('lm35'),
  },
  'sensor-thermistor': {
    text: 'A resistor that changes with the warmth: 10 kΩ at 25 °C, about 34 kΩ at 0 °C and 1.5 kΩ at 75 °C. Put it in a row with a 10 kΩ resistor between the supply and ground, and an analog pin between the two reads a voltage that says how warm it is. Either way round will do.',
  },
  'sensor-light': {
    text: 'A resistor that changes with the light on it: about 1 MΩ in the dark, 10 kΩ in a dim room and under 1 kΩ by a lamp. Put it in a row with a 10 kΩ resistor between the supply and ground, and an analog pin between the two reads a voltage that says how bright it is. Either way round will do. Here it sees the desk lamp too: turn that off and it is nearly in the dark.',
  },
  'sensor-pir': {
    text: 'Notices people and animals by the warmth of them moving, up to 7 m off, and holds OUT high for as long as its delay knob says. With the jumper at H each movement starts that time over; at L it runs out and OUT goes low whatever happens. For its first minute it can go off by itself. VCC takes 4.5 to 20 V, and OUT gives 3.3 V, so a Pico can read it straight.',
    datasheet:
      'https://components101.com/sites/default/files/component_datasheet/HC%20SR501%20PIR%20Sensor%20Datasheet.pdf',
  },
  'pixels-ws2812-16': {
    text: 'Sixteen WS2812B LEDs in a circle, each any colour you like, on one data wire. The first is by DIN and the rest follow clockwise, each keeping the first colour it is sent and passing the others along, and DOUT carries on to another ring or stick. They take 5 V, and 0.8 A with all of them at full white: more than a board’s 5V pin should give, so keep them dimmer or give them a supply of their own, with its ground joined to the board’s.',
    datasheet: 'https://cdn-shop.adafruit.com/datasheets/WS2812B.pdf',
  },
  'pixels-ws2812-64': {
    text: '64 WS2812B LEDs on one data wire. The first is in the corner by DIN, and each row runs from left to right. 5 V, and over 3 A with all of them at full white: keep them dim, or give them a supply of their own with its ground joined to the board’s.',
    datasheet: 'https://cdn-shop.adafruit.com/datasheets/WS2812B.pdf',
  },
  'pixels-ws2812-30': {
    text: '30 WS2812B LEDs on one data wire, cut from a reel with 144 to the metre. DIN is at the left. 5 V, and 1.6 A with all of them at full white: keep them dim, or give them a supply of their own with its ground joined to the board’s.',
    datasheet: 'https://cdn-shop.adafruit.com/datasheets/WS2812B.pdf',
  },
  'sensor-sound': {
    text: 'A microphone with a comparator. AO is the microphone itself: the trimmer sets where it rests, and a clap moves it by a volt or so. DO is high while AO is under half of +, which for a clap is a few milliseconds. + takes 3.3 V or 5 V.',
  },
  'sensor-water': {
    text: 'Water joins its bare traces, and S rises with how deep it is: at 5 V about 0.6 V at 5 mm, 1.7 V at 20 mm and 2.4 V at 40 mm. + takes 3.3 V or 5 V. Left on, the traces corrode, so power it from a pin only while reading.',
  },
  'sensor-soil': {
    text: 'AOUT falls as the soil gets wetter: about 2.5 V in dry air and 1.3 V in water. VCC takes 3.3 V or 5 V, and AOUT is the same with either. No bare metal, so it does not corrode.',
    datasheet: 'https://wiki.dfrobot.com/Capacitive_Soil_Moisture_Sensor_SKU_SEN0193',
  },
  'tilt-switch': {
    text: 'Two loose balls join its legs while it stands. Lean it past 45° and they roll off, and it opens. For signals only: up to 12 V and 20 mA. Put it from a pin with a pull-up to GND, either way round.',
    datasheet: 'https://atta.szlcsc.com/upload/public/pdf/source/20211019/D35E357195AB798ED926F8FEB7FEC86C.pdf',
  },
  'digits-4-cc': {
    text: 'Four red digits, as the 5461AS. They share pins a to g and dp, and each has a DIG pin of its own, which goes low to light it. A program lights one digit at a time, hundreds of times a second. Each segment pin needs a resistor: with 1 kΩ from 5 V, a DIG pin takes up to 25 mA.',
    datasheet: 'https://www.xlitx.com/datasheet/5461AS.pdf',
  },
  'digits-4-ca': {
    text: 'Four red digits, as the 5461BS. They share pins a to g and dp, which go low to light a segment, and each has a DIG pin of its own, which goes high to light it. A program lights one digit at a time, hundreds of times a second. Each segment pin needs a resistor: with 1 kΩ from 5 V, a DIG pin gives up to 25 mA.',
    datasheet: 'https://www.xlitx.com/datasheet/5461BS.pdf',
  },
  'matrix-max7219': {
    text: 'Sixty-four red LEDs in 8 rows of 8, and a MAX7219 that keeps them lit on three wires. An address and a value go in at DIN a bit at a time, one for each tick of CLK, and are taken as CS goes high: a row of dots, or how bright they are. It starts shut down, so a program has to wake it. DOUT to the DIN of another makes the two one long display. It takes 5 V and up to 0.33 A; a Pico’s 3.3 V on DIN is a little under what it asks for, and usually works.',
    datasheet: 'https://www.analog.com/media/en/technical-documentation/data-sheets/max7219-max7221.pdf',
  },
  'keypad-4x4': {
    text: 'Sixteen keys on eight wires: a key joins the wire of its row, R1 to R4, to that of its column, C1 to C4. A program pulls one column low at a time and sees which row goes low with it. Click a key to press it, or hold Shift to keep it down.',
  },
  'encoder-ky040': {
    text: 'A knob that turns without end, 20 clicks a turn. Each click pulls CLK and DT low and lets them go again: CLK first when it turns clockwise, DT first the other way. Pushing it joins SW to GND. The board has 10 kΩ pull-ups on CLK and DT, and none on SW: use INPUT_PULLUP.',
    datasheet:
      'https://www.f5kav.fr/wp-content/uploads/simple-file-list/F5RCT/Realisations/Squirrely/Module-PLL/ALPS_EC11.pdf',
  },
  'rfid-rc522': {
    text: 'Reads and writes cards within 5 cm, over SPI. SDA is its chip select. The card and the key fob are MIFARE Classic 1K: each has a number that never changes, and 1 KB in 16 sectors. The key of a new one is FF FF FF FF FF FF. 3.3 V only.',
    datasheet: 'https://www.nxp.com/docs/en/data-sheet/MFRC522.pdf',
  },
  'joystick-ky023': {
    text: 'Two 10 kΩ potentiometers that the stick turns, and a switch that pushing it down closes. VRx goes from 0 V at the left to +5V at the right, VRy from 0 V at the top, and both rest near the middle. SW joins to GND, so give its pin a pull-up. Drag the stick to lean it, and click it to press it. Beside a Pico, +5V goes to 3V3.',
  },
  'sensor-ir': {
    text: 'A receiver that sees the infrared flashes of a remote control, and the remote. Each key sends its own number, 38 000 flashes a second in short and long gaps, the way most remotes do: NEC. OUT goes low for as long as each burst lasts. Click a key to press it; held, it says it is still down nine times a second. VCC takes 2.7 to 5.5 V; beside a Pico give it 3.3 V, since OUT rests at whatever it gets.',
    datasheet: 'https://www.elecrow.com/download/Infrared%20receiver%20vs1838b.pdf',
  },
  tm1637: {
    text: 'Four digits with a colon between them, and a TM1637 that keeps them lit on two wires, CLK and DIO. A program sends which bars to light in each digit, and how bright they all are. The wires look like I2C and are not, so any two pins will do, and it cannot share them with anything. VCC takes 3.3 V or 5 V; beside a Pico give it 3.3 V, since the board pulls both wires up to whatever it gets.',
    datasheet: 'https://www.makerguides.com/wp-content/uploads/2019/08/TM1637-Datasheet.pdf',
  },
  'rgb-led': {
    text: 'A red, a green and a blue LED in one body, which mix to any colour. They share a cathode, the longest leg, which goes to ground, so a colour lights when its leg is high. Each of the other three needs a resistor of its own, 220 Ω to 1 kΩ from 5 V. PWM on the three sets how much of each there is.',
  },
  'rgb-led-ca': {
    text: 'A red, a green and a blue LED in one body, which mix to any colour. They share an anode, the longest leg, which goes to the supply, so a colour lights when its leg is low: PWM works upside down, with 0 for full. Each of the other three needs a resistor of its own, 220 Ω to 1 kΩ from 5 V.',
  },
  'i2s-amp': {
    text: 'A MAX98357A amplifier with a small speaker. Sound arrives as numbers over I2S: BCLK ticks once a bit, DIN carries the bits, and LRC says whether they are for the left or the right. Left open, SD plays both sides together and GAIN is 9 dB; SD to GND turns it off.',
    datasheet: 'https://www.analog.com/media/en/technical-documentation/data-sheets/max98357a-max98357b.pdf',
  },
};

/** By kind, for the parts without a part number worth looking up. */
const BY_KIND: Partial<Record<PartDef['kind'], About>> = {
  led: {
    text: 'Lights when current flows from its anode (the longer leg) to its cathode (the flat side). It always needs a resistor in series: 220 Ω to 1 kΩ from 5 V.',
  },
  resistor: {
    text: 'Limits current. Works either way round.',
  },
  pot: {
    text: 'A resistor with a contact that slides along it as the knob turns, so the middle leg’s voltage moves between those of the outer two.',
  },
  power: {
    text: 'Feeds the breadboard’s power rails, red for the supply and blue for ground. The jumper on each side picks 5 V, 3.3 V or off.',
  },
  button: {
    text: 'Joins its two pairs of legs while it’s held down. With a resistor pulling the input the other way, it gives a logic input a clear high or low.',
  },
  slide: {
    text: 'Joins its middle leg to one end leg or the other, depending on which way it’s slid.',
  },
  pushswitch: {
    text: 'Press once to switch, press again to switch back. Inside are two separate changeover switches that move together.',
  },
  dipswitch: {
    text: 'A row of tiny on and off switches, each joining the two pins across from it. With pull-up or pull-down resistors, it sets a number by hand.',
  },
  inductor: {
    text: 'A coil on a ferrite core. Put a diode across it if it’s switched.',
  },
  display: {
    text: 'Seven LEDs in the shape of a digit, plus a decimal point, with one leg shared by all of them. Each segment still needs its own resistor.',
  },
  bargraph: {
    text: 'Ten LEDs in a row, each with its own pair of pins. Each needs a resistor, which a resistor network supplies in one piece.',
  },
  network: {
    text: 'Eight resistors with one end of each joined to pin 1, by the dot. Pin 1 to ground or the supply makes eight pull-downs or pull-ups at once.',
  },
};

export function aboutPart(def: PartDef): About | null {
  if (def.kind === 'capacitor')
    return def.style === 'ceramic'
      ? {
          text: 'Stores a little charge. A 100 nF one beside each chip’s power pins smooths out the supply. It goes either way round.',
        }
      : {
          text: 'Stores much more charge, for timing and smoothing a supply. The stripe marks its negative leg: it must go the right way round.',
        };
  if (def.kind === 'display')
    return {
      text: `${BY_KIND.display!.text} ${
        def.common === 'cathode'
          ? 'Common cathode: the shared leg goes to ground, and a segment lights when its pin is driven high.'
          : 'Common anode: the shared leg goes to the supply, and a segment lights when its pin is pulled low.'
      }`,
    };
  return BY_ID[def.id] ?? BY_KIND[def.kind] ?? null;
}
