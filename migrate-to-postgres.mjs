import Database from 'better-sqlite3';
import pg from 'pg';
import { readdirSync } from 'node:fs';
import path from 'node:path';

const dir = import.meta.dirname;

const dbFile = readdirSync(dir).find((f) => f.endsWith('.db'));
if (!dbFile) {
  console.error('No SQLite .db file found to migrate from.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing from your .env file.');
  process.exit(1);
}

const sqlite = new Database(path.join(dir, dbFile), { readonly: true });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const q = (name) => `"${String(name).replaceAll('"', '""')}"`;

function pgType(col) {
  if (col.name === 'is_wnba') return 'BOOLEAN';
  const t = (col.type || '').toUpperCase();
  if (t.includes('INT')) return 'INTEGER';
  if (/REAL|FLOA|DOUB|NUMERIC|DECIMAL/.test(t)) return 'DOUBLE PRECISION';
  return 'TEXT';
}

const tables = sqlite
  .prepare(`SELECT name FROM sqlite_master
            WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
  .all()
  .map((t) => t.name);

console.log(`Migrating from ${dbFile}. Tables: ${tables.join(', ')}`);

const client = await pool.connect();
try {
  await client.query('BEGIN');

  for (const table of tables) {
    const cols = sqlite.prepare(`PRAGMA table_info(${q(table)})`).all();
    const names = cols.map((c) => c.name);
    const pkCols = cols.filter((c) => c.pk > 0);

    const defs = cols.map((c) => {
      const isPk = pkCols.length === 1 && c.pk === 1;
      return `${q(c.name)} ${pgType(c)}${isPk ? ' PRIMARY KEY' : ''}`;
    });

    await client.query(`DROP TABLE IF EXISTS ${q(table)} CASCADE`);
    await client.query(`CREATE TABLE ${q(table)} (${defs.join(', ')})`);

    const rows = sqlite.prepare(`SELECT * FROM ${q(table)}`).all();
    const chunkSize = Math.min(500, Math.max(1, Math.floor(60000 / names.length)));

    for (let i = 0; i < rows.length; i += chunkSize) {
      const params = [];
      const tuples = rows.slice(i, i + chunkSize).map((row) => {
        const marks = names.map((n) => {
          const v = row[n];
          if (v === null || v === undefined) params.push(null);
          else params.push(n === 'is_wnba' ? Boolean(v) : v);
          return `$${params.length}`;
        });
        return `(${marks.join(', ')})`;
      });
      await client.query(
        `INSERT INTO ${q(table)} (${names.map(q).join(', ')}) VALUES ${tuples.join(', ')}`,
        params
      );
    }
    console.log(`  ${table}: ${rows.length} rows copied`);
  }

  // Indexes so game lookups stay fast
  const gameNames = sqlite
    .prepare(`PRAGMA table_info("games")`)
    .all()
    .map((c) => c.name);
  for (const c of ['home_team_id', 'visitor_team_id', 'datetime', 'date', 'start_time']) {
    if (gameNames.includes(c)) {
      await client.query(`CREATE INDEX IF NOT EXISTS games_${c}_idx ON games (${q(c)})`);
    }
  }

  await client.query('COMMIT');
  console.log('Done. PostgreSQL now has your data.');
} catch (err) {
  await client.query('ROLLBACK');
  console.error('Migration failed, nothing was changed:', err.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}