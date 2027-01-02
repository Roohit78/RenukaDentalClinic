'use strict';
// Shared helpers for every API route. Files starting with "_" are not exposed as routes.
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const COOKIE = 'clinic_session';
const SESSION_SECONDS = 8 * 60 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque'];
const IST = '+05:30'; // clinic timezone, used for "today" and date-range reports

// ---------- database ----------
let client;
function db() {
  if (!client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new HttpError(500, 'Server is not configured: Supabase keys are missing');
    client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}

// Unwrap a Supabase result. Errors raised on purpose inside our SQL functions
// (SQLSTATE P0001) are safe to show; anything else is logged and hidden.
function must(result) {
  if (result.error) {
    if (result.error.code === 'P0001') throw new HttpError(400, result.error.message);
    console.error('Database error:', result.error);
    throw new HttpError(500, 'Database error');
  }
  return result.data;
}

// Read every row of a query (Supabase returns at most 1000 per request).
async function fetchAll(build, pageSize = 1000, cap = 50000) {
  const rows = [];
  for (let from = 0; from < cap; from += pageSize) {
    const data = must(await build().range(from, from + pageSize - 1));
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

// ---------- sessions ----------
function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new HttpError(500, 'Server is not configured: SESSION_SECRET must be 32+ characters');
  return s;
}
function hmac(body) {
  return crypto.createHmac('sha256', secret()).update(body).digest('base64url');
}
function signSession(user) {
  const body = Buffer.from(JSON.stringify({ u: user, exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${body}.${hmac(body)}`;
}
function verifySession(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = Buffer.from(hmac(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!p.exp || p.exp < Date.now() / 1000) return null;
    return p.u;
  } catch {
    return null;
  }
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setSessionCookie(res, user) {
  res.setHeader('Set-Cookie', `${COOKIE}=${signSession(user)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`);
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
}

// ---------- route wrapper ----------
function route(methods, fn, { auth = true } = {}) {
  return async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (!methods.includes(req.method)) {
        res.setHeader('Allow', methods.join(', '));
        throw new HttpError(405, 'Method not allowed');
      }
      // Browsers cannot add this header on a cross-site form post, which blocks CSRF.
      if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'clinic') {
        throw new HttpError(403, 'Request rejected');
      }
      let user = null;
      if (auth) {
        user = verifySession(parseCookies(req)[COOKIE]);
        if (!user) throw new HttpError(401, 'Please log in');
      }
      const out = await fn(req, res, user);
      if (!res.writableEnded) res.status(200).json(out === undefined ? { ok: true } : out);
    } catch (e) {
      const status = e.status || 500;
      if (!(e instanceof HttpError)) console.error(e);
      res.status(status).json({
        error: e instanceof HttpError ? e.message : 'Something went wrong on the server',
        ...(e.extra || {}),
      });
    }
  };
}

// ---------- validation ----------
const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});

const CONTROL_SINGLE = /[\u0000-\u001F\u007F]/;
const CONTROL_MULTI = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// Plain text field. Rejects objects/arrays and control characters.
function text(v, label, { min = 0, max = 200, required = false, multiline = false } = {}) {
  if (v != null && typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, `Invalid ${label}`);
  const s = v == null ? '' : String(v).trim();
  if (!s) {
    if (required) throw new HttpError(400, `${label} is required`);
    return null;
  }
  if ((multiline ? CONTROL_MULTI : CONTROL_SINGLE).test(s)) {
    throw new HttpError(400, `${label} contains characters that are not allowed`);
  }
  if (s.length < min) throw new HttpError(400, `${label} must be at least ${min} characters`);
  if (s.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
  return s;
}

function personName(v) {
  const s = text(v, 'Name', { min: 2, max: 100, required: true }).replace(/\s+/g, ' ');
  const letters = (s.match(/\p{L}/gu) || []).length;
  if (!/^\p{L}[\p{L}\p{M} .'’-]*$/u.test(s) || letters < 2) {
    throw new HttpError(400, "Name can contain only letters, spaces and . ' -");
  }
  return s;
}

function title(v, label = 'Treatment') {
  const s = text(v, label, { min: 2, max: 150, required: true }).replace(/\s+/g, ' ');
  if (!/\p{L}/u.test(s)) throw new HttpError(400, `${label} must contain letters`);
  return s;
}

function tooth(v) {
  const s = text(v, 'Tooth number', { max: 20 });
  if (s && !/^[0-9A-Za-z ,/-]{1,20}$/.test(s)) {
    throw new HttpError(400, 'Tooth number can contain only letters, digits, spaces, commas, / and -');
  }
  return s;
}

// Rupee amount: greater than zero, at most 1 crore, at most two decimals (never silently rounded).
function money(v, label = 'Amount') {
  if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, `${label} is required`);
  const s = (typeof v === 'number' ? String(v) : v.trim()).replace(/,/g, '');
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) {
    throw new HttpError(400, `${label} must be a number with at most 2 decimal places`);
  }
  const n = Number(s);
  if (!(n > 0)) throw new HttpError(400, `${label} must be greater than zero`);
  if (n > 10000000) throw new HttpError(400, `${label} is too large`);
  return n;
}

function uuid(v, label = 'id') {
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(400, `Invalid ${label}`);
  return v;
}
const optUuid = (v, label) => (v == null || v === '' ? null : uuid(v, label));

// Indian mobile (10 digits starting 6-9, with optional +91 / 91 / 0) or an international
// number written with a leading +. Returns the canonical form that is stored.
function phone(v) {
  if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, 'Phone number is required');
  const raw = String(v).trim();
  if (!raw) throw new HttpError(400, 'Phone number is required');
  if (!/^\+?[\d\s\-()]+$/.test(raw)) throw new HttpError(400, 'Phone number can contain only digits, spaces, - and a leading +');
  const plus = raw.startsWith('+');
  let d = raw.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0') && !plus) d = d.slice(1);
  else if (plus) {
    if (d.length < 8 || d.length > 15) throw new HttpError(400, 'International phone numbers must have 8 to 15 digits');
    return `+${d}`;
  }
  if (!/^[6-9]\d{9}$/.test(d)) {
    throw new HttpError(400, 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9 (or an international number starting with +)');
  }
  return d;
}

function dateParam(v, label) {
  const ok = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
    && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  if (!ok) throw new HttpError(400, `${label} must be a real date like 2027-01-31`);
  return v;
}
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const sum = (rows, key) => round2(rows.reduce((s, r) => s + Number(r[key] || 0), 0));
const istDate = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD

module.exports = {
  HttpError, COOKIE, MODES, IST,
  db, must, fetchAll,
  setSessionCookie, clearSessionCookie, safeEqual, clientIp,
  route, body, text, personName, title, tooth, money, uuid, optUuid, phone, dateParam, round2, sum, istDate,
};
