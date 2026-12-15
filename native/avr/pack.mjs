// The last stage of build.sh: compiles Arduino's core and libraries, gathers the headers, checks the browser's
// compiler against the ordinary one, and writes what the app fetches to <work>/out.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { compile } from '../../src/code/arduino/toolchain.ts';

const work = process.argv[2];
const out = join(work, 'out');
const tmp = join(work, 'pack');
for (const dir of [out, tmp]) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}
const native = join(work, 'native');
const source = (name) =>
  join(
    work,
    'src',
    readdirSync(join(work, 'src')).find((d) => d.startsWith(`${name}-`)),
  );
const sh = (cmd, args) => execFileSync(cmd, args, { cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const walk = (dir) =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));

// ---- What's compiled in: an Arduino Nano's core, and the libraries that come with the Arduino IDE or go
// with parts on the desk.
const avrCore = source('ArduinoCore-avr');
const variants = join(avrCore, 'variants');
const includes = [
  ['core', join(avrCore, 'cores', 'arduino')],
  ['variants/eightanaloginputs', join(variants, 'eightanaloginputs')],
  ...['EEPROM', 'SPI', 'SoftwareSerial', 'Wire'].map((l) => [`libraries/${l}`, join(avrCore, 'libraries', l, 'src')]),
  ...['Servo', 'LiquidCrystal', 'Stepper'].map((l) => {
    const dir = source(l);
    return [`libraries/${l}`, readdirSync(dir).includes('src') ? join(dir, 'src') : dir];
  }),
];
const MCU = '-mmcu=atmega328p';
// As Arduino's platform.txt has them for a Nano, without link-time optimisation.
const DEFINES = ['-DF_CPU=16000000L', '-DARDUINO=10819', '-DARDUINO_AVR_NANO', '-DARDUINO_ARCH_AVR'];
const FLAGS = ['-Os', '-ffunction-sections', '-fdata-sections'];
const CXX = ['-std=gnu++17', '-fpermissive', '-fno-exceptions', '-fno-threadsafe-statics', '-Wno-error=narrowing'];

const inc = includes.flatMap(([, dir]) => ['-I', dir]);
const objects = [];
for (const [name, dir] of includes)
  for (const file of walk(dir).filter(
    (f) => /\.(c|cpp|S)$/.test(f) && !/examples|extras|\/test/.test(relative(dir, f)),
  )) {
    const o = join(tmp, `${name}-${relative(dir, file)}`.replaceAll('/', '-') + '.o');
    const lang = file.endsWith('.cpp') ? CXX : file.endsWith('.S') ? ['-x', 'assembler-with-cpp'] : ['-std=gnu11'];
    sh(file.endsWith('.cpp') ? 'avr-g++' : 'avr-gcc', [
      MCU,
      ...DEFINES,
      ...FLAGS,
      ...lang,
      '-w',
      ...inc,
      '-c',
      file,
      '-o',
      o,
    ]);
    objects.push(o);
  }
sh('avr-strip', ['--strip-debug', ...objects]);
sh('avr-ar', ['rcsD', 'libarduino.a', ...objects]);

// ---- The files: headers under /gcc, /avr and /arduino; what the linker wants under /lib.
const files = new Map();
const add = (to, dir, keep = () => true) => {
  for (const f of walk(dir)) if (keep(relative(dir, f))) files.set(`${to}/${relative(dir, f)}`, readFileSync(f));
};
const gccLib = sh('avr-gcc', ['-print-file-name=include']).trim();
add('/gcc/include', gccLib);
// avr-libc has a header for every AVR there is; only this one's is wanted.
add('/avr/include', join(native, 'avr', 'include'), (f) => !/^avr\/io.+\.h$/.test(f) || f === 'avr/iom328p.h');
for (const [name, dir] of includes)
  add(`/arduino/${name}`, dir, (f) => /(\.h|\/?new)$/.test(f) && !/examples|extras/.test(f));
