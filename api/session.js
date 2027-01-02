'use strict';
const { route } = require('./_lib');

module.exports = route(['GET'], async (req, res, user) => ({
  user,
  clinic: process.env.CLINIC_NAME || 'Dental Clinic',
}));
