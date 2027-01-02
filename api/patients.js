'use strict';
const { route, db, must, body, text, personName, uuid, phone, round2, sum, HttpError } = require('./_lib');

function patientFields(b) {
  let age = null;
  if (b.age !== '' && b.age != null) {
    if (typeof b.age !== 'number' && typeof b.age !== 'string') throw new HttpError(400, 'Invalid age');
    if (!/^\d{1,3}$/.test(String(b.age).trim())) throw new HttpError(400, 'Age must be a whole number between 0 and 120');
    age = Number(String(b.age).trim());
    if (age > 120) throw new HttpError(400, 'Age must be a whole number between 0 and 120');
  }
  const gender = text(b.gender, 'Gender', { max: 10 });
  if (gender && !['Male', 'Female', 'Other'].includes(gender)) throw new HttpError(400, 'Invalid gender');
  return {
    name: personName(b.name),
    phone: phone(b.phone),
    age,
    gender,
    address: text(b.address, 'Address', { max: 300 }),
    medical_history: text(b.medical_history, 'Medical history', { max: 1000, multiline: true }),
  };
}

async function search(sb, q) {
  // Keep only letters, digits, spaces and + . - so the value is safe inside a PostgREST filter.
  const clean = q.replace(/[^\p{L}\p{N}\s+.\-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 50);
  let query = sb.from('patient_balances')
    .select('id,name,phone,pending,open_count,last_payment_at,created_at');
  if (clean) {
    const digits = clean.replace(/[^\d+]/g, '');
    const parts = [`name.ilike.%${clean}%`];
    if (digits.length >= 3) parts.push(`phone.ilike.%${digits}%`);
    query = query.or(parts.join(',')).order('name').limit(30);
  } else {
    query = query.order('created_at', { ascending: false }).limit(20);
  }
  return { patients: must(await query) };
}

async function getPatient(sb, id) {
  const patient = must(await sb.from('patients').select('*').eq('id', id).maybeSingle());
  if (!patient) throw new HttpError(404, 'Patient not found');
  const treatments = must(await sb.from('treatment_balances').select('*').eq('patient_id', id).order('created_at'));
  const payments = must(await sb.from('payments').select('*').eq('patient_id', id)
    .order('paid_at', { ascending: false }));
  const estimate = sum(treatments, 'estimate');
  const paid = sum(treatments, 'paid');
  return { patient, treatments, payments, totals: { estimate, paid, pending: round2(estimate - paid) } };
}

module.exports = route(['GET', 'POST', 'PUT'], async (req) => {
  const sb = db();

  if (req.method === 'GET') {
    if (req.query.id) return getPatient(sb, uuid(req.query.id, 'patient'));
    return search(sb, String(req.query.q || ''));
  }

  const b = body(req);

  if (req.method === 'POST') {
    const f = patientFields(b);
    if (b.consent !== true) throw new HttpError(400, 'Patient consent to store their data is required');
    if (b.force !== undefined && typeof b.force !== 'boolean') throw new HttpError(400, 'Invalid request');
    const same = must(await sb.from('patients').select('id,name').eq('phone', f.phone));
    const hit = same.find((d) => d.name.trim().toLowerCase() === f.name.toLowerCase());
    if (hit && b.force !== true) {
      throw new HttpError(409, 'A patient with the same name and phone number already exists', { existing_id: hit.id });
    }
    const row = must(await sb.from('patients')
      .insert({ ...f, consent_at: new Date().toISOString() }).select().single());
    return { patient: row };
  }

  // PUT: update details
  const id = uuid(b.id, 'patient');
  const f = patientFields(b);
  const row = must(await sb.from('patients')
    .update({ ...f, updated_at: new Date().toISOString() }).eq('id', id).select().maybeSingle());
  if (!row) throw new HttpError(404, 'Patient not found');
  return { patient: row };
});