// The Nano's pins are written as the Uno's and two more, by a path beside its own folder.
add('/arduino/variants/standard', join(variants, 'standard'));
files.set('/lib/libarduino.a', readFileSync(join(tmp, 'libarduino.a')));
for (const f of ['libc.a', 'libm.a', 'libgcc.a', 'libatmega328p.a', 'crtatmega328p.o']) {
  const to = join(tmp, f);
  cpSync(sh('avr-gcc', [MCU, `-print-file-name=${f}`]).trim(), to);
  sh('avr-strip', ['--strip-debug', to]);
  files.set(`/lib/${f}`, readFileSync(to));
}
const scripts = walk(native).filter((f) => /ldscripts\/avr5\.x[a-z]*$/.test(f));
for (const f of scripts) files.set(`/lib/ldscripts/${f.split('/').pop()}`, readFileSync(f));

// ---- What avr-g++ tells each tool, asked of avr-g++ itself.
writeFileSync(join(tmp, 'sketch.cpp'), '');
const LINK = ['-Wl,--gc-sections', 'libarduino.a', '-lm'];
const asked = execFileSync(
  'sh',
  [
    '-c',
    '"$@" 2>&1',
    'sh',
    'avr-g++',
    '-###',
    MCU,
    ...DEFINES,
    ...FLAGS,
    ...CXX,
    'sketch.cpp',
    ...LINK,
    '-o',
    'sketch.elf',
  ],
  { cwd: tmp, encoding: 'utf8' },
);
const command = (tool) => {
  const line = asked
    .split('\n')
    .find((l) => l.startsWith(' ') && l.trim().split(' ')[0].replaceAll('"', '').endsWith(`/${tool}`));
  if (!line) throw new Error(`avr-g++ didn't say how it runs ${tool}:\n${asked}`);
  return [...line.trim().matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) => m[1] ?? m[2]).slice(1);
};
const place = (args) =>
  args.map((a) =>
    a
      .replace(/^\/tmp\/cc\w+\.(s|o)$/, '/sketch.$1')
      .replace(/^(sketch\.(cpp|elf))$/, '/$1')
      .replace(/^libarduino\.a$/, '/lib/libarduino.a')
      .replace(/^.*\/crtatmega328p\.o$/, '/lib/crtatmega328p.o'),
  );
// The linker looks for its script beside where it was installed, which in the browser is nowhere; it's told
// which one instead, the one the ordinary linker reads.
writeFileSync(join(tmp, 'empty.c'), 'int main(void) { return 0; }\n');
const verbose = execFileSync('avr-gcc', [MCU, 'empty.c', '-o', 'empty.elf', '-Wl,--verbose'], {
  cwd: tmp,
  encoding: 'utf8',
});
const script = /opened script file \S*?(ldscripts\/avr5\.x\w*)/.exec(verbose)?.[1];
if (!script || !files.has(`/lib/${script}`))
  throw new Error(`Which linker script avr-ld reads wasn't found:\n${verbose.slice(0, 2000)}`);
/** Without an option and what follows it. */
const without = (args, option) => args.filter((a, i) => a !== option && args[i - 1] !== option);
const commands = {
  cc1plus: [
    ...without(place(command('cc1plus')), '-dumpdir'),
    '-nostdinc',
    ...['/gcc/include', '/avr/include'].flatMap((d) => ['-isystem', d]),
    ...includes.flatMap(([name]) => ['-I', `/arduino/${name}`]),
    '-fdiagnostics-format=json',
  ],
  as: place(command('as')),
  ld: ['-L/lib', '-T', `/lib/${script}`, ...place(command('collect2').filter((a) => !a.startsWith('-L')))],
};
console.log(commands);

