// Where everything but the files is kept: one SQLite database inside a Durable Object. (The account's D1
// databases are all in use, and this needs nothing to be made before the first deploy.)
import { DurableObject } from 'cloudflare:workers';

// Each entry runs once, in order. Never change one that has been deployed: add another.
const MIGRATIONS = [`
-- A house project: a room, a repair, something being built.
CREATE TABLE projects (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  archived   INTEGER NOT NULL DEFAULT 0, -- 1: done with, kept out of the way
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One row per thing captured: a tape photo, a voice note, a written note, a link or a file.
CREATE TABLE notes (
  id           TEXT PRIMARY KEY,
  project_id   TEXT REFERENCES projects(id), -- NULL: not filed under a project yet
  kind         TEXT NOT NULL,                -- tape, voice, note, link or file
  title        TEXT NOT NULL DEFAULT '',     -- empty: the page makes one up from the rest
  body         TEXT NOT NULL DEFAULT '',     -- the owner's own words
  heard        TEXT NOT NULL DEFAULT '',     -- voice: what was said, written down by the model
  url          TEXT,                         -- link: where it points
  file         TEXT,                         -- R2 object key of the photo, recording or file
  file_type    TEXT,
  file_name    TEXT,                         -- file: the name it was uploaded with
  file_size    INTEGER,
  read_state   TEXT NOT NULL DEFAULT 'none', -- none (nothing to read), pending, ok, failed, or nothing (no measurement found)
  seen         TEXT NOT NULL DEFAULT '',     -- tape: what the model saw, and how sure it is
  measurements TEXT NOT NULL DEFAULT '[]',   -- JSON, see cleanMeasurements in public/measure.js
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX notes_project ON notes(project_id, created_at);
`];

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const { sql } = ctx.storage;
    sql.exec('CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY)');
    const done = sql.exec('SELECT COUNT(*) AS n FROM migrations').one().n;
    for (let i = done; i < MIGRATIONS.length; i++) {
      ctx.storage.transactionSync(() => { sql.exec(MIGRATIONS[i]); sql.exec('INSERT INTO migrations (id) VALUES (?)', i + 1); });
    }
  }

  // Runs [sql, params] pairs as one transaction and answers with the rows of each.
  query(statements) {
    return this.ctx.storage.transactionSync(() => statements.map(([sql, params]) => this.ctx.storage.sql.exec(sql, ...params).toArray()));
  }
}

// The same prepare, bind, first, all, run and batch that D1 has, so the Worker reads like any other.
export function database(env) {
  const store = env.STORE.get(env.STORE.idFromName('main'));
  const statement = (sql, params = []) => ({
    sql, params,
    bind: (...values) => statement(sql, values),
    all: async () => ({ results: (await store.query([[sql, params]]))[0] }),
    first: async () => (await store.query([[sql, params]]))[0][0] ?? null,
    run: async () => { await store.query([[sql, params]]); },
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (list) => (await store.query(list.map((s) => [s.sql, s.params]))).map((results) => ({ results })),
  };
}
