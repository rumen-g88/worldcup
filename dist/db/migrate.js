"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runMigrations = runMigrations;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const connection_js_1 = require("./connection.js");
const MIGRATIONS_DIR = path_1.default.join(__dirname, 'migrations');
async function runMigrations() {
    const pool = (0, connection_js_1.getPool)();
    await pool.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      filename   VARCHAR(255) NOT NULL UNIQUE,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
    const [rows] = await pool.execute('SELECT filename FROM schema_migrations ORDER BY filename');
    const applied = new Set(rows.map((r) => r['filename']));
    const files = fs_1.default
        .readdirSync(MIGRATIONS_DIR)
        .filter((f) => f.endsWith('.sql'))
        .sort();
    for (const file of files) {
        if (applied.has(file))
            continue;
        const sql = fs_1.default.readFileSync(path_1.default.join(MIGRATIONS_DIR, file), 'utf8');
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
        }
        catch (err) {
            await conn.rollback();
            throw new Error(`Migration failed for ${file}: ${String(err)}`);
        }
        finally {
            conn.release();
        }
    }
}
