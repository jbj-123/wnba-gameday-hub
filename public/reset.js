const form = document.getElementById('reset-form');
const errorBox = document.getElementById('form-error');
const statusBox = document.getElementById('form-status');
const token = new URLSearchParams(window.location.search).get('token');

if (!token) {
  errorBox.textContent = 'This reset link is missing its token. Please request a new one.';
  form.querySelector('button[type="submit"]').disabled = true;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.textContent = '';
  statusBox.textContent = '';
  const password = document.getElementById('password').value;
  if (password !== document.getElementById('confirm').value) {
    errorBox.textContent = 'Passwords do not match.';
    return;
  }
  try {
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Could not reset password.');
    statusBox.textContent = 'Password updated. Taking you to log in…';
    setTimeout(() => {
      window.location.href = '/login.html';
    }, 1500);
  } catch (err) {
    errorBox.textContent = err.message;
  }
});