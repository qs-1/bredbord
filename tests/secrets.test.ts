import { describe, expect, it } from 'vitest';
import { EXAMPLES as SKETCHES } from '../src/code/arduino/examples';
import { EXAMPLES as ESP32 } from '../src/code/esp32/examples';
import { EXAMPLES } from '../src/app/example';
import { aboutSecrets, secretIn, secretsIn } from '../src/app/secrets';
import { ESP32_WIFI } from '../src/engine/sim/esp32/core';

describe('a password or a key in a program', () => {
  it.each([
    ['password = "hunter2hunter2"', 'password'],
    ["PASSWORD = 'correct horse battery'", 'password'],
    ['const char* password = "tr0ub4dor&3";', 'password'],
    ['char pass[] = "k33pthisout";', 'password'],
    ['#define WIFI_PASS "s3cretwifi"', 'password'],
    ['String wifiPassword="Sommer2024!";', 'password'],
    ["wlan.connect('HomeNet', 'blue-kettle-42')", 'password'],
    ['WiFi.begin("HomeNet", "blue-kettle-42");', 'password'],
    ["ap.config(essid='mine', password='blue-kettle-42')", 'password'],
    ['# password = "hunter2hunter2"', 'password'],
    ['{"password": "hunter2hunter2"}', 'password'],
    ['API_KEY = "4f9d1c2ab37e4f9d1c2ab37e"', 'key'],
    ['apiKey: "4f9d1c2ab37e4f9d1c2ab37e"', 'key'],
    ['String token = "eyJhbGciOiJIUzI1NiJ9";', 'key'],
    ['unsigned long x; const char *writeAPIKey = "Q2W4E6R8T0Y1U3I5";', 'key'],
    [`url = "https://api.telegram.org/bot${'1234567890'}:${'AbCdEfGhIjKlMnOpQrStUvWxYz012345678'}/x"`, 'key'],
    [`k = b"AIza${'Sy'.padEnd(35, 'x1_-')}"`, 'key'],
  ])('%s', (line, what) => expect(secretIn(line)).toBe(what));

  it.each([
    'password = "YOUR_PASSWORD"',
    'const char* password = "your wifi password";',
    'password = "password"',
    'password = "********"',
    'WiFi.begin("ssid", "enter-password-here")',
    'wlan.connect(ssid, password)',
    'password = ""',
    `wlan.connect('${ESP32_WIFI.ssid}', '${ESP32_WIFI.password}')`,
    'compass = "north by north west"',
    'bypass_label = "bypass the filter"',
    'key = "keyboard interrupt"',
    'print("password: ", tries)',
    'lcd.print("Enter password:");',
    'Serial.begin(115200); Serial.print("connected to it", 10);',
    'token = "a b c d e f g h i j"',
    'monkey = "abcdefghijklmnop"',
  ])('not in: %s', (line) => expect(secretIn(line)).toBeNull());

  it('is found by its part and line, as typed or as it is on the part', () => {
    const code = 'import network\npassword = "hunter2hunter2"\n';
    const parts = [
      { id: 'p1', def: 'resistor' },
      { id: 'p2', def: 'esp32', source: code },
      { id: 'p3', def: 'pico', source: 'pass', data: btoa(`\n${code}`) },
      { id: 'p4', def: 'AT28C256', data: btoa(String.fromCharCode(...Array.from({ length: 256 }, (_, i) => i))) },
    ];
    const found = secretsIn({ parts });
    expect(found).toEqual([
      { part: 'p2', def: 'esp32', line: 2, what: 'password' },
      { part: 'p3', def: 'pico', line: 3, what: 'password' },
    ]);
    expect(aboutSecrets(found, (d) => d.toUpperCase())).toBe(
      'There seems to be a password on line 2 of the ESP32’s code and a password on line 3 of the PICO’s code. Whoever opens the circuit can read it.',
    );
    for (const odd of [null, {}, { parts: 3 }, { parts: [null, 4, { source: 7, data: '%%' }] }])
      expect(secretsIn(odd)).toEqual([]);
  });

  it('doesn’t take long to say so of a line made to be hard to read', () => {
    const from = performance.now();
    for (const hard of [
      ' '.repeat(200_000),
      'a'.repeat(200_000),
      'pass = '.repeat(30_000),
      `connect(${'"'.repeat(90_000)}`,
    ])
      secretIn(`password${hard}`);
    expect(performance.now() - from).toBeLessThan(500);
  });

  it('isn’t in any program that comes with Bredbord', async () => {
    for (const { title, source } of [...SKETCHES, ...ESP32])
      for (const line of source.split('\n')) expect([title, line, secretIn(line)]).toEqual([title, line, null]);
    for (const e of EXAMPLES) expect(secretsIn(await e.make())).toEqual([]);
  });
});
