// Runs a Pico firmware on the WASM core without the app, prints its serial
// output and speed, and saves the ST7735 picture as a PNG.
//   node scripts/pico-headless.mjs --uf2 fw.uf2 [--whx doom1.whx] [--seconds 5] [--png out.png]
//        [--wav out.wav] [--live] [--hz 0] [--keys "500:enter,1500:up"]   (key times in simulated ms)
// --live moves the chip's timer along with the wall clock, as the app does when the cores can't keep up.
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : def;
};
const uf2Path = arg('uf2');
const whxPath = arg('whx');
const seconds = Number(arg('seconds', '5'));
const pngPath = arg('png', 'pico-screen.png');
const hz = Number(arg('hz', '0'));
const wasm = readFileSync(new URL('../src/engine/sim/pico/rp2040.wasm', import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const x = instance.exports;
const jit = process.argv.includes('--no-jit')
  ? null
  : (await import('../src/engine/sim/pico/jit.mjs')).createJit(instance);
const mem = () => new Uint8Array(x.memory.buffer);

const flashPtr = x.rp_flash();
mem().fill(0xff, flashPtr, flashPtr + x.rp_flash_size());
const uf2 = readFileSync(uf2Path);
for (let o = 0; o + 512 <= uf2.length; o += 512) {
  const dv = new DataView(uf2.buffer, uf2.byteOffset + o, 512);
  if (dv.getUint32(0, true) !== 0x0a324655 || dv.getUint32(4, true) !== 0x9e5d5157) continue;
  const addr = dv.getUint32(12, true),
    size = dv.getUint32(16, true);
  if (addr >= 0x10000000 && addr < 0x10200000)
    mem().set(uf2.subarray(o + 32, o + 32 + size), flashPtr + addr - 0x10000000);
}
if (whxPath) mem().set(readFileSync(whxPath), flashPtr + 0x40000);

x.rp_reset();
// The panel on GP18 SCL, GP19 SDA, GP16 DC, GP17 CS, GP20 RES; the amplifier on GP26 DIN, GP27 BCLK, GP28 LRC.
x.rp_lcd_attach(18, 19, 16, 17, 20);
x.rp_i2s_attach(26, 27, 28);
if (process.argv.includes('--trace')) x.rp_trace(1);
const wi = process.argv.indexOf('--watch');
if (wi > 0) x.rp_watch(parseInt(process.argv[wi + 1], 16));
if (hz) x.rp_set_hz(hz);

// Doom's serial keyboard: 26, 0|1 (down|up), SDL scancode
const SC = { enter: 40, esc: 41, up: 82, down: 81, left: 80, right: 79, ctrl: 224, space: 44, y: 28 };
const keys = (arg('keys', '') || '')
  .split(',')
  .filter(Boolean)
  .map((s) => {
    const [t, k] = s.split(':');
    return { t: Number(t), k, done: false };
  });

let out = '';
const flushUart = () => {
  const n = x.rp_uart_tx_len(0);
  if (!n) return;
  const s = Buffer.from(mem().subarray(x.rp_uart_tx(0), x.rp_uart_tx(0) + n)).toString('latin1');
  x.rp_uart_tx_clear(0);
  out += s;
  process.stdout.write(s.replace(/[^\n\r\t\x20-\x7e]/g, '.'));
};

const sound = [];
let soundRead = 0;
const readSound = () => {
  const n = x.rp_i2s_count() >>> 0,
    cap = x.rp_i2s_cap();
  const ring = new Uint32Array(x.memory.buffer, x.rp_i2s_buf(), cap);
  if (n - soundRead > cap) soundRead = n - cap;
  for (; soundRead < n; soundRead++) sound.push(ring[soundRead % cap]);
};

const profAt = Number(arg('prof', -1));
let profStarted = false,
  profW0 = 0,
  profT0 = 0,
  profWall0 = 0;
const t0 = performance.now();
const live = process.argv.includes('--live');
const chunk = live ? 500_000 : 2_000_000;
let simUs = 0;
while (simUs < seconds * 1e6) {
  x.rp_run(chunk);
  if (jit) jit.pump();
  flushUart();
  readSound();
  if (live) {
    const wallUs = (performance.now() - t0) * 1000;
    const behind = wallUs - (x.rp_timer_us_lo() >>> 0);
    if (behind > 0) x.rp_timer_skew(Math.floor(behind));
    simUs = wallUs;
  } else simUs = (x.rp_time_us_hi() >>> 0) * 2 ** 32 + (x.rp_time_us_lo() >>> 0);
  for (const key of keys) {
    if (key.done || key.k.startsWith('__up') || simUs / 1000 < key.t) continue;
    key.done = true;
    const code = SC[key.k];
    for (const b of [26, 0, code]) x.rp_uart_rx(0, b);
    const upAt = key.t + 150;
    keys.push({ t: upAt, k: '__up' + code, done: false });
  }
  for (const key of keys) {
    if (key.k.startsWith('__up') && !key.done && simUs / 1000 >= key.t) {
      key.done = true;
      for (const b of [26, 1, Number(key.k.slice(4))]) x.rp_uart_rx(0, b);
    }
  }
  if (profAt >= 0 && !profStarted && simUs / 1000 >= profAt) {
    profStarted = true;
    x.rp_prof(1);
    profW0 = x.rp_lcd_writes();
    profT0 = simUs;
    profWall0 = performance.now();
  }
  const st0 = x.rp_core_state(0) & 0xff,
    st1 = x.rp_core_state(1) & 0xff;
  if (st0 === 4 && (st1 === 4 || st1 === 3)) break;
}
const wall = (performance.now() - t0) / 1000;
if (jit)
  console.log(
    `jit: ${jit.stats.blocks} blocks in ${jit.stats.modules} modules, ${jit.stats.ms.toFixed(0)} ms compiling, ${jit.stats.failed} refused, ${x.rp_code_inval_count()} code-page invalidations`,
  );
if (jit) {
  const h = new Uint32Array(x.memory.buffer, x.rp_code_inval_hist(), 1057);
  const top = [...h]
    .map((v, i) => [v, i])
    .filter((e) => e[0])
    .sort((a, b) => b[0] - a[0])
    .slice(0, 6);
  console.log('hot invalidated pages:', top.map(([v, i]) => `${(0x20000000 + i * 256).toString(16)}:${v}`).join(' '));
}
const instr = (x.rp_instr_hi() >>> 0) * 2 ** 32 + (x.rp_instr_lo() >>> 0);
console.log('\n---');
console.log(
  `sim ${(simUs / 1e6).toFixed(3)} s in ${wall.toFixed(2)} s wall: ${(simUs / 1e6 / wall).toFixed(3)}x real time`,
);
console.log(
  `${(instr / 1e6).toFixed(1)} M instructions, ${(instr / 1e6 / wall).toFixed(1)} MIPS, clk_sys ${x.rp_clk_sys() / 1e6} MHz`,
);
for (const i of [0, 1]) {
  const st = x.rp_core_state(i);
  console.log(
    `core${i}: state ${st & 0xff} halt ${((st >> 8) & 0xffff).toString(16)} ipsr ${st >>> 24} pc ${x.rp_core_pc(i).toString(16)} sp ${x.rp_core_reg(i, 13).toString(16)} lr ${x.rp_core_reg(i, 14).toString(16)}`,
  );
}
console.log(
  `unmapped accesses: ${x.rp_bad_count()} (last ${x.rp_bad_addr().toString(16)} from pc ${x.rp_bad_pc().toString(16)})`,
);
console.log(
  `first bad: addr ${x.rp_first_bad(0).toString(16)} pc ${x.rp_first_bad(1).toString(16)} lr ${x.rp_first_bad(2).toString(16)} core ${x.rp_first_bad(3)} at ${x.rp_first_bad(4)}k cycles`,
);
if (wi > 0) {
  const n = x.rp_watch_n();
  console.log(`watch hits ${n}`);
  for (let i = Math.max(0, n - 64); i < n; i++)
    console.log([0, 1, 2, 3, 4, 5, 6, 7].map((k) => x.rp_watch_get(i, k).toString(16)).join(' '));
}
if (process.argv.includes('--trace'))
  for (let i = 0; i < 64; i++)
    console.log(
      x.rp_trace_get(i, -1).toString(16),
      [0, 1, 2, 3].map((k) => x.rp_trace_get(i, k).toString(16)).join(' '),
    );
console.log(`lcd: ${x.rp_lcd_writes()} pixel writes, status ${x.rp_lcd_status().toString(16)}`);

const hzOut = x.rp_i2s_hz();
console.log(`i2s: ${sound.length} frames at ${hzOut} Hz (${(sound.length / (hzOut || 1)).toFixed(2)} s)`);
if (arg('wav') && sound.length) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + sound.length * 4, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(2, 22);
  head.writeUInt32LE(hzOut, 24);
  head.writeUInt32LE(hzOut * 4, 28);
  head.writeUInt16LE(4, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(sound.length * 4, 40);
  writeFileSync(arg('wav'), Buffer.concat([head, Buffer.from(Uint32Array.from(sound).buffer)]));
}

// PNG of the panel turned to landscape (160 x 128)
const W = 160,
  H = 128;
const fb = new Uint16Array(x.memory.buffer, x.rp_lcd_fb(), 128 * 160);
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 3 + 1)] = 0;
  for (let xx = 0; xx < W; xx++) {
    const v = fb[(W - 1 - xx) * 128 + y];
    const o = y * (W * 3 + 1) + 1 + xx * 3;
    raw[o] = (((v >> 11) & 31) * 255) / 31;
    raw[o + 1] = (((v >> 5) & 63) * 255) / 63;
    raw[o + 2] = ((v & 31) * 255) / 31;
  }
}
const crc = (buf) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
};
const chunkPng = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
writeFileSync(
  pngPath,
  Buffer.concat([
    Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]),
    chunkPng('IHDR', ihdr),
    chunkPng('IDAT', deflateSync(raw)),
    chunkPng('IEND', Buffer.alloc(0)),
  ]),
);
console.log('saved', pngPath);

