'use strict';
const { route, db, must, fetchAll, sum, istDate, IST } = require('./_lib');

module.exports = route(['GET'], async () => {
  const sb = db();
  const today = istDate();
  const monthStart = `${today.slice(0, 8)}01`;

  const [monthPays, dues, count, recent] = await Promise.all([
    fetchAll(() => sb.from('payments').select('amount,paid_at')
      .is('voided_at', null).gte('paid_at', `${monthStart}T00:00:00${IST}`).order('id')),
    fetchAll(() => sb.from('patient_balances').select('id,name,phone,pending')
      .gt('pending', 0).order('pending', { ascending: false }).order('id')),
    sb.from('patients').select('id', { count: 'exact', head: true }),
    sb.from('payments').select('receipt_no,amount,mode,paid_at,patient_id,patients(name)')
      .is('voided_at', null).order('paid_at', { ascending: false }).limit(8),
  ]);
  if (count.error) must(count);

  const todayPays = monthPays.filter((p) => istDate(new Date(p.paid_at)) === today);
  return {
    today_total: sum(todayPays, 'amount'),
    month_total: sum(monthPays, 'amount'),
    pending_total: sum(dues, 'pending'),
    dues_count: dues.length,
    patient_count: count.count || 0,
    top_dues: dues.slice(0, 6),
    recent_payments: must(recent),
  };
});
