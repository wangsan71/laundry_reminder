import type { AppDatabase, RunResult } from "./types.js";

/** Minimal structural type for the D1 binding (avoids pulling workers-types globals). */
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = unknown>(): Promise<{ results: T[] }>;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1Like {
  prepare(sql: string): D1PreparedStatement;
}

export class D1Adapter implements AppDatabase {
  constructor(private readonly d1: D1Like) {}

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    const r = await this.d1.prepare(sql).bind(...params).run();
    return { changes: r.meta?.changes ?? 0 };
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const r = await this.d1.prepare(sql).bind(...params).all<T>();
    return r.results;
  }

  async get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const r = await this.d1.prepare(sql).bind(...params).first<T>();
    return r === null ? undefined : r;
  }
}
