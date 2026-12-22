// Compiles sketches with the app's own compiler, so tests run what a person would write.

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import kit from '../../src/code/arduino/kit/kit.json';
import { libraryFiles } from '../../src/code/arduino/libraries';
import { toCpp } from '../../src/code/arduino/sketch';
import { compile, type Compiled, type Tool, type Toolchain } from '../../src/code/arduino/toolchain';
import { encodeBytes } from '../../src/engine/sim/simulator';

const unpacked = (name: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(gunzipSync(readFileSync(new URL(`../../public/arduino/${name}.gzip`, import.meta.url))));

let chain: Toolchain | null = null;

export function compileSketch(sketch: string): Promise<Compiled> {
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
  return compile(chain, toCpp(sketch));
}

/** A sketch as a Nano holds it. */
export async function firmware(sketch: string): Promise<string> {
  const { image, diagnostics } = await compileSketch(sketch);
  if (!image) throw new Error(JSON.stringify(diagnostics));
  return encodeBytes(image);
}
