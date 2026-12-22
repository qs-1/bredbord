// Compiles sketches off the main thread. The compiler's files are fetched once, then kept by the browser.

import makeAs from './kit/as.mjs';
import makeCc1plus from './kit/cc1plus.mjs';
import makeLd from './kit/ld.mjs';
import kit from './kit/kit.json';
import { libraryFiles } from './libraries';
import { SKETCH, toCpp } from './sketch';
import { compile, type Compiled, type Tool, type Toolchain, type ToolName } from './toolchain';

export interface Ask {
  id: number;
  sketch: string;
  /** Where the compiler's files are served. */
  base: string;
}

export type Answer =
  /** How much of the compiler has come, 0–1. */
  { id: number; got: number } | { id: number; done: Compiled } | { id: number; failed: string };

const TOOLS = { cc1plus: makeCc1plus, as: makeAs, ld: makeLd };
const KEPT = 'arduino-compiler';

/** A file of the compiler, from the browser's store if it's been here before. */
async function get(url: string): Promise<Response> {
  // Only pages from a server have the store; the phone app's has to rely on the browser's own cache.
  const store = 'caches' in self ? await caches.open(KEPT).catch(() => null) : null;
  const kept = await store?.match(url);
  if (kept) return kept;
  const fresh = await fetch(url);
  if (!fresh.ok) throw new Error(`${fresh.status}`);
  if (store) {
    // An older compiler's files are no use any more.
    for (const old of await store.keys()) if (!old.url.includes(kit.version)) void store.delete(old);
    await store.put(url, fresh.clone()).catch(() => {});
  }
  return fresh;
}

async function load(base: string, progress: (got: number) => void): Promise<Toolchain> {
  const total = Object.values(kit.sizes).reduce((a, b) => a + b, 0);
  let got = 0;
  const unpacked = async (name: string): Promise<ArrayBuffer> => {
    const { body } = await get(`${base}${name}.gzip?${kit.version}`);
    const counted = body!.pipeThrough(
      new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
        transform(chunk, out) {
          got += chunk.length;
          progress(got / total);
          out.enqueue(chunk);
        },
      }),
    );
    return new Response(counted.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  };
  const tool = async (name: ToolName): Promise<WebAssembly.Module> =>
    WebAssembly.compile(await unpacked(`${name}.wasm`));
  const [cc1plus, as, ld, packed] = await Promise.all([tool('cc1plus'), tool('as'), tool('ld'), unpacked('files.bin')]);
  const modules = { cc1plus, as, ld };
  return {
    files: new Map([
      ...Object.entries(kit.files).map(([path, [at, size]]) => [path, new Uint8Array(packed, at, size)] as const),
      ...libraryFiles(),
    ]),
    commands: kit.commands,
    start: (name, print) =>
      TOOLS[name]({
        print,
        printErr: print,
        instantiateWasm(imports: WebAssembly.Imports, ready: (i: WebAssembly.Instance) => void) {
          void WebAssembly.instantiate(modules[name], imports).then(ready);
          return {};
        },
      }) as Promise<Tool>,
  };
}

let chain: Promise<Toolchain> | null = null;

self.onmessage = async ({ data: { id, sketch, base } }: MessageEvent<Ask>) => {
  const answer = (a: Answer): void => self.postMessage(a);
  try {
    chain ??= load(base, (got) => answer({ id, got }));
    const done = await compile(await chain, toCpp(sketch));
    // What's wrong in the declarations added is wrong in the sketch too, and said there.
    const inSketch = done.diagnostics.filter((d) => d.file === SKETCH);
    answer({ id, done: { ...done, diagnostics: inSketch.length ? inSketch : done.diagnostics } });
  } catch (err) {
    chain = null;
    answer({ id, failed: err instanceof Error ? err.message : String(err) });
  }
};
