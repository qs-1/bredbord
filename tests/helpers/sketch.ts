// Compiles sketches with the app's own compiler, so tests run what a person would write.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import kit from '../../src/code/arduino/kit/kit.json';
import { libraryFiles } from '../../src/code/arduino/libraries';
import { forBoard, toCpp, type SketchBoard } from '../../src/code/arduino/sketch';
import { compile, type Compiled, type Tool, type Toolchain } from '../../src/code/arduino/toolchain';
import { encodeBytes } from '../../src/engine/sim/simulator';

const unpacked = (name: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(gunzipSync(readFileSync(new URL(`../../public/arduino/${name}.gzip`, import.meta.url))));

let chain: Toolchain | null = null;

export function compileSketch(sketch: string, board: SketchBoard = 'NANO'): Promise<Compiled> {
  if (!chain) {
    const packed = unpacked('files.bin');
    const wasm = Object.fromEntries(Object.keys(kit.commands).map((t) => [t, unpacked(`${t}.wasm`)]));
    chain = {
      commands: kit.commands,
      files: new Map([
        ...Object.entries(kit.files).map(([path, [at, size]]) => [path, packed.subarray(at, at + size)] as const),
        ...libraryFiles(),
      ]),
      async start(tool, print) {
        const { default: make } = (await import(`../../src/code/arduino/kit/${tool}.mjs`)) as {
          default: (options: object) => Promise<Tool>;
        };
        return make({ print, printErr: print, wasmBinary: wasm[tool] });
      },
    };
  }
  return compile(forBoard(chain, board), toCpp(sketch));
}

/**
 * Compiled sketches are kept between runs, by everything that goes into them: compiling takes far longer than
 * running most of them does.
 */
const KEPT = '.cache/sketches';
let kitHash = '';
function keyOf(sketch: string): string {
  if (!kitHash) {
    const hash = createHash('sha256').update(JSON.stringify(kit));
    for (const [path, bytes] of libraryFiles()) hash.update(path).update(bytes);
    // By what's in them: their times are new in every checkout.
    for (const name of ['files.bin', ...Object.keys(kit.commands).map((t) => `${t}.wasm`)])
      hash.update(readFileSync(new URL(`../../public/arduino/${name}.gzip`, import.meta.url)));
    for (const name of ['toolchain.ts', ...Object.keys(kit.commands).map((t) => `kit/${t}.mjs`)])
      hash.update(readFileSync(new URL(`../../src/code/arduino/${name}`, import.meta.url)));
    kitHash = hash.digest('hex');
  }
  return createHash('sha256').update(kitHash).update(toCpp(sketch)).digest('hex');
}

/** A sketch as a Nano holds it. It throws unless it compiles without a word against it. */
export async function firmware(sketch: string): Promise<string> {
  const file = `${KEPT}/${keyOf(sketch)}`;
  try {
    return readFileSync(file, 'utf8');
  } catch {
    // Not compiled before.
  }
  const { image, diagnostics } = await compileSketch(sketch);
  if (!image || diagnostics.length) throw new Error(JSON.stringify(diagnostics));
  const bytes = encodeBytes(image);
  mkdirSync(KEPT, { recursive: true });
  // Whole or not at all: other test files are looking here too.
  const part = `${file}.${process.pid}`;
  writeFileSync(part, bytes);
  renameSync(part, file);
  return bytes;
}
