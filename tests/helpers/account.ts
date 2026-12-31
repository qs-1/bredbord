// An account in memory, for the tests of keeping circuits in step: the few supabase-js calls sync.ts
// makes, answered from a list of rows, and a localStorage with a limit to what it holds.

/** localStorage, full once its keys and values pass `quota` characters, as browsers count it. */
export class FakeStorage {
  readonly items = new Map<string, string>();
  constructor(public quota = Infinity) {}

  get used(): number {
    let n = 0;
    for (const [k, v] of this.items) n += k.length + v.length;
    return n;
  }

  getItem(k: string): string | null {
    return this.items.get(k) ?? null;
  }

  setItem(k: string, v: string): void {
    const old = this.items.get(k);
    const after = this.used - (old === undefined ? 0 : k.length + old.length) + k.length + v.length;
    if (after > this.quota) throw new DOMException('full', 'QuotaExceededError');
    this.items.set(k, v);
  }

  removeItem(k: string): void {
    this.items.delete(k);
  }

  /** Fills it up, but for `left` characters. */
  fill(left: number): void {
    this.items.delete('fill');
    this.items.set('fill', 'x'.repeat(Math.max(0, this.quota - this.used - 'fill'.length - left)));
  }
}

export type Row = Record<string, unknown> & { id: string; doc: unknown; title: string; updated_at: string };

export class FakeAccount {
  rows: Row[] = [];
  private clock = 0;
  /** Runs while a circuit's document is on its way down: what the person does in that moment. */
  whileFetching: () => unknown = () => undefined;
  /** Whether the database won't have a circuit. */
  refuses: ((row: Record<string, unknown>) => boolean) | null = null;

  /** How many of the next circuits sent arrive without this browser hearing that they did. */
  unheard = 0;
  /** Whether nothing gets there at all. */
  offline = false;
  /** How many of the next documents asked for don't come. */
  unread = 0;
  /** How many of the next circuits to delete aren't. */
  undeleted = 0;
  /** What the person does between a circuit arriving in the account and this browser hearing of it, once. */
  onceSent: (() => unknown) | null = null;
  /** The same while the list of circuits is on its way down. */
  onceListing: (() => unknown) | null = null;
  /** Whether answers come back with nothing in them. */
  empty = false;

  /** A new updated_at, as the database gives a row whenever anything in it changes. */
  stamp(): string {
    return new Date(Date.UTC(2026, 11, 1) + ++this.clock * 1000).toISOString();
  }

  /** A circuit made on another device. */
  add(doc: unknown, row: Partial<Row> = {}): Row {
    const full = {
      id: `r${this.rows.length + 1}`,
      link_code: `code${this.rows.length + 1}`,
      owner: 'me',
      title: 'Mine',
      description: '',
      tags: [],
      parts: {},
      visibility: 'private',
      picture_path: null,
      picture_custom: false,
      remix_of: null,
      is_remix: false,
      created_at: this.stamp(),
      updated_at: this.stamp(),
      ...row,
      doc: structuredClone(doc),
    } as Row;
    this.rows.push(full);
    return full;
  }

  /** Someone likes it: the row changes and the circuit doesn't. */
  like(row: Row): void {
    row.updated_at = this.stamp();
  }

  /** Changed on another device. */
  change(row: Row, doc: unknown, more: Partial<Row> = {}): void {
    Object.assign(row, more, { doc: structuredClone(doc), updated_at: this.stamp() });
  }

  from(_table: string): Query {
    return new Query(this);
  }

  /** Whether the sign-in still holds. Without it the account answers with the public circuits only. */
  signedIn = true;
  auth = {
    getSession: async () => ({ data: { session: this.signedIn ? { user: { id: 'me' } } : null } }),
  };

  /** The pictures it has: what kind it was told each is, by name. */
  readonly pictures = new Map<string, string>();
  storage = {
    from: () => ({
      upload: async (name: string, file: Blob, { contentType }: { contentType: string }) => {
        if (file.type !== contentType) throw new Error(`A ${file.type} sent as a ${contentType}`);
        this.pictures.set(name, contentType);
        return { error: null };
      },
      remove: async (names: string[]) => {
        for (const n of names) this.pictures.delete(n);
        return {};
      },
    }),
  };
}

class Query {
  private op: 'select' | 'update' | 'insert' | 'delete' = 'select';
  private columns = '';
  private body: Record<string, unknown> = {};
  private readonly filters: [string, unknown][] = [];
  private one = false;

  constructor(private readonly account: FakeAccount) {}

  select(columns = '*'): this {
    this.columns = columns;
    return this;
  }
  update(body: Record<string, unknown>): this {
    this.op = 'update';
    this.body = body;
    return this;
  }
  insert(body: Record<string, unknown>): this {
    this.op = 'insert';
    this.body = body;
    return this;
  }
  delete(): this {
    this.op = 'delete';
    return this;
  }
  eq(column: string, value: unknown): this {
    this.filters.push([column, value]);
    return this;
  }
  single(): this {
    this.one = true;
    return this;
  }
  maybeSingle(): this {
    this.one = true;
    return this;
  }

  private async run(): Promise<{ data: unknown; error: { message: string } | null }> {
    const { account } = this;
    const failed = { data: null, error: { message: 'Failed to fetch' } };
    if (account.offline) return failed;
    if (this.op === 'delete' && account.undeleted > 0) return (account.undeleted--, failed);
    if (this.op === 'select' && this.columns === 'doc' && account.unread > 0) return (account.unread--, failed);
    const seen = account.signedIn ? account.rows : account.rows.filter((r) => r.visibility === 'public');
    if (this.op === 'insert' && account.refuses?.(this.body))
      return {
        data: null,
        error: { message: 'new row for relation "circuits" violates check constraint "circuits_doc_check"' },
      };
    const hit =
      this.op === 'insert'
        ? [account.add(this.body.doc, this.body as Partial<Row>)]
        : seen.filter((r) => this.filters.every(([k, v]) => r[k] === v));
    if (this.op === 'update')
      for (const r of hit) Object.assign(r, structuredClone(this.body), { updated_at: account.stamp() });
    if (this.op === 'delete') account.rows = account.rows.filter((r) => !hit.includes(r));
    if (this.body.doc && account.unheard > 0) {
      account.unheard--;
      return failed;
    }
    const now = this.body.doc ? 'onceSent' : this.columns.startsWith('id, link_code') ? 'onceListing' : null;
    const act = now && account[now];
    if (now) account[now] = null;
    await act?.();
    if (account.empty) return { data: null, error: null };
    const data = structuredClone(hit);
    if (this.op === 'select' && this.columns === 'doc') await account.whileFetching();
    return { data: this.one ? (data[0] ?? null) : data, error: null };
  }

  then<T>(ok: (r: { data: unknown; error: { message: string } | null }) => T, no?: (e: unknown) => T): Promise<T> {
    return this.run().then(ok, no);
  }
}
