import type { Database } from 'sql.js';
import type { AmsDatabase } from '../electron/database';

// Test fixtures inspect the private SQL.js instance without exposing SQL over IPC.
export function queryTestDatabase(database: AmsDatabase, sql: string, params: string[] = []) {
  const raw = (database as unknown as { db: Database }).db;
  return raw.exec(sql, params).flatMap(result => result.values.map(values =>
    Object.fromEntries(result.columns.map((column, index) => [column, values[index]])),
  ));
}
