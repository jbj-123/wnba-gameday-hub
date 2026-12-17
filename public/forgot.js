const form = document.getElementById('forgot-form');
const errorBox = document.getElementById('form-error');
const statusBox = document.getElementById('form-status');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.textContent = '';
  statusBox.textContent = '';
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: document.getElementById('email').value }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Something went wrong.');
    statusBox.textContent = body.message;
  } catch (err) {
    errorBox.textContent = err.message;
  } finally {
    button.disabled = false;
  }
});