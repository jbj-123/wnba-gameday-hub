import express from 'express';
import pg from 'pg';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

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
app.use(express.json({ limit: '10kb' }));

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

app.get(
  '/api/games/:id',
  wrap(async (req, res) => {
    const gameId = Number(req.params.id);
    const teamNum = Number(req.query.team);
    if (!Number.isInteger(gameId) || !Number.isInteger(teamNum)) {
      return res.status(400).json({ error: 'A game id and a team are required.' });
    }

    const { rows } = await pool.query(`${GAME_SELECT} WHERE g.id = $1`, [gameId]);
    const g = rows[0];
    if (!g) return res.status(404).json({ error: 'Game not found.' });
    if (g.home_team_id !== teamNum && g.visitor_team_id !== teamNum) {
      return res.status(400).json({ error: 'That team did not play in this game.' });
    }

    const isHome = g.home_team_id === teamNum;
    const us = isHome ? g.home_score : g.visitor_score;
    const them = isHome ? g.visitor_score : g.home_score;
    const opponentId = isHome ? g.visitor_team_id : g.home_team_id;
    const opponentName = isHome ? g.visitor_name : g.home_name;

    // Season record and head-to-head, counted up to and including this game
    const { rows: history } = await pool.query(
      `${GAME_SELECT}
       WHERE (g.home_team_id = $1 OR g.visitor_team_id = $1)
         AND g."${DATE_COL}" >= '${SEASON_START}' AND g."${DATE_COL}" <= $2
         AND ${PLAYED}`,
      [teamNum, g.game_date]
    );
    const recordAfter = { wins: 0, losses: 0 };
    const seasonSeries = { wins: 0, losses: 0 };
    for (const h of history) {
      const mine = h.home_team_id === teamNum ? h.home_score : h.visitor_score;
      const theirs = h.home_team_id === teamNum ? h.visitor_score : h.home_score;
      const bucket = mine > theirs ? 'wins' : 'losses';
      recordAfter[bucket] += 1;
      if (h.home_team_id === opponentId || h.visitor_team_id === opponentId) {
        seasonSeries[bucket] += 1;
      }
    }

    // Venue and TV from Sportradar, if this game was linked
    const { rows: extra } = await pool.query(
      `SELECT s.venue_name, s.venue_city, s.venue_state, s.broadcasts
       FROM game_links l JOIN sr_games s ON s.id = l.sr_game_id
       WHERE l.bdl_game_id = $1`,
      [gameId]
    );
    let venue = null;
    let broadcasts = [];
    if (extra[0]) {
      if (extra[0].venue_name) {
        venue = { name: extra[0].venue_name, city: extra[0].venue_city, state: extra[0].venue_state };
      }
      try {
        broadcasts = JSON.parse(extra[0].broadcasts || '[]');
      } catch {
        broadcasts = [];
      }
    }

    res.json({
      id: g.id,
      date: g.game_date,
      home: { name: g.home_name, score: g.home_score },
      visitor: { name: g.visitor_name, score: g.visitor_score },
      won: us > them,
      margin: Math.abs(us - them),
      opponentName,
      recordAfter,
      seasonSeries,
      venue,
      broadcasts,
    });
  })
);

// ================= Accounts =================
const scrypt = promisify(crypto.scrypt);
const SESSION_DAYS = 7;
const isProd = process.env.NODE_ENV === 'production';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [saltHex, keyHex] = stored.split(':');
  const expected = Buffer.from(keyHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function getCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function startSession(res, userId) {
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await pool.query(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [sha256(token), userId, expires]
  );
  res.cookie('sid', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

async function currentUser(req) {
  const token = getCookie(req, 'sid');
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.display_name, u.favorite_team_id
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)]
  );
  return rows[0] || null;
}

const requireUser = wrap(async (req, res, next) => {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: 'Please log in.' });
  req.user = user;
  next();
});

const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  displayName: u.display_name,
  favoriteTeamId: u.favorite_team_id,
});

// Slow down password guessing: 10 tries per 15 minutes per IP + email
const attempts = new Map();
function tooManyAttempts(key) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || rec.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return false;
  }
  rec.count += 1;
  return rec.count > 10;
}

