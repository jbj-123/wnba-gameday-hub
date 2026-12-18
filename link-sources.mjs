import pg from 'pg';

const SEASON = 2026;
const WINDOW = 36 * 60 * 60 * 1000; // match games within 1.5 days

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const norm = (s) => (s ?? '').trim().toLowerCase();
const ms = (d) => new Date(d).getTime();

const { rows: bdl } = await pool.query(
  `SELECT g.id, g."date" AS date, h.full_name AS home, v.full_name AS visitor
   FROM games g
   JOIN teams h ON h.id = g.home_team_id
   JOIN teams v ON v.id = g.visitor_team_id
   WHERE g.season = $1`,
  [SEASON]
);
const { rows: sr } = await pool.query(
  'SELECT id, scheduled, home_name, away_name FROM sr_games WHERE season = $1',
  [SEASON]
);

const byPair = new Map();
for (const g of bdl) {
  const key = `${norm(g.home)}|${norm(g.visitor)}`;
  if (!byPair.has(key)) byPair.set(key, []);
  byPair.get(key).push(g);
}

const matched = new Set();
const links = [];

function closest(list, t) {
  return (list ?? [])
    .filter((g) => !matched.has(g.id) && Math.abs(ms(g.date) - t) <= WINDOW)
    .sort((a, b) => Math.abs(ms(a.date) - t) - Math.abs(ms(b.date) - t))[0];
}

for (const s of sr) {
  const t = ms(s.scheduled);
  const home = norm(s.home_name);
  const away = norm(s.away_name);
  const found =
    closest(byPair.get(`${home}|${away}`), t) ?? closest(byPair.get(`${away}|${home}`), t);
  if (!found) continue;
  matched.add(found.id);
  links.push([found.id, s.id]);
}

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query(`CREATE TABLE IF NOT EXISTS game_links (
    bdl_game_id INTEGER PRIMARY KEY,
    sr_game_id TEXT NOT NULL UNIQUE
  )`);
  await client.query('TRUNCATE game_links');
  for (const [bdlId, srId] of links) {
    await client.query('INSERT INTO game_links (bdl_game_id, sr_game_id) VALUES ($1, $2)', [bdlId, srId]);
  }
  await client.query('COMMIT');
  console.log(`Linked ${links.length} of ${sr.length} Sportradar games (${bdl.length} BALLDONTLIE games).`);
} catch (err) {
  await client.query('ROLLBACK');
  console.error('Linking failed, nothing was changed:', err.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}