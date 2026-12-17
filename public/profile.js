const form = document.getElementById('profile-form');
const errorBox = document.getElementById('form-error');
const statusBox = document.getElementById('form-status');
const select = document.getElementById('favorite');

async function init() {
  const me = await window.userReady;
  if (!me) {
    window.location.href = '/login.html';
    return;
  }
  const teams = await fetch('/api/teams').then((r) => r.json());
  for (const t of teams) select.appendChild(new Option(t.display_name, t.id));

  document.getElementById('email').value = me.email;
  document.getElementById('displayName').value = me.displayName;
  select.value = me.favoriteTeamId || '';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.textContent = '';
  statusBox.textContent = '';
  try {
    const res = await fetch('/api/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: document.getElementById('displayName').value,
        favoriteTeamId: select.value || null,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Could not save.');
    statusBox.textContent = 'Saved.';
    if (select.value) {
      statusBox.textContent = 'Saved. Taking you to your team…';
      setTimeout(() => {
        window.location.href = '/';
      }, 800);
    }
  } catch (err) {
    errorBox.textContent = err.message;
  }
});

init();