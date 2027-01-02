'use strict';
const { route, db, must, body, text, money, uuid, optUuid, MODES, HttpError } = require('./_lib');

module.exports = route(['POST'], async (req) => {
  const sb = db();
  const b = body(req);

  if (b.action !== undefined && b.action !== 'pay' && b.action !== 'void') {
    throw new HttpError(400, 'Unknown action');
  }

  // Cancel a payment that was entered by mistake (kept in history, struck through).
  if (b.action === 'void') {
    must(await sb.rpc('void_payment', {
      p_id: uuid(b.id, 'payment'),
      p_reason: text(b.reason, 'Reason', { min: 3, max: 200, required: true }),
    }));
    return { ok: true };
  }

  const patientId = uuid(b.patient_id, 'patient');
  const amount = money(b.amount);
  if (typeof b.mode !== 'string' || !MODES.includes(b.mode)) throw new HttpError(400, 'Choose a payment mode');
  const note = text(b.note, 'Note', { max: 200 });
  const treatmentId = optUuid(b.treatment_id, 'treatment');
  const key = optUuid(b.request_key, 'request key');

  const rows = must(await sb.rpc('record_payment', {
    p_patient: patientId,
    p_amount: amount,
    p_mode: b.mode,
    p_note: note,
    p_treatment: treatmentId,
    p_key: key,
  }));
  const bal = must(await sb.from('patient_balances').select('pending').eq('id', patientId).single());
  const total = Math.round(rows.reduce((s, r) => s + Number(r.amount), 0) * 100) / 100;
  return {
    payments: rows,
    receipt_no: rows.length ? rows[0].receipt_no : null,
    total,
    pending_after: Number(bal.pending),
  };
});