if (profStarted) {
  const fps = (x.rp_lcd_writes() - profW0) / (160 * 128) / ((simUs - profT0) / 1e6);
  const ratio = (simUs - profT0) / 1e6 / ((performance.now() - profWall0) / 1000);
  console.log(
    `since --prof: ${ratio.toFixed(3)}x real time; device draws ${fps.toFixed(1)} fps at full speed, so ~${(fps * Math.min(1, ratio)).toFixed(1)} fps here with the clock following wall time`,
  );
  const n = Math.min(x.rp_prof_n(), 65536);
  const buf = new Uint32Array(x.memory.buffer, x.rp_prof_buf(), n);
  const dis = arg('dis', '');
  const syms = [];
  if (dis)
    for (const m of (await import('node:fs')).readFileSync(dis, 'utf8').matchAll(/^([0-9a-f]{8}) <([^>]+)>:/gm))
      syms.push([parseInt(m[1], 16), m[2]]);
  syms.sort((a, b) => a[0] - b[0]);
  const name = (pc) => {
    let lo = 0,
      hi = syms.length - 1,
      best = '?';
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (syms[mid][0] <= pc) {
        best = syms[mid][1];
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return best;
  };
  for (const core of [0, 1]) {
    const h = new Map();
    let tot = 0;
    for (let i = core; i < n; i += 2) {
      const pc = buf[i] & ~1;
      const k = pc ? name(pc) : '(asleep)';
      h.set(k, (h.get(k) || 0) + 1);
      tot++;
    }
    console.log(`core${core} profile:`);
    for (const [k, v] of [...h].sort((a, b) => b[1] - a[1]).slice(0, 12))
      console.log(`  ${((100 * v) / tot).toFixed(1).padStart(5)}% ${k}`);
  }
}
