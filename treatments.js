'use strict';
const { route, db, must, body, text, title, tooth, money, uuid, optUuid, HttpError } = require('./_lib');

module.exports = route(['POST', 'PUT'], async (req) => {
  const sb = db();
  const b = body(req);
  const fields = {
    title: title(b.title, 'Treatment'),
    tooth: tooth(b.tooth),
    details: text(b.details, 'Details', { max: 1000, multiline: true }),
    estimate: money(b.estimate, 'Estimated cost'),
  };

  if (req.method === 'POST') {
    const patientId = uuid(b.patient_id, 'patient');
    const key = optUuid(b.request_key, 'request key');
    const bal = must(await sb.from('patient_balances').select('pending').eq('id', patientId).maybeSingle());
    if (!bal) throw new HttpError(404, 'Patient not found');

    const ins = await sb.from('treatments')
      .insert({ patient_id: patientId, ...fields, request_key: key }).select().single();

    // Same request sent twice (double click, retry): return the treatment that already exists.
    if (ins.error && ins.error.code === '23505' && key) {
      const existing = must(await sb.from('treatments').select('*').eq('request_key', key).single());
      if (existing.patient_id !== patientId) throw new HttpError(400, 'Invalid request key');
      return { treatment: existing, added_to_existing_ledger: false, replayed: true };
    }
    // If the patient already owed money, this treatment joins the same running ledger.
    return { treatment: must(ins), added_to_existing_ledger: Number(bal.pending) > 0 };
  }

  const row = must(await sb.rpc('update_treatment', {
    p_id: uuid(b.id, 'treatment'),
    p_title: fields.title,
    p_tooth: fields.tooth,
    p_details: fields.details,
    p_estimate: fields.estimate,
  }));
  return { treatment: row };
});
