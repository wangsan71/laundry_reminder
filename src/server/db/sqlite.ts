import BetterSqlite3 from "better-sqlite3";
import type { Database } from "better-sqlite3";
import type { AppDatabase, RunResult } from "./types.js";

export class SqliteAdapter implements AppDatabase {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
  }

  static open(file: string): SqliteAdapter {
    return new SqliteAdapter(new BetterSqlite3(file));
  }

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    const r = this.db.prepare(sql).run(...params);
    return { changes: r.changes };
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }

  async get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const row = this.db.prepare(sql).get(...params);
    return row === undefined ? undefined : (row as T);
  }
}

/** Apply all migrations/*.sql not yet recorded in _migrations. */
export function ensureMigrations(db: Database, files: { name: string; sql: string }[]): void {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )`);
  const applied = new Set(
    db.prepare("SELECT name FROM _migrations").all().map((r) => (r as { name: string }).name),
  );
  for (const f of files) {
    if (applied.has(f.name)) continue;
    db.exec(f.sql);
    db.prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)").run(f.name, Math.floor(Date.now() / 1000));
  }
}
