// Drivers a Pico's program can import besides what MicroPython has in it, for the parts on the desk. One that's
// imported is saved on the Pico beside main.py, as people do on a real one.

const found = import.meta.glob<string>('./*.py', { query: '?raw', import: 'default', eager: true });
const DRIVERS = new Map(Object.entries(found).map(([path, text]) => [/([^/]+)\.py$/.exec(path)![1], text]));

/** The modules a program imports, by name. */
function imports(code: string): string[] {
  const names: string[] = [];
  for (const [, from, plain] of code.matchAll(/^[ \t]*(?:from[ \t]+(\w+)[ \t]+import\b|import[ \t]+([^#;\r\n]+))/gm))
    names.push(...(from ? [from] : plain.split(',').map((name) => name.trim().split(/\s/)[0])));
  return names;
}

/** The drivers `code` needs and those they need themselves, by the file each goes in. */
export function driversFor(code: string): Map<string, string> {
  const files = new Map<string, string>();
  const look = (text: string): void => {
    for (const name of imports(text)) {
      const driver = DRIVERS.get(name);
      if (driver === undefined || files.has(`${name}.py`)) continue;
      files.set(`${name}.py`, driver);
      look(driver);
    }
  };
  look(code);
  return files;
}

export const driverNames = (): string[] => [...DRIVERS.keys()].sort();
