// What a terminal shows of the bytes a computer sends it: text, and the codes that move about the screen. Plenty of
// VT100 for programs that clear the screen and draw on it; the rest of its codes are read over.

/** Lines kept, with those that have gone off the top. */
const KEPT = 500;

export class Terminal {
  readonly columns = 80;
  readonly rows = 24;
  /** Every line there is, the oldest first. The last `rows` of them are the screen. */
  readonly lines: string[] = [''];
  /** Where the next letter goes: the line, as an index into `lines`, and the column. */
  row = 0;
  column = 0;
  /** Goes up whenever anything changes. */
  changes = 0;

  /** What has come of a code that isn't all here yet. */
  private code = '';
  /** The line that's the top of the screen. */
  private top = 0;

  write(bytes: Iterable<number>): void {
    for (const byte of bytes) this.put(byte & 0x7f);
  }

  clear(): void {
    this.lines.splice(0, this.lines.length, '');
    this.row = this.column = this.top = 0;
    this.code = '';
    this.changes++;
  }

  /** All of it, as text. */
  get text(): string {
    return this.lines.map((line) => line.trimEnd()).join('\n');
  }

  /** All of it with the cursor on it: which letter that's on, a space where there's nothing. */
  get screen(): { text: string; cursor: number } {
    const lines = this.lines.map((line) => line.trimEnd());
    let cursor = this.column;
    for (let i = 0; i < this.row; i++) cursor += lines[i].length + 1;
    lines[this.row] = lines[this.row].padEnd(this.column + 1);
    return { text: lines.join('\n'), cursor };
  }

  private put(byte: number): void {
    if (this.code) return this.escape(String.fromCharCode(byte));
    this.changes++;
    if (byte >= 32 && byte < 127) {
      if (this.column >= this.columns) {
        this.column = 0;
        this.down();
      }
      const line = this.lines[this.row].padEnd(this.column);
      this.lines[this.row] = line.slice(0, this.column) + String.fromCharCode(byte) + line.slice(this.column + 1);
      this.column++;
    } else if (byte === 27) this.code = '\x1b';
    else if (byte === 13) this.column = 0;
    else if (byte === 10) this.down();
    else if (byte === 8) this.column = Math.max(0, Math.min(this.column, this.columns) - 1);
    else if (byte === 9) this.column = Math.min(this.columns - 1, (this.column | 7) + 1);
    else if (byte === 12) this.erase(2);
  }

  private down(): void {
    this.row++;
    if (this.row === this.lines.length) this.lines.push('');
    if (this.row >= this.top + this.rows) this.top++;
    const over = this.lines.length - KEPT;
    if (over <= 0) return;
    this.lines.splice(0, over);
    this.row -= over;
    this.top -= over;
  }

  /** Moves to a row and column of the screen, both from 0. */
  private go(row: number, column: number): void {
    this.row = this.top + Math.max(0, Math.min(this.rows - 1, row));
    this.column = Math.max(0, Math.min(this.columns - 1, column));
    while (this.lines.length <= this.row) this.lines.push('');
  }

  private escape(letter: string): void {
    this.code += letter;
    if (this.code === '\x1b[' || /^\x1b\[[\d;?]*$/.test(this.code)) {
      if (this.code.length > 24) this.code = '';
      return;
    }
    const { code } = this;
    this.code = '';
    this.changes++;
    const found = /^\x1b\[([\d;]*)([A-Za-z])$/.exec(code);
    if (!found) return;
    const [one = 0, two = 0] = found[1].split(';').map(Number);
    const [row, column] = [this.row - this.top, Math.min(this.column, this.columns - 1)];
    switch (found[2]) {
      case 'H':
      case 'f':
        return this.go((one || 1) - 1, (two || 1) - 1);
      case 'A':
        return this.go(row - (one || 1), column);
      case 'B':
        return this.go(row + (one || 1), column);
      case 'C':
        return this.go(row, column + (one || 1));
      case 'D':
        return this.go(row, column - (one || 1));
      case 'J':
        return this.erase(one);
      case 'K':
        this.rub(this.row, one, column);
    }
  }

  /** Rubs out a line: from the column on (0), up to it (1) or all of it (2). */
  private rub(row: number, how: number, column: number): void {
    const line = this.lines[row];
    this.lines[row] =
      how === 0 ? line.slice(0, column) : how === 1 ? ' '.repeat(column + 1) + line.slice(column + 1) : '';
  }

  /** Clears the screen: from the cursor on (0), up to it (1) or all of it (2). A whole one goes up out of sight. */
  private erase(how: number): void {
    if (how === 2) {
      while (this.lines.length > 1 && !this.lines[this.lines.length - 1]) this.lines.pop();
      const used = this.lines.length > 1 || this.lines[0] ? this.lines.length : 0;
      while (this.lines.length <= used) this.lines.push('');
      this.top = this.row = used;
      this.column = 0;
      return;
    }
    const { row } = this;
    this.rub(row, how, this.column);
    if (how === 0) this.lines.length = row + 1;
    else for (let i = this.top; i < row; i++) this.lines[i] = '';
  }
}
