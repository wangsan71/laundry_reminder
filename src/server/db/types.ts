export interface RunResult {
  changes: number;
}

export interface AppDatabase {
  run(sql: string, params?: unknown[]): Promise<RunResult>;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
}
