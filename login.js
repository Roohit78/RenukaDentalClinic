'use strict';
const { route, body, HttpError, setSessionCookie, safeEqual, clientIp } = require('./_lib');

// Simple brute-force brake. It lives in memory, so it resets when the serverless
// instance restarts; the fixed delay below and a strong password do the real work.
const failures = new Map();
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

module.exports = route(['POST'], async (req, res) => {
  const ip = clientIp(req);
  const rec = failures.get(ip);
  if (rec && rec.until > Date.now()) {
    throw new HttpError(429, 'Too many failed attempts. Please wait a few minutes and try again.');
  }

  const expectedUser = process.env.ADMIN_USERNAME;
  const expectedPass = process.env.ADMIN_PASSWORD;
  if (!expectedUser || !expectedPass) throw new HttpError(500, 'Login is not configured on the server');

  const { username, password } = body(req);
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password
      || username.length > 200 || password.length > 200) {
    throw new HttpError(400, 'Enter your username and password');
  }
  const userOk = safeEqual(String(username ?? ''), expectedUser);
  const passOk = safeEqual(String(password ?? ''), expectedPass);

  await new Promise((r) => setTimeout(r, 600));

  if (!(userOk && passOk)) {
    // Count restarts only after a lock has expired (until > 0 means a lock was set).
    const lockExpired = rec && rec.until > 0 && rec.until <= Date.now();
    const n = (rec && !lockExpired ? rec.n : 0) + 1;
    failures.set(ip, { n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
    throw new HttpError(401, 'Wrong username or password');
  }

  failures.delete(ip);
  setSessionCookie(res, expectedUser);
  return { ok: true };
}, { auth: false });
