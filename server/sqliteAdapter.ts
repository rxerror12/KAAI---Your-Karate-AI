import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export interface SqliteStatementLike {
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface SqliteDatabaseLike {
  pragma(sql: string): unknown;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementLike;
  transaction<T extends (...args: never[]) => unknown>(fn: T): T;
  close(): void;
}

export function openSqliteDatabase(dbPath: string): SqliteDatabaseLike {
  try {
    const BetterSqlite3 = require('better-sqlite3') as new (p: string) => SqliteDatabaseLike;
    return new BetterSqlite3(dbPath);
  } catch {
    // Fallback to Node.js built-in node:sqlite (zero C++ build tools needed on Windows/macOS/Linux)
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (p: string) => {
        exec(sql: string): void;
        close(): void;
        prepare(sql: string): {
          run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
          get(...params: unknown[]): unknown;
          all(...params: unknown[]): unknown[];
        };
      };
    };

    const nativeDb = new DatabaseSync(dbPath);

    return {
      pragma(sql: string) {
        const clean = sql.trim().replace(/^PRAGMA\s+/i, '');
        if (clean.includes('=')) {
          nativeDb.exec(`PRAGMA ${clean}`);
          return [];
        }
        return nativeDb.prepare(`PRAGMA ${clean}`).all();
      },
      exec(sql: string) {
        nativeDb.exec(sql);
      },
      prepare(sql: string): SqliteStatementLike {
        const stmt = nativeDb.prepare(sql);
        return {
          run: (...params: unknown[]) =>
            stmt.run(...params.map((p) => (p === undefined ? null : p))),
          get: (...params: unknown[]) =>
            stmt.get(...params.map((p) => (p === undefined ? null : p))),
          all: (...params: unknown[]) =>
            stmt.all(...params.map((p) => (p === undefined ? null : p))),
        };
      },
      transaction<T extends (...args: never[]) => unknown>(fn: T): T {
        return ((...args: never[]) => {
          nativeDb.exec('BEGIN');
          try {
            const result = fn(...args);
            nativeDb.exec('COMMIT');
            return result;
          } catch (err) {
            try {
              nativeDb.exec('ROLLBACK');
            } catch {
              // ignore rollback errors
            }
            throw err;
          }
        }) as T;
      },
      close() {
        nativeDb.close();
      },
    };
  }
}
