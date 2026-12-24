// An ESP32's own I2C, SPI and serial ports on real wires: with other chips, with each other, and with a probe on them.

import { beforeAll, expect, it, vi } from 'vitest';
import { PICO_PIN_NAMES } from '../src/engine/parts';
import type { Lcd1602I2c } from '../src/engine/sim/modules/lcd1602-i2c';
import { lcdText } from '../src/engine/sim/lcd';
import { h } from './helpers/bench';
import { Rig, useEsp32, usePico, type OnBoard } from './helpers/rig';

vi.setConfig({ testTimeout: 120_000 });
beforeAll(useEsp32);

const esp32 = (code: string, parts: readonly OnBoard[] = []): Rig => new Rig('esp32', code, parts);

it('hears on one pin what its serial port says on another, at slow speeds and quick ones', async () => {
  const rig = esp32(`from machine import UART
import time
for port, tx, rx in (2, 17, 16), (1, 25, 26):
    for baud in 9600, 115200, 921600:
        u = UART(port, baud, tx=tx, rx=rx, bits=8, parity=0 if baud == 9600 else None)
        time.sleep_ms(2)
        u.read()  # opening it again can leave a stray byte, as on a real one
        u.write(b'\\x00\\xffU hello')
        u.flush()
        time.sleep_ms(3)
        print(port, baud, u.read())
        u.deinit()
print('do' + 'ne')
`);
  rig.wire(rig.hole('P17'), rig.hole('P16')).wire(rig.hole('P25'), rig.hole('P26')).start();
  await rig.until('done', 5);
  for (const port of [2, 1])
    for (const baud of [9600, 115200, 921600]) expect(rig.serial).toContain(`${port} ${baud} b'\\x00\\xffU hello'\r\n`);
});

it('talks to a Pico over a serial port, both ways', async () => {
  usePico();
  const rig = esp32(`from machine import UART
import time
u = UART(2, 115200, tx=17, rx=16, timeout=50)
while True:
    u.write('ping\\n')
    line = u.readline()
    if line: print('got', line)
`);
  rig.doc.parts.push({
    id: 'other',
    def: 'pico',
    pins: PICO_PIN_NAMES.map((_, i) => h(i < 20 ? `h${i + 31}` : `c${70 - i}`)),
    data: btoa(`from machine import UART, Pin
u = UART(0, 115200, tx=Pin(0), rx=Pin(1), timeout=50)
while True:
    line = u.readline()
    if line: u.write(b'pong ' + line)
`),
  });
  rig.wire(rig.hole('P17'), 'j32').wire(rig.hole('P16'), 'j31').wire(rig.hole('GND'), 'j33').start();
  await rig.until("got b'pong ping", 6);
});

it('gets back over SPI what it sends, in each mode, with DMA and without', async () => {
  const rig = esp32(`from machine import Pin, SPI
sent = bytes(range(80))
for mode in range(4):
    spi = SPI(2, baudrate=4_000_000, polarity=mode >> 1, phase=mode & 1, sck=Pin(18), mosi=Pin(23), miso=Pin(19))
    got = bytearray(80)
    spi.write_readinto(sent, got)
    print(mode, got == sent, spi.read(2, 0x5a))
    spi.deinit()
print('do' + 'ne')
`);
  rig.wire(rig.hole('P23'), rig.hole('P19')).start();
  await rig.until('done', 5);
  for (let mode = 0; mode < 4; mode++) expect(rig.serial).toContain(`${mode} True b'ZZ'\r\n`);
});

it('finds what’s on its I2C bus and what isn’t, and shows the same whether or not its wires are followed', async () => {
  const code = `from machine import I2C, Pin
from pico_i2c_lcd import I2cLcd
i2c = I2C(0, sda=Pin(21), scl=Pin(22), freq=400_000)
print(i2c.scan())
try:
    i2c.writeto(0x50, b'x')
except OSError as e:
    print(e)
lcd = I2cLcd(i2c, 0x27, 2, 16)
lcd.putstr("Hello")
print(i2c.readfrom(0x27, 3), 'do' + 'ne')
`;
  const LCD: OnBoard = { def: 'lcd-1602-i2c', to: { GND: 'GND', VCC: '3V3', SDA: 'P21', SCL: 'P22' } };
  const [quick, slow] = [esp32(code, [LCD]).start(), esp32(code, [LCD]).start()];
  slow.sim.lookAt([h('b36')]);
  slow.sim.lookAt([h('b36'), h('b37')]);
  for (const rig of [quick, slow]) {
    await rig.until('done', 5);
    expect(rig.serial).toContain('[39]\r\n[Errno 19] ENODEV\r\n');
    expect(lcdText(rig.module<Lcd1602I2c>('lcd-1602-i2c').reading())[0]).toBe('Hello           ');
  }
  expect(slow.serial).toBe(quick.serial);
  expect(slow.sim.edges(slow.sim.netOf(h('b37'))).rises).toBeGreaterThan(1000);
  expect(quick.sim.edges(quick.sim.netOf(h('b37'))).rises).toBe(slow.sim.edges(slow.sim.netOf(h('b37'))).rises);
});
