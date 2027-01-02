'use strict';
const { route, db, fetchAll, sum, dateParam, IST, HttpError } = require('./_lib');

module.exports = route(['GET'], async (req) => {
  const sb = db();
  const type = String(req.query.type || '');

  if (type === 'unpaid') {
    const rows = await fetchAll(() => sb.from('patient_balances')
      .select('id,name,phone,total_estimate,total_paid,pending,open_count,oldest_open,last_payment_at')
      .gt('pending', 0)
      .order('pending', { ascending: false })
      .order('id'));
    return { rows, total_pending: sum(rows, 'pending'), generated_at: new Date().toISOString() };
  }

  if (type === 'collections') {
    const from = dateParam(req.query.from, 'From date');
    const to = dateParam(req.query.to, 'To date');
    if (to < from) throw new HttpError(400, 'The end date is before the start date');
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > 366) throw new HttpError(400, 'Choose a range of one year or less');
    const rows = await fetchAll(() => sb.from('payments')
      .select('id,receipt_no,amount,mode,note,paid_at,patient_id,patients(name,phone),treatments(title)')
      .is('voided_at', null)
      .gte('paid_at', `${from}T00:00:00${IST}`)
      .lte('paid_at', `${to}T23:59:59.999${IST}`)
      .order('paid_at', { ascending: false })
      .order('id'));
    const byMode = {};
    for (const r of rows) byMode[r.mode] = Math.round(((byMode[r.mode] || 0) + Number(r.amount)) * 100) / 100;
    return { rows, total: sum(rows, 'amount'), by_mode: byMode, from, to };
  }

  throw new HttpError(400, 'Unknown report type');
});
