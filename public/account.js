(function () {
  const nav = document.getElementById('account-nav');

  window.userReady = fetch('/api/me')
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);

  function link(text, href) {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = text;
    return a;
  }

  window.userReady.then((user) => {
    if (!nav) return;
    nav.replaceChildren();
    if (!user) {
      nav.append(link('Log in', '/login.html'), ' · ', link('Sign up', '/signup.html'));
      return;
    }
    const hello = document.createElement('span');
    hello.textContent = `Hi, ${user.displayName}`;
    const logout = document.createElement('button');
    logout.type = 'button';
    logout.className = 'link-button';
    logout.textContent = 'Log out';
    logout.addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/';
    });
    nav.append(hello, ' · ', link('Profile', '/profile.html'), ' · ', logout);
  });
})();