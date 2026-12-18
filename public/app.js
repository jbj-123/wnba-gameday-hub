const els = {
  banner: document.getElementById('demo-banner'),
  select: document.getElementById('team-select'),
  status: document.getElementById('status'),
  dashboard: document.getElementById('dashboard'),
  name: document.getElementById('team-name'),
  meta: document.getElementById('team-meta'),
  record: document.getElementById('team-record'),
  nextBody: document.getElementById('next-game-body'),
  resultsBody: document.getElementById('results-body'),
  scheduleBody: document.getElementById('schedule-body'),
  filters: document.querySelectorAll('.filter'),
};

const STORAGE_KEY = 'wnba-last-team';
const teamsById = new Map();
let requestToken = 0;
let scheduleGames = [];
let scheduleFilter = 'all';
let currentTeamId = null;

// ---------- helpers ----------
async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatDate(value, withTime) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const opts = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };
  if (withTime && String(value).length > 10) {
    opts.hour = 'numeric';
    opts.minute = '2-digit';
  }
  return d.toLocaleString([], opts);
}

function clearStatus() {
  els.status.className = '';
  els.status.replaceChildren();
}

function showLoading(message) {
  els.status.className = '';
  els.status.replaceChildren(el('div', 'spinner'), el('span', '', message));
}

function showError(message, retry) {
  els.status.className = 'error';
  els.status.replaceChildren(el('span', '', message));
  if (retry) {
    const btn = el('button', 'retry', 'Try again');
    btn.type = 'button';
    btn.addEventListener('click', retry);
    els.status.appendChild(btn);
  }
}

// ---------- rendering ----------
function renderNextGame(game, teamId) {
  els.nextBody.replaceChildren();
  if (!game) {
    const box = el('div', 'empty');
    box.append(
      el('p', 'empty-title', 'No upcoming games'),
      el('p', 'empty-text', 'The season is over. Check back when the next schedule is released.')
    );
    els.nextBody.appendChild(box);
    return;
  }
  const isHome = game.home_team_id === teamId;
  els.nextBody.append(
    el('p', 'matchup', `${game.visitor_name} @ ${game.home_name}`),
    el('p', 'when', formatDate(game.game_date, true)),
    el('span', 'tag', isHome ? 'Home game' : 'Away game')
  );
}

const detailCache = new Map();

function renderResults(games, teamId) {
  els.resultsBody.replaceChildren();
  if (games.length === 0) {
    const box = el('div', 'empty');
    box.appendChild(el('p', 'empty-text', 'No results yet.'));
    els.resultsBody.appendChild(box);
    return;
  }
  const list = el('ul', 'results');
  for (const g of games) {
    const isHome = g.home_team_id === teamId;
    const us = isHome ? g.home_score : g.visitor_score;
    const them = isHome ? g.visitor_score : g.home_score;
    const opponent = isHome ? g.visitor_name : g.home_name;
    const won = us > them;

    const item = el('li', 'result');
    const panel = el('div', 'result-detail');
    panel.hidden = true;
    panel.id = `game-detail-${g.id}`;

    const button = el('button', 'result-button');
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', panel.id);

    const main = el('div', 'result-main');
    main.append(
      el('p', 'result-opp', `${isHome ? 'vs' : '@'} ${opponent}`),
      el('p', 'result-date', formatDate(g.game_date, false))
    );
    button.append(
      el('div', won ? 'badge win' : 'badge loss', won ? 'W' : 'L'),
      main,
      el('div', 'result-score', `${us}–${them}`),
      el('span', 'chev', '▾')
    );
    button.addEventListener('click', () => toggleGameDetail(button, panel, g.id, teamId));

    item.append(button, panel);
    list.appendChild(item);
  }
  els.resultsBody.appendChild(list);
}

async function toggleGameDetail(button, panel, gameId, teamId) {
  const wasOpen = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', String(!wasOpen));
  panel.hidden = wasOpen;
  if (wasOpen) return;

  const key = `${teamId}:${gameId}`;
  if (detailCache.has(key)) {
    renderGameDetail(panel, detailCache.get(key));
    return;
  }
  panel.textContent = 'Loading details…';
  try {
    const detail = await getJSON(`/api/games/${gameId}?team=${teamId}`);
    detailCache.set(key, detail);
    renderGameDetail(panel, detail);
  } catch (err) {
    console.error(err);
    panel.textContent = 'Could not load game details.';
  }
}

