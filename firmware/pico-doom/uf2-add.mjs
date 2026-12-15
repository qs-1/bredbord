// Adds a file to a UF2 at a flash address, so one drop onto the Pico carries both:
// node uf2-add.mjs <program.uf2> <data file> <address> <out.uf2>
import { readFileSync, writeFileSync } from 'node:fs';

const [uf2Path, dataPath, addrText, outPath] = process.argv.slice(2);
if (!outPath) throw new Error('usage: node uf2-add.mjs <program.uf2> <data file> <address> <out.uf2>');
const program = readFileSync(uf2Path);
const data = readFileSync(dataPath);
const addr = Number(addrText);
const RP2040 = 0xe48bff56;

const blocks = [];
for (let i = 0; i < program.length; i += 512) {
  const b = Buffer.from(program.subarray(i, i + 512));
  const at = b.readUInt32LE(12);
  if (at + b.readUInt32LE(16) > addr)
    throw new Error(`the program reaches ${at.toString(16)}, past ${addr.toString(16)}`);
  blocks.push(b);
}
for (let off = 0; off < data.length; off += 256) {
  const b = Buffer.alloc(512);
  b.writeUInt32LE(0x0a324655, 0);
  b.writeUInt32LE(0x9e5d5157, 4);
  b.writeUInt32LE(0x2000, 8); // family ID present
  b.writeUInt32LE(addr + off, 12);
  b.writeUInt32LE(256, 16);
  b.writeUInt32LE(RP2040, 28);
  data.copy(b, 32, off, Math.min(off + 256, data.length));
  b.writeUInt32LE(0x0ab16f30, 508);
  blocks.push(b);
}
blocks.forEach((b, i) => {
  b.writeUInt32LE(i, 20);
  b.writeUInt32LE(blocks.length, 24);
});
writeFileSync(outPath, Buffer.concat(blocks));
console.log(`${outPath}: ${blocks.length} blocks`);
