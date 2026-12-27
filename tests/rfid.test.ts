// The RFID reader: its chip's registers as a program sees them, and cards that are found, opened, read and written.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Rc522 } from '../src/engine/sim/modules/rc522';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const ID = 'rfid-rc522';
const example = (path: string): string => readFileSync(`src/code/${path}`, 'utf8');
const NANO: OnBoard = {
  def: ID,
  to: { SDA: 'D10', SCK: 'D13', MOSI: 'D11', MISO: 'D12', IRQ: '', GND: 'GND', RST: 'D9', '3.3V': '3V3' },
};
const PICO: OnBoard = {
  def: ID,
  to: { SDA: 'GP5', SCK: 'GP2', MOSI: 'GP3', MISO: 'GP4', IRQ: '', GND: 'GND', RST: 'GP6', '3.3V': '3V3' },
};
const hold = (rig: Rig, held: 0 | 1 | 2): Rig => {
  rig.doc.parts.find((p) => p.def === ID)!.around = { held };
  return rig.changed();
};
const lines = (rig: Rig): string[] => rig.serial.trim().split(/\r?\n/);
const says = (rig: Rig): string => rig.module<Rc522>(ID).says();
const problems = (rig: Rig): string[] => rig.now.problems.map((p) => p.message);

/** A sketch that does `act` to each card held to it, with block 4's sector open. */
const EACH = (act: string): string => `#include <SPI.h>
#include <MFRC522.h>
MFRC522 rfid(10, 9);
MFRC522::MIFARE_Key key;
void result(const char *what, MFRC522::StatusCode status) {
  Serial.print(what);
  Serial.println(rfid.GetStatusCodeName(status));
}
void setup() {
  Serial.begin(115200);
  SPI.begin();
  rfid.PCD_Init();
  for (byte i = 0; i < 6; i++) key.keyByte[i] = 0xFF;
}
void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  ${act}
  Serial.println("end");
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}`;

