import fs from 'fs';
import path from 'path';
import type { RowDataPacket } from 'mysql2';
import { getPool } from './connection.js';

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

export async function runMigrations(): Promise<void> {
  const pool = getPool();

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      filename   VARCHAR(255) NOT NULL UNIQUE,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT filename FROM schema_migrations ORDER BY filename',
  );
  const applied = new Set((rows as RowDataPacket[]).map((r) => r['filename'] as string));

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    if (applied.has(file)) continue;

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const statements = sql
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const stmt of statements) {
        await conn.execute(stmt);
      }
      await conn.execute('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
      await conn.commit();
      console.log(`[migrate] applied: ${file}`);
    } catch (err) {
      await conn.rollback();
      throw new Error(`Migration failed for ${file}: ${String(err)}`);
    } finally {
      conn.release();
    }
  }
}
