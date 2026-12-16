import express from 'express';
import pg from 'pg';
import path from 'node:path';

const dir = import.meta.dirname;

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing. Add it to your .env file.');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

try {
  await pool.query('SELECT 1');
} catch (err) {
  console.error('Could not connect to PostgreSQL. Is Postgres.app running?');
  console.error(err.message);
  process.exit(1);
}

// Find which column holds the game date
const { rows: colRows } = await pool.query(
  `SELECT column_name FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'games'`
);
const gameCols = colRows.map((r) => r.column_name);
const DATE_COL = ['datetime', 'date', 'start_time'].find((c) => gameCols.includes(c));
if (!DATE_COL) {
  console.error('Could not find a date column in games. Columns are:', gameCols.join(', '));
  process.exit(1);
}
console.log('Connected to PostgreSQL. Game date column:', DATE_COL);

const SEASON_START = '2026-01-01';

// ---- "What day is it?" (demo mode when APP_DATE is set) ----
function getNow() {
  if (process.env.APP_DATE) {
    const d = new Date(`${process.env.APP_DATE}T12:00:00Z`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
    console.warn('APP_DATE is not a valid date (use YYYY-MM-DD). Using the real date.');
  }
  return new Date().toISOString();
}
const isDemo = () =>
  Boolean(process.env.APP_DATE) &&
  !Number.isNaN(new Date(`${process.env.APP_DATE}T12:00:00Z`).getTime());

// ---- Reusable game query ----
const GAME_SELECT = `
  SELECT g.id,
         g."${DATE_COL}" AS game_date,
         g.home_team_id, g.visitor_team_id,
         g.home_score, g.visitor_score,
         h.full_name AS home_name,
         v.full_name AS visitor_name
  FROM games g
  JOIN teams h ON h.id = g.home_team_id
  JOIN teams v ON v.id = g.visitor_team_id`;

const PLAYED = `g.home_score IS NOT NULL AND g.visitor_score IS NOT NULL
                AND (g.home_score + g.visitor_score) > 0`;

// Lets async route handlers send errors to the error handler
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

function teamId(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Team id must be a number' });
    return null;
  }
  return id;
}

const app = express();

app.get('/api/health', (req, res) => {
  res.json({ ok: true, demo: isDemo(), now: getNow() });
});

app.get(
  '/api/teams',
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT t.*, t.full_name AS display_name
       FROM teams t WHERE t.is_wnba = TRUE ORDER BY display_name`
    );
    res.json(rows);
  })
);

app.get(
  '/api/teams/:id/next-game',
  wrap(async (req, res) => {
    const id = teamId(req, res);
    if (id === null) return;
    const { rows } = await pool.query(
      `${GAME_SELECT}
       WHERE (g.home_team_id = $1 OR g.visitor_team_id = $1)
         AND g."${DATE_COL}" >= $2
       ORDER BY g."${DATE_COL}" ASC LIMIT 1`,
      [id, getNow()]
    );
    res.json(rows[0] || null);
  })
);

app.get(
  '/api/teams/:id/schedule',
  wrap(async (req, res) => {
    const id = teamId(req, res);
    if (id === null) return;
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const { rows } = await pool.query(
      `${GAME_SELECT}
       WHERE (g.home_team_id = $1 OR g.visitor_team_id = $1)
         AND g."${DATE_COL}" >= $2
       ORDER BY g."${DATE_COL}" ASC LIMIT $3`,
      [id, getNow(), limit]
    );
    res.json(rows);
  })
);

app.get(
  '/api/teams/:id/results',
  wrap(async (req, res) => {
    const id = teamId(req, res);
    if (id === null) return;
    const limit = Math.min(Math.max(Number(req.query.limit) || 5, 1), 50);
    const { rows } = await pool.query(
      `${GAME_SELECT}
       WHERE (g.home_team_id = $1 OR g.visitor_team_id = $1)
         AND g."${DATE_COL}" >= '${SEASON_START}' AND g."${DATE_COL}" < $2
         AND ${PLAYED}
       ORDER BY g."${DATE_COL}" DESC LIMIT $3`,
      [id, getNow(), limit]
    );
    res.json(rows);
  })
);

app.get(
  '/api/teams/:id/record',
  wrap(async (req, res) => {
    const id = teamId(req, res);
    if (id === null) return;
    const { rows } = await pool.query(
      `${GAME_SELECT}
       WHERE (g.home_team_id = $1 OR g.visitor_team_id = $1)
         AND g."${DATE_COL}" >= '${SEASON_START}' AND g."${DATE_COL}" < $2
         AND ${PLAYED}`,
      [id, getNow()]
    );
    let wins = 0;
    let losses = 0;
    for (const g of rows) {
      const us = g.home_team_id === id ? g.home_score : g.visitor_score;
      const them = g.home_team_id === id ? g.visitor_score : g.home_score;
      if (us > them) wins += 1;
      else losses += 1;
    }
    res.json({ wins, losses, games: rows.length });
  })
);

// Unknown /api routes get JSON, not an HTML error page
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use(express.static(path.join(dir, 'public')));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running at http://localhost:${PORT}`));