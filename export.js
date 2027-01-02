'use strict';
const { route, db, fetchAll } = require('./_lib');

// Everything, for the backup download. Fine for a single clinic; Vercel limits a
// response to about 4.5 MB, which is tens of thousands of records.
module.exports = route(['GET'], async () => {
  const sb = db();
  const [patients, treatments, payments] = await Promise.all([
    fetchAll(() => sb.from('patients').select('*').order('created_at').order('id')),
    fetchAll(() => sb.from('treatments').select('*').order('created_at').order('id')),
    fetchAll(() => sb.from('payments').select('*').order('paid_at').order('id')),
  ]);
  return { patients, treatments, payments, exported_at: new Date().toISOString() };
});
