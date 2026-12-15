// Runs the Arduino compiler: GCC's C++ compiler, assembler and linker for the ATmega328P, built to
// WebAssembly (native/avr). Each is a command-line program with files of its own in memory, so a build
// hands one's output to the next. No imports, as native/avr/pack.mjs runs it too, to check the compiler.

/** A tool as Emscripten builds it, ready to be run once. */
export interface Tool {
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: string | Uint8Array): void;
    readFile(path: string): Uint8Array;
    analyzePath(path: string): { exists: boolean };
  };
  callMain(args: string[]): number;
}

export type ToolName = 'cc1plus' | 'as' | 'ld';

export interface Toolchain {
  /** A fresh run of a tool; what it says goes to `print`, a line at a time. */
  start(tool: ToolName, print: (line: string) => void): Promise<Tool>;
  /** The headers and libraries, by where they go. */
  files: ReadonlyMap<string, Uint8Array>;
  /** What each tool is told, as avr-g++ itself would (native/avr/pack.mjs). */
  commands: Readonly<Record<ToolName, readonly string[]>>;
}

export interface Diagnostic {
  error: boolean;
  /** As it was given to the compiler, or '' when it isn't about a place. */
  file: string;
  /** Counted from 1; 0 when it isn't about a line. */
  line: number;
  text: string;
}

export interface Compiled {
  diagnostics: Diagnostic[];
  /** What goes in the flash, from address 0; null if it didn't compile. */
  image: Uint8Array | null;
  /** Bytes of RAM its variables take. */
  ram: number;
}

async function run(
  chain: Toolchain,
  tool: ToolName,
  inputs: ReadonlyMap<string, Uint8Array | string>,
  extra: readonly string[] = [],
): Promise<{ output: Uint8Array | null; said: string[] }> {
  const said: string[] = [];
  const t = await chain.start(tool, (line) => said.push(line));
  for (const files of [chain.files, inputs])
    for (const [path, data] of files) {
      // Headers are for the compiler and libraries for the linker.
      if (files === chain.files && (tool === 'as' || path.startsWith('/lib/') !== (tool === 'ld'))) continue;
      t.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')) || '/');
      t.FS.writeFile(path, data);
    }
  const args = [...chain.commands[tool], ...extra];
  let failed = false;
  try {
    failed = t.callMain(args) !== 0;
  } catch (err) {
    // Emscripten throws to leave a program that calls exit().
    const status = (err as { status?: number }).status;
    if (status === undefined) said.push(`${tool}: ${err instanceof Error ? err.message : String(err)}`);
    failed = status !== 0;
  }
  const out = args[args.indexOf('-o') + 1];
  return { output: !failed && t.FS.analyzePath(out).exists ? t.FS.readFile(out) : null, said };
}

interface GccMessage {
  kind: string;
  message: string;
  locations?: { caret?: { file: string; line: number } }[];
}

/** GCC's messages, which it gives as JSON over several lines, and anything else it says. */
function diagnosticsOf(said: readonly string[]): Diagnostic[] {
  const found: GccMessage[] = [];
  const other: string[] = [];
  let json: string[] = [];
  for (const line of said) {
    if (!json.length && !line.trimStart().startsWith('[')) {
      if (line.trim()) other.push(line.trim());
      continue;
    }
    json.push(line);
    try {
      found.push(...(JSON.parse(json.join('\n')) as GccMessage[]));
      json = [];
    } catch {
      // Not all of it yet.
    }
  }
  other.push(...json.map((l) => l.trim()).filter(Boolean));
  return [
    ...found
      .filter((m) => /error|warning/.test(m.kind))
      .map((m) => {
        const at = m.locations?.[0]?.caret;
        return { error: m.kind !== 'warning', file: at?.file ?? '', line: at?.line ?? 0, text: m.message };
      }),
    ...other.map((text) => ({ error: true, file: '', line: 0, text })),
  ];
}

/** What an ELF file puts in flash, and the RAM it sets aside. */
function readElf(elf: Uint8Array): { image: Uint8Array; ram: number } {
  const view = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  const headers = view.getUint32(28, true);
  const size = view.getUint16(42, true);
  const count = view.getUint16(44, true);
  // avr-ld's addresses: flash from 0, RAM from 0x800000, then the EEPROM and fuses.
  const RAM = 0x800000;
  const loads: { at: number; data: Uint8Array }[] = [];
  let ram = 0;
  for (let i = 0; i < count; i++) {
    const h = headers + i * size;
    const [type, offset, virtual, physical, inFile, inMemory] = [0, 4, 8, 12, 16, 20].map((o) =>
      view.getUint32(h + o, true),
    );
    if (type !== 1) continue;
    if (virtual >= RAM && virtual < RAM + 0x10000) ram += inMemory;
    if (physical < RAM && inFile) loads.push({ at: physical, data: elf.subarray(offset, offset + inFile) });
  }
  const image = new Uint8Array(Math.max(0, ...loads.map((l) => l.at + l.data.length))).fill(0xff);
  for (const l of loads) image.set(l.data, l.at);
  return { image, ram };
}

/** Compiles one C++ file. `link` false stops once it's been checked. */
export async function compile(chain: Toolchain, source: string, link = true): Promise<Compiled> {
  const checked = await run(chain, 'cc1plus', new Map([['/sketch.cpp', source]]), link ? [] : ['-fsyntax-only']);
  const diagnostics = diagnosticsOf(checked.said);
  const failed = { diagnostics, image: null, ram: 0 };
  if (!checked.output || diagnostics.some((d) => d.error)) return failed;
  const assembled = await run(chain, 'as', new Map([['/sketch.s', checked.output]]));
  diagnostics.push(...diagnosticsOf(assembled.said));
  if (!assembled.output) return failed;
  const linked = await run(chain, 'ld', new Map([['/sketch.o', assembled.output]]));
  if (!linked.output) {
    diagnostics.push(...diagnosticsOf(linked.said));
    return failed;
  }
  return { diagnostics, ...readElf(linked.output) };
}