function renderGameDetail(panel, d) {
  const rows = [
    ['Final', `${d.visitor.name} ${d.visitor.score}, ${d.home.name} ${d.home.score}`],
    ['Result', `${d.won ? 'Won' : 'Lost'} by ${d.margin}`],
    ['Record after game', `${d.recordAfter.wins}–${d.recordAfter.losses}`],
    ['Season series', `${d.seasonSeries.wins}–${d.seasonSeries.losses} vs ${d.opponentName}`],
  ];
  if (d.venue) {
    rows.push(['Venue', [d.venue.name, d.venue.city, d.venue.state].filter(Boolean).join(', ')]);
  }
  if (d.broadcasts.length > 0) {
    const tv = d.broadcasts.map((b) =>
      b.locale && b.locale !== 'National' ? `${b.network} (${b.locale.toLowerCase()})` : b.network
    );
    rows.push(['TV', tv.join(', ')]);
  }
  const dl = el('dl');
  for (const [label, value] of rows) {
    dl.append(el('dt', '', label), el('dd', '', value));
  }
  panel.replaceChildren(dl);
}

function renderSchedule() {
  els.scheduleBody.replaceChildren();
  const games = scheduleGames.filter((g) => {
    if (scheduleFilter === 'home') return g.home_team_id === currentTeamId;
    if (scheduleFilter === 'away') return g.visitor_team_id === currentTeamId;
    return true;
  });
  if (games.length === 0) {
    const box = el('div', 'empty');
    box.appendChild(
      el('p', 'empty-text',
        scheduleGames.length === 0 ? 'No upcoming games scheduled.' : 'No games match this filter.')
    );
    els.scheduleBody.appendChild(box);
    return;
  }
  const list = el('ul', 'results');
  for (const g of games) {
    const isHome = g.home_team_id === currentTeamId;
    const opponent = isHome ? g.visitor_name : g.home_name;
    const item = el('li', 'result');
    const main = el('div', 'result-main');
    main.append(
      el('p', 'result-opp', `${isHome ? 'vs' : '@'} ${opponent}`),
      el('p', 'result-date', formatDate(g.game_date, true))
    );
    item.append(el('div', 'badge', isHome ? 'H' : 'A'), main);
    list.appendChild(item);
  }
  els.scheduleBody.appendChild(list);
}

// ---------- loading data ----------
async function loadTeam(id) {
  const token = ++requestToken;
  const team = teamsById.get(String(id));
  if (!team) return;

  els.dashboard.hidden = true;
  showLoading('Loading team…');

  try {
    const [next, results, record, schedule] = await Promise.all([
      getJSON(`/api/teams/${id}/next-game`),
      getJSON(`/api/teams/${id}/results?limit=5`),
      getJSON(`/api/teams/${id}/record`),
      getJSON(`/api/teams/${id}/schedule?limit=20`),
    ]);
    if (token !== requestToken) return; // user picked another team meanwhile

    els.name.textContent = team.display_name;
    els.meta.textContent = [team.conference, team.division]
        .filter(Boolean)
        .join(' · ');
    els.record.textContent = `Season record: ${record.wins}–${record.losses}`;
    renderNextGame(next, Number(id));
    renderResults(results, Number(id));
    scheduleGames = schedule;
    currentTeamId = Number(id);
    renderSchedule();

    clearStatus();
    els.dashboard.hidden = false;
    try { localStorage.setItem(STORAGE_KEY, String(id)); } catch (e) { /* ignore */ }
  } catch (err) {
    if (token !== requestToken) return;
    console.error(err);
    showError('Could not load that team.', () => loadTeam(id));
  }
}

async function loadTeams() {
  showLoading('Loading teams…');
  try {
    const teams = await getJSON('/api/teams');

    const groups = {};
    for (const t of teams) {
      teamsById.set(String(t.id), t);
      const conf = t.conference || 'Teams';
      (groups[conf] = groups[conf] || []).push(t);
    }

    els.select.replaceChildren(new Option('Choose a team', ''));
    for (const [label, list] of Object.entries(groups)) {
      const group = document.createElement('optgroup');
      group.label = label;
      for (const t of list) group.appendChild(new Option(t.display_name, t.id));
      els.select.appendChild(group);
    }
    els.select.disabled = false;
    clearStatus();

    let saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    const me = await (window.userReady || null);
    const startId = me && me.favoriteTeamId ? String(me.favoriteTeamId) : saved;
    if (startId && teamsById.has(startId)) {
      els.select.value = startId;
      loadTeam(startId);
    }
  } catch (err) {
    console.error(err);
    els.select.replaceChildren(new Option('Teams unavailable', ''));
    showError('Could not load teams.', loadTeams);
  }
}

els.filters.forEach((btn) => {
  btn.addEventListener('click', () => {
    scheduleFilter = btn.dataset.filter;
    els.filters.forEach((b) => b.classList.toggle('is-active', b === btn));
    renderSchedule();
  });
});

async function loadBanner() {
  try {
    const health = await getJSON('/api/health');
    if (health.demo) {
      els.banner.textContent =
        `Demo mode: showing the hub as if today were ${formatDate(health.now, false)}.`;
      els.banner.hidden = false;
    }
  } catch (err) {
    console.error(err);
  }
}

els.select.addEventListener('change', () => {
  if (els.select.value) {
    loadTeam(els.select.value);
  } else {
    requestToken += 1;
    els.dashboard.hidden = true;
    clearStatus();
  }
});

loadBanner();
loadTeams();