app.post(
  '/api/auth/register',
  wrap(async (req, res) => {
    const body = req.body || {};
    const email = String(body.email || '').trim().toLowerCase();
    const displayName = String(body.displayName || '').trim();
    const password = String(body.password || '');

    if (!EMAIL_RE.test(email) || email.length > 254) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (displayName.length < 1 || displayName.length > 40) {
      return res.status(400).json({ error: 'Display name must be 1 to 40 characters.' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be 8 to 128 characters.' });
    }

    const hash = await hashPassword(password);
    try {
      const { rows } = await pool.query(
        `INSERT INTO users (email, display_name, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, email, display_name, favorite_team_id`,
        [email, displayName, hash]
      );
      await startSession(res, rows[0].id);
      res.status(201).json(publicUser(rows[0]));
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'An account with that email already exists.' });
      }
      throw err;
    }
  })
);

app.post(
  '/api/auth/login',
  wrap(async (req, res) => {
    const body = req.body || {};
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    const key = `${req.ip}:${email}`;
    if (tooManyAttempts(key)) {
      return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    }

    const { rows } = await pool.query(
      `SELECT id, email, display_name, favorite_team_id, password_hash
       FROM users WHERE email = $1`,
      [email]
    );
    const user = rows[0];
    const ok = user ? await verifyPassword(password, user.password_hash) : false;
    if (!ok) return res.status(401).json({ error: 'Invalid email or password.' });

    attempts.delete(key);
    await startSession(res, user.id);
    res.json(publicUser(user));
  })
);

app.post(
  '/api/auth/logout',
  wrap(async (req, res) => {
    const token = getCookie(req, 'sid');
    if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
    res.clearCookie('sid');
    res.json({ ok: true });
  })
);

app.post(
  '/api/auth/forgot-password',
  wrap(async (req, res) => {
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    // Same answer whether or not the account exists, so nobody can probe for emails
    const reply = {
      ok: true,
      message: 'If an account exists for that email, a reset link has been created.',
    };

    if (!EMAIL_RE.test(email)) return res.json(reply);
    if (tooManyAttempts(`reset:${req.ip}`)) {
      return res.status(429).json({ error: 'Too many requests. Try again later.' });
    }

    const { rows } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (rows[0]) {
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
      await pool.query('DELETE FROM password_resets WHERE user_id = $1', [rows[0].id]);
      await pool.query(
        'INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
        [sha256(token), rows[0].id, expires]
      );
      // No email service is connected yet, so in development the link is printed here.
      // In production this is where the link would be emailed instead.
      if (!isProd) {
        console.log(`[password reset] ${email}: ${req.protocol}://${req.get('host')}/reset-password.html?token=${token}`);
      }
    }
    res.json(reply);
  })
);

app.post(
  '/api/auth/reset-password',
  wrap(async (req, res) => {
    const body = req.body || {};
    const token = String(body.token || '');
    const password = String(body.password || '');

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be 8 to 128 characters.' });
    }

    // Deleting the token as we read it makes each link work only once
    const { rows } = await pool.query(
      `DELETE FROM password_resets
       WHERE token_hash = $1 AND expires_at > now()
       RETURNING user_id`,
      [sha256(token)]
    );
    if (!rows[0]) {
      return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
    }

    const hash = await hashPassword(password);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, rows[0].user_id]);
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [rows[0].user_id]); // log out everywhere
    res.json({ ok: true });
  })
);

app.get(
  '/api/me',
  wrap(async (req, res) => {
    const user = await currentUser(req);
    res.json(user ? publicUser(user) : null);
  })
);

app.put(
  '/api/me',
  requireUser,
  wrap(async (req, res) => {
    const body = req.body || {};
    let displayName = req.user.display_name;
    let favoriteTeamId = req.user.favorite_team_id;

    if ('displayName' in body) {
      displayName = String(body.displayName).trim();
      if (displayName.length < 1 || displayName.length > 40) {
        return res.status(400).json({ error: 'Display name must be 1 to 40 characters.' });
      }
    }

    if ('favoriteTeamId' in body) {
      if (body.favoriteTeamId === null || body.favoriteTeamId === '') {
        favoriteTeamId = null;
      } else {
        const teamNum = Number(body.favoriteTeamId);
        if (!Number.isInteger(teamNum)) {
          return res.status(400).json({ error: 'Unknown team.' });
        }
        const { rows: found } = await pool.query(
          'SELECT 1 FROM teams WHERE id = $1 AND is_wnba = TRUE',
          [teamNum]
        );
        if (found.length === 0) return res.status(400).json({ error: 'Unknown team.' });
        favoriteTeamId = teamNum;
      }
    }

    const { rows } = await pool.query(
      `UPDATE users SET display_name = $1, favorite_team_id = $2
       WHERE id = $3
       RETURNING id, email, display_name, favorite_team_id`,
      [displayName, favoriteTeamId, req.user.id]
    );
    res.json(publicUser(rows[0]));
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