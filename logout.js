'use strict';
const { route, clearSessionCookie } = require('./_lib');

module.exports = route(['POST'], async (req, res) => {
  clearSessionCookie(res);
  return { ok: true };
}, { auth: false });
