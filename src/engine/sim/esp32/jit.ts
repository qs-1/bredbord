// The other half of the ESP32 core's block compiler: the core writes a WebAssembly module for each piece of a program
// that runs a lot, and this puts it in the core's function table, where it's called from. Follows esp32sim's own
// (web/wasm/jit.mjs, MIT; see THIRD_PARTY_NOTICES.md).

export type Esp32Exports = Record<string, (...args: number[]) => number> & {
  memory: WebAssembly.Memory;
  __indirect_function_table: WebAssembly.Table;
};

/** What the core asks of the page: to compile a block, to let go of one, and to write a line in its log. */
export function esp32Imports(core: () => Esp32Exports, log: (line: string) => void): WebAssembly.Imports {
  const free: number[] = [];
  return {
    env: {
      host_log: (at: number, length: number) =>
        log(new TextDecoder().decode(new Uint8Array(core().memory.buffer, at, length))),
      host_jit_compile(at: number, length: number): number {
        const { memory, __indirect_function_table: table } = core();
        try {
          const block = new WebAssembly.Module(new Uint8Array(memory.buffer, at, length).slice());
          const { exports } = new WebAssembly.Instance(block, { env: { memory, table } });
          const slot = free.pop() ?? table.grow(1);
          table.set(slot, exports.run);
          return slot;
        } catch {
          // The core goes through that piece an instruction at a time instead.
          return 0;
        }
      },
      host_jit_release(slot: number): void {
        core().__indirect_function_table.set(slot, null);
        free.push(slot);
      },
    },
  };
}
