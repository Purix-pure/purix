declare const db: { query(sql: string, params?: string[]): unknown[] };
export function findUser(name: string): unknown[] {
  return db.query("SELECT * FROM users WHERE name = ?", [name]);
}