// ---- The check: the same sketches through both compilers must come out the same.
const chain = {
  files,
  commands,
  async start(tool, print) {
    const { default: make } = await import(join(work, 'wasm', `${tool}.mjs`));
    return make({ print, printErr: print, wasmBinary: readFileSync(join(work, 'wasm', `${tool}.wasm`)) });
  },
};
const SKETCHES = {
  blink: `void setup() { pinMode(13, OUTPUT); Serial.begin(9600); }
void loop() { digitalWrite(13, HIGH); delay(100); digitalWrite(13, LOW); delay(100); Serial.println(millis()); }`,
  libraries: `#include <Wire.h>
#include <SPI.h>
#include <EEPROM.h>
#include <LiquidCrystal.h>
#include <Servo.h>
#include <Stepper.h>
LiquidCrystal lcd(12, 11, 5, 4, 3, 2);
Servo servo;
Stepper stepper(200, 6, 7, 8, 10);
String text = "pi ";
const char hello[] PROGMEM = "hello";
void setup() { lcd.begin(16, 2); servo.attach(9); Wire.begin(); SPI.begin(); text += String(sin(0.5), 4);
  lcd.print(text); Serial.begin(115200); Serial.println(F("flash")); EEPROM.update(3, pgm_read_byte(hello)); }
void loop() { servo.write(map(analogRead(A7), 0, 1023, 0, 180)); stepper.step(1); Wire.beginTransmission(8);
  Wire.write(SPI.transfer(1)); Wire.endTransmission(); tone(8, 440, 10); }`,
  serial2: `#include <SoftwareSerial.h>
SoftwareSerial s(10, 11);
volatile int n;
void setup() { s.begin(4800); attachInterrupt(digitalPinToInterrupt(2), [] { n++; }, RISING); }
void loop() { if (s.available()) s.write(s.read()); if (pulseIn(7, HIGH) > 10) randomSeed(n); }`,
};
for (const [name, text] of Object.entries(SKETCHES)) {
  const cpp = `#include <Arduino.h>\n#line 1 "sketch.ino"\n${text}\n`;
  writeFileSync(join(tmp, 'sketch.cpp'), cpp);
  sh('avr-g++', [MCU, ...DEFINES, ...FLAGS, ...CXX, '-w', ...inc, 'sketch.cpp', ...LINK, '-o', 'sketch.elf']);
  sh('avr-objcopy', ['-O', 'binary', '-R', '.eeprom', 'sketch.elf', 'sketch.bin']);
  const want = readFileSync(join(tmp, 'sketch.bin'));
  const t0 = performance.now();
  const got = await compile(chain, cpp);
  if (!got.image) throw new Error(`${name} didn't compile:\n${JSON.stringify(got.diagnostics, null, 1)}`);
  if (Buffer.compare(Buffer.from(got.image), want)) throw new Error(`${name} came out different from avr-g++'s`);
  console.log(
    `${name}: ${want.length} bytes, the same as avr-g++'s; ${got.ram} of RAM, ${Math.round(performance.now() - t0)} ms`,
  );
}
const wrong = await compile(
  chain,
  '#include <Arduino.h>\n#line 1 "sketch.ino"\nvoid setup() {}\nvoid loop() { digitalWrit(1, 1); }\n',
  false,
);
const first = wrong.diagnostics[0];
if (first?.line !== 2 || first.file !== 'sketch.ino' || !/digitalWrite/.test(first.text))
  throw new Error(`A mistake wasn't reported as expected: ${JSON.stringify(wrong)}`);

// ---- Out: what the app is built with (kit/, the tools' JavaScript and an index) and what it fetches
// (arduino/, each file gzipped; the headers and libraries in one).
const kit = join(out, 'kit');
const served = join(out, 'arduino');
for (const dir of [kit, served]) mkdirSync(dir);
let at = 0;
const index = {};
for (const [path, data] of files) {
  index[path] = [at, data.length];
  at += data.length;
}
const packed = { 'files.bin': Buffer.concat([...files.values()]) };
for (const tool of Object.keys(commands)) {
  packed[`${tool}.wasm`] = readFileSync(join(work, 'wasm', `${tool}.wasm`));
  cpSync(join(work, 'wasm', `${tool}.mjs`), join(kit, `${tool}.mjs`));
}
const hash = createHash('sha256').update(JSON.stringify([commands, index]));
const sizes = {};
for (const [name, data] of Object.entries(packed)) {
  const zipped = gzipSync(data, { level: 9 });
  hash.update(data);
  sizes[name] = zipped.length;
  // Not .gz: servers take that as their own compression, and browsers would then undo it twice.
  writeFileSync(join(served, `${name}.gzip`), zipped);
  console.log(`${name}: ${(data.length / 1e3).toFixed(0)} KB, ${(zipped.length / 1e3).toFixed(0)} KB zipped`);
}
writeFileSync(
  join(kit, 'kit.json'),
  JSON.stringify({ version: hash.digest('hex').slice(0, 12), sizes, commands, files: index }),
);
// A tool that reported a mistake (the check above) leaves its exit status behind; this went fine.
process.exitCode = 0;