describe('an RFID reader on a Nano', () => {
  it('tells the card from the fob, once each time either is held to it', async () => {
    const rig = await onNano(example('arduino/sketches/RFID reader.ino'), [NANO]);
    rig.run(0.2);
    expect(lines(rig)).toEqual(['Firmware Version: 0x92 = v2.0']);
    expect(says(rig)).toBe('Nothing on it');
    hold(rig, 1).run(0.3);
    expect(lines(rig).slice(1)).toEqual(['5A 1C 9E 33 Open']);
    expect(says(rig)).toBe('UID 5A 1C 9E 33');
    hold(rig, 0).run(0.1);
    hold(rig, 2).run(0.3);
    hold(rig, 0).run(0.1);
    hold(rig, 1).run(0.3);
    expect(lines(rig).slice(2)).toEqual(['B7 42 0D 91 Not known', '5A 1C 9E 33 Open']);
    expect(problems(rig)).toEqual([]);
  }, 60_000);

  it('reads and writes a block, which the card keeps', async () => {
    const rig = await onNano(
      EACH(`
  byte data[18]; byte size = sizeof(data);
  result("auth ", rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 4, &key, &rfid.uid));
  result("read ", rfid.MIFARE_Read(4, data, &size));
  Serial.println(data[0]);
  byte more[16] = "Hello there";
  more[0] = data[0] + 1;
  result("write ", rfid.MIFARE_Write(4, more, 16));`),
      [NANO],
    );
    hold(rig, 1).run(0.4);
    hold(rig, 0).run(0.1);
    hold(rig, 1).run(0.4);
    const good = (n: number): string[] => ['auth Success.', 'read Success.', String(n), 'write Success.', 'end'];
    expect(lines(rig)).toEqual([...good(0), ...good(1)]);
    const { data } = rig.doc.parts.find((p) => p.def === ID)!;
    expect(data ?? '').toBe('');
    // The fob is another one.
    hold(rig, 0).run(0.1);
    hold(rig, 2).run(0.4);
    expect(lines(rig).slice(10)).toEqual(good(0));
  }, 60_000);

  it('counts on a card, and is refused with the wrong key or another sector’s', async () => {
    const rig = await onNano(
      EACH(`
  result("closed ", rfid.MIFARE_SetValue(5, 1));
  if (!rfid.PICC_IsNewCardPresent()) rfid.PICC_IsNewCardPresent();
  rfid.PICC_ReadCardSerial();
  result("auth ", rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 7, &key, &rfid.uid));
  result("set ", rfid.MIFARE_SetValue(5, 100));
  result("add ", rfid.MIFARE_Increment(5, 25));
  result("keep ", rfid.MIFARE_Transfer(5));
  result("take ", rfid.MIFARE_Decrement(5, 50));
  result("keep ", rfid.MIFARE_Transfer(6));
  int32_t value = 0;
  rfid.MIFARE_GetValue(5, &value); Serial.println(value);
  rfid.MIFARE_GetValue(6, &value); Serial.println(value);
  result("sector ", rfid.MIFARE_SetValue(9, 1));
  rfid.PCD_StopCrypto1();
  if (!rfid.PICC_IsNewCardPresent()) rfid.PICC_IsNewCardPresent();
  rfid.PICC_ReadCardSerial();
  key.keyByte[0] = 1;
  result("key ", rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 7, &key, &rfid.uid));`),
      [NANO],
    );
    hold(rig, 1);
    await rig.until('end');
    expect(lines(rig)).toEqual([
      'closed A MIFARE PICC responded with NAK.',
      'auth Success.',
      'set Success.',
      'add Success.',
      'keep Success.',
      'take Success.',
      'keep Success.',
      '125',
      '75',
      'sector A MIFARE PICC responded with NAK.',
      'key Timeout in communication.',
      'end',
    ]);
  }, 60_000);

  it('goes by the keys and what they may do that are in a sector’s last block', async () => {
    const rig = await onNano(
      EACH(`
  byte data[18]; byte size = sizeof(data);
  byte last[16] = {1, 2, 3, 4, 5, 6, 0, 0, 0, 0, 6, 5, 4, 3, 2, 1};
  // Key A reads block 4, and only key B writes it.
  rfid.MIFARE_SetAccessBits(&last[6], 0, 4, 0, 3);
  result("auth ", rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 7, &key, &rfid.uid));
  result("lock ", rfid.MIFARE_Write(7, last, 16));
  MFRC522::MIFARE_Key a = {{1, 2, 3, 4, 5, 6}}, b = {{6, 5, 4, 3, 2, 1}};
  result("a ", rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 7, &a, &rfid.uid));
  result("read ", rfid.MIFARE_Read(5, data, &size));
  size = sizeof(data);
  result("last ", rfid.MIFARE_Read(7, data, &size));
  Serial.print(data[0]); Serial.print(' '); Serial.print(data[7], HEX); Serial.print(' '); Serial.println(data[10]);
  result("b ", rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_B, 7, &b, &rfid.uid));
  result("write ", rfid.MIFARE_Write(5, last, 16));
  result("a ", rfid.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 7, &a, &rfid.uid));
  result("write ", rfid.MIFARE_Write(5, last, 16));`),
      [NANO],
    );
    hold(rig, 1);
    await rig.until('end');
    expect(lines(rig)).toEqual([
      'auth Success.',
      'lock Success.',
      'a Success.',
      'read Success.',
      'last Success.',
      '0 27 0',
      'b Success.',
      'write Success.',
      'a Success.',
      'write A MIFARE PICC responded with NAK.',
      'end',
    ]);
  }, 60_000);

  it('prints all of a card, as the well-known sketch does', async () => {
    const rig = await onNano(EACH('rfid.PICC_DumpToSerial(&rfid.uid);'), [NANO]);
    hold(rig, 1);
    await rig.until('end', 4);
    const said = lines(rig);
    expect(said.slice(0, 3)).toEqual(['Card UID: 5A 1C 9E 33', 'Card SAK: 08', 'PICC type: MIFARE 1KB']);
    expect(said.slice(4)).toHaveLength(66);
    expect(said[4]).toBe('  15     63   00 00 00 00  00 00 FF 07  80 69 FF FF  FF FF FF FF  [ 0 0 1 ] ');
    expect(said[67]).toBe('          0   5A 1C 9E 33  EB 08 04 00  62 63 64 65  66 67 68 69  [ 0 0 0 ] ');
  }, 60_000);

  it('says so when it isn’t there, and when it has 5 V', async () => {
    const off = await onNano(example('arduino/sketches/RFID reader.ino'), [
      { ...NANO, to: { ...NANO.to, MISO: 'GND' } },
    ]);
    off.run(0.3);
    expect(lines(off)[1]).toMatch(/^WARNING: Communication failure/);
    const high = await onNano(example('arduino/sketches/RFID reader.ino'), [
      { ...NANO, to: { ...NANO.to, '3.3V': '5V' } },
    ]);
    high.run(0.1);
    expect(problems(high).join()).toMatch(/5\.0 V.*3\.6 V/);
  }, 60_000);

  it('works the same with its wires followed one by one, for somebody looking at them', async () => {
    const rig = await onNano(example('arduino/sketches/RFID reader.ino'), [NANO]);
    rig.sim.lookAt(rig.doc.parts.find((p) => p.def === ID)!.pins.slice(6, 7));
    hold(rig, 1).run(0.25);
    expect(lines(rig)).toEqual(['Firmware Version: 0x92 = v2.0', '5A 1C 9E 33 Open']);
  }, 60_000);
});

describe('an RFID reader on a Pico', () => {
  it('tells the card from the fob', async () => {
    const rig = onPico(example('pico/programs/RFID reader.py'), [PICO]);
    await rig.until('Ready', 6);
    hold(rig, 1).run(0.4);
    hold(rig, 0).run(0.15);
    hold(rig, 2).run(0.4);
    expect(lines(rig).slice(-2)).toEqual(['5A 1C 9E 33 Open', 'B7 42 0D 91 Not known']);
    expect(problems(rig)).toEqual([]);
  }, 60_000);

  it('writes a block and reads it back', async () => {
    const rig = onPico(
      `from mfrc522 import MFRC522
r = MFRC522(sck=2, mosi=3, miso=4, rst=6, cs=5)
while r.request(r.REQIDL)[0] != r.OK:
    pass
stat, uid = r.SelectTagSN()
print(r.tohexstring(uid), r.authKeys(uid, 8, [255] * 6))
print(r.write(8, b"0123456789abcdef"))
print(bytes(r.read(8)[1]), r.read(12)[0])
`,
      [{ ...PICO, around: { held: 1 } }],
    );
    await rig.until("f'", 6);
    rig.run(0.05);
    expect(rig.serial).toContain("[0x5A, 0x1C, 0x9E, 0x33] 0\r\n0\r\nb'0123456789abcdef' 2\r\n");
  }, 60_000);
});
