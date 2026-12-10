import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const teams = await pool.query('SELECT COUNT(*)::int AS n FROM teams WHERE is_wnba = TRUE');
const games = await pool.query('SELECT COUNT(*)::int AS n FROM games');

console.log(`WNBA teams: ${teams.rows[0].n} (expected 15)`);
console.log(`Games: ${games.rows[0].n}`);

if (teams.rows[0].n !== 15) {
  console.error('Check failed: expected 15 WNBA teams.');
  process.exitCode = 1;
} else {
  console.log('Check passed.');
}
await pool.end();