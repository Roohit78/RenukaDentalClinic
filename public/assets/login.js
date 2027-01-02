(() => {
  'use strict';
  const form = document.getElementById('form');
  const err = document.getElementById('err');
  const btn = document.getElementById('go');

  // Already logged in? Go straight to the app.
  fetch('/api/session', { credentials: 'same-origin' })
    .then((r) => { if (r.ok) location.replace('/app.html'); })
    .catch(() => {});

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const u = form.elements.username.value.trim();
    const pw = form.elements.password.value;
    if (!u || !pw) { err.textContent = 'Enter your username and password'; return; }
    if (u.length > 200 || pw.length > 200) { err.textContent = 'Username or password is too long'; return; }
    btn.disabled = true;
    btn.textContent = 'Checking…';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'clinic' },
        body: JSON.stringify({ username: u, password: pw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Login failed');
      location.replace('/app.html');
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      btn.textContent = 'Log in';
    }
  });
})();
