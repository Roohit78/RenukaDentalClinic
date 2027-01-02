(() => {
  'use strict';

  const view = document.getElementById('view');
  const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque'];
  let CLINIC = 'Clinic Ledger';

  // ---------- helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const TZ = 'Asia/Kolkata';
  const dt = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ }) : '—');
  const dtt = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '—');
  const daysSince = (v) => (v ? Math.max(0, Math.floor((Date.now() - new Date(v).getTime()) / 86400000)) : null);
  const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
  const formObj = (fd) => Object.fromEntries(fd.entries());
  const modeOptions = (sel) => MODES.map((m) => `<option ${m === sel ? 'selected' : ''}>${m}</option>`).join('');

  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch('/api/' + path, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'clinic' },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (res.status === 401) { location.replace('/'); throw new Error('Session expired. Please log in again.'); }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data || {};
      throw err;
    }
    return data;
  }

  function toast(msg, bad) {
    const el = document.createElement('div');
    el.className = 'toast' + (bad ? ' bad' : '');
    el.textContent = msg;
    document.getElementById('toast').appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  function modal(title, bodyHtml, { submit = 'Save', cancel = 'Cancel', onSubmit, wide = false, spec, fix } = {}) {
    const d = document.createElement('dialog');
    d.className = 'modal' + (wide ? ' wide' : '');
    d.innerHTML = `<form method="dialog" novalidate><h3>${esc(title)}</h3><div>${bodyHtml}</div><p class="err" role="alert"></p>
      <div class="mfoot"><button type="button" class="btn ghost" data-x>${esc(cancel)}</button>${onSubmit ? `<button class="btn primary">${esc(submit)}</button>` : ''}</div></form>`;
    document.body.appendChild(d);
    const form = d.querySelector('form');
    const err = d.querySelector('.err');
    const close = () => { try { d.close(); } catch { /* already closed */ } d.remove(); };
    const val = spec ? bindValidation(form, spec, fix) : null;
    d.querySelector('[data-x]').addEventListener('click', close);
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!onSubmit) return close();
      err.textContent = '';
      if (val && !val.check()) return;
      const btn = form.querySelector('.btn.primary');
      btn.disabled = true;
      try { await onSubmit(val ? val.values() : formObj(new FormData(form)), close); } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    d.showModal();
    const first = form.querySelector('input:not([type=hidden]),select,textarea');
    if (first) first.focus();
    return { close, el: d, form };
  }

  // ---------- CSV ----------
  const cell = (v) => {
    let s = String(v ?? '');
    // Stop spreadsheet programs from running cell text as a formula.
    if (/^[=\-@\t\r]/.test(s) || (/^\+/.test(s) && !/^\+\d+$/.test(s))) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const toCsv = (head, rows) => [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }


  // ---------- validation toolkit ----------
  const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));
  const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const hasCtrl = (v) => /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(String(v ?? ''));

  const nameErr = (v) => {
    const s = oneLine(v);
    if (!s) return 'Name is required';
    if (s.length > 100) return 'Name is too long (max 100 characters)';
    if (!/^\p{L}[\p{L}\p{M} .'’-]*$/u.test(s) || (s.match(/\p{L}/gu) || []).length < 2) {
      return "Use letters, spaces and . ' - only (at least 2 letters)";
    }
    return '';
  };

  // Same rules as the server: returns { value, error }.
  function normPhone(v) {
    const raw = String(v ?? '').trim();
    if (!raw) return { error: 'Phone number is required' };
    if (!/^\+?[\d\s\-()]+$/.test(raw)) return { error: 'Use digits, spaces, - and a leading + only' };
    const plus = raw.startsWith('+');
    let d = raw.replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    else if (d.length === 11 && d.startsWith('0') && !plus) d = d.slice(1);
    else if (plus) {
      return d.length >= 8 && d.length <= 15 ? { value: '+' + d } : { error: 'International numbers need 8 to 15 digits' };
    }
    return /^[6-9]\d{9}$/.test(d) ? { value: d }
      : { error: 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9 (or +country code for foreign numbers)' };
  }

  function moneyErr(v, { label = 'Amount', max = 10000000, allowZero = false, required = true } = {}) {
    const s = String(v ?? '').trim().replace(/,/g, '');
    if (!s) return required ? `${label} is required` : '';
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) return `${label} must be a number with at most 2 decimal places`;
    const n = Number(s);
    if (n === 0 && allowZero) return '';
    if (n <= 0) return `${label} must be greater than zero`;
    if (n > max) return max >= 10000000 ? `${label} is too large` : `${label} cannot be more than ${inr(max)}`;
    return '';
  }
  const lenErr = (v, max, label) => (String(v ?? '').length > max ? `${label} is too long (max ${max} characters)` : '');
  const toothErr = (v) => {
    const s = oneLine(v);
    if (!s) return '';
    return /^[0-9A-Za-z ,/-]{1,20}$/.test(s) ? '' : 'Use digits/letters, commas, / or - only (max 20 characters)';
  };
  const titleErr = (v, label) => {
    const s = oneLine(v);
    if (!s) return `${label} is required`;
    if (s.length < 2) return `${label} is too short`;
    if (s.length > 150) return `${label} is too long (max 150 characters)`;
    if (hasCtrl(s)) return `${label} has characters that are not allowed`;
    return /\p{L}/u.test(s) ? '' : `${label} must contain letters`;
  };

  // Inline error holder for a field: put it inside the <label>, after the input.
  const fe = (name) => `<small class="ferr" data-for="${name}" role="alert"></small>`;

  // Wires live validation to a form. spec: { field: (value, allValues) => errorText }.
  // fix: { field: cleanupFn } applied on blur and to the values returned on submit.
  function bindValidation(form, spec, fix = {}) {
    const touched = new Set();
    const raw = () => Object.fromEntries(new FormData(form));
    const one = (n) => {
      const el = form.elements[n];
      if (!el) return '';
      const v = el.type === 'checkbox' ? el.checked : el.value;
      const err = spec[n](v, raw());
      const out = form.querySelector(`.ferr[data-for="${n}"]`);
      if (out) out.textContent = err;
      el.setAttribute('aria-invalid', err ? 'true' : 'false');
      return err;
    };
    for (const n of Object.keys(spec)) {
      const el = form.elements[n];
      if (!el) continue;
      el.addEventListener('blur', () => {
        touched.add(n);
        if (!one(n) && fix[n] && el.type !== 'checkbox' && el.value) el.value = fix[n](el.value);
      });
      el.addEventListener('input', () => touched.forEach(one));
      el.addEventListener('change', () => touched.forEach(one));
    }
    return {
      recheck() { touched.forEach(one); },
      check() {
        let first = null;
        for (const n of Object.keys(spec)) { touched.add(n); if (one(n) && !first) first = n; }
        if (first) form.elements[first].focus();
        return !first;
      },
      values() {
        const o = raw();
        for (const n of Object.keys(fix)) if (typeof o[n] === 'string') o[n] = fix[n](o[n]);
        return o;
      },
    };
  }

  // ---------- router ----------
  let token = 0;
  const routes = {};

  async function route() {
    const my = ++token;
    const live = () => my === token;
    const [name, arg] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/');
    document.querySelectorAll('#nav a').forEach((a) => {
      a.classList.toggle('on', a.dataset.r === name || (name === 'patient' && a.dataset.r === 'search'));
    });
    document.getElementById('side').classList.remove('open');
    view.innerHTML = '<p class="muted pad">Loading…</p>';
    window.scrollTo(0, 0);
    try {
      await (routes[name] || routes.dashboard)(arg, live);
    } catch (e) {
      if (live()) view.innerHTML = `<div class="card bad">${esc(e.message)}</div>`;
    }
  }

  const stat = (label, value, cls = '') => `<div class="card stat"><div class="lbl">${esc(label)}</div><div class="val ${cls}">${value}</div></div>`;
  const patientLink = (id, name) => `<a href="#/patient/${esc(id)}">${esc(name)}</a>`;

  // ---------- dashboard ----------
  routes.dashboard = async (_, live) => {
    const d = await api('dashboard');
    if (!live()) return;
    const dues = d.top_dues.length
      ? `<div class="tablewrap"><table><tbody>${d.top_dues.map((p) => `<tr><td>${patientLink(p.id, p.name)}<div class="muted small">${esc(p.phone)}</div></td><td class="r bad-t"><strong>${inr(p.pending)}</strong></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">Nobody owes anything right now.</p>';
    const recent = d.recent_payments.length
      ? `<div class="tablewrap"><table><tbody>${d.recent_payments.map((p) => `<tr><td>${patientLink(p.patient_id, p.patients ? p.patients.name : 'Patient')}<div class="muted small">${dtt(p.paid_at)} · ${esc(p.mode)}</div></td><td class="r good-t"><strong>${inr(p.amount)}</strong></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">No payments recorded yet.</p>';
    view.innerHTML = `
      <h1>Dashboard</h1>
      <div class="cards">
        ${stat('Collected today', inr(d.today_total), 'good')}
        ${stat('Collected this month', inr(d.month_total))}
        ${stat('Total pending', inr(d.pending_total), 'bad')}
        ${stat('Patients with dues', d.dues_count)}
        ${stat('Total patients', d.patient_count)}
      </div>
      <div class="grid2">
        <section class="card"><h2>Highest pending</h2>${dues}<p><a href="#/unpaid">Full unpaid report →</a></p></section>
        <section class="card"><h2>Recent payments</h2>${recent}</section>
      </div>`;
  };

  // ---------- search ----------
  const patientRow = (p) => `
    <a class="row" href="#/patient/${esc(p.id)}">
      <div><strong>${esc(p.name)}</strong><span class="muted">${esc(p.phone)}</span></div>
      <div>${Number(p.pending) > 0 ? `<span class="pill bad">${inr(p.pending)} due</span>` : '<span class="pill good">No dues</span>'}</div>
    </a>`;

  routes.search = async (_, live) => {
    view.innerHTML = `
      <h1>Find patient</h1>
      <div class="card">
        <input id="q" type="search" class="big-input" maxlength="50" placeholder="Search by patient name or phone number" autocomplete="off">
        <p class="muted small">Showing recently registered patients until you start typing.</p>
        <div id="results" class="list"></div>
      </div>`;
    const q = document.getElementById('q');
    const out = document.getElementById('results');
    let timer;
    let seq = 0;
    const run = async () => {
      const my = ++seq;
      try {
        const d = await api('patients?q=' + encodeURIComponent(q.value.trim()));
        if (my !== seq || !live()) return;
        out.innerHTML = d.patients.length
          ? d.patients.map(patientRow).join('')
          : '<p class="muted">No patient found. <a href="#/register">Register new patient</a></p>';
      } catch (e) {
        if (my === seq) out.innerHTML = `<p class="err">${esc(e.message)}</p>`;
      }
    };
    q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
    q.focus();
    await run();
  };

  // ---------- register ----------
  const patientForm = (p = {}) => `
    <div class="fgrid">
      <label>Full name *<input name="name" maxlength="100" autocomplete="off" value="${esc(p.name)}">${fe('name')}</label>
      <label>Phone *<input name="phone" inputmode="tel" maxlength="20" placeholder="10-digit mobile number" value="${esc(p.phone)}">${fe('phone')}</label>
      <label>Age<input name="age" inputmode="numeric" maxlength="3" value="${esc(p.age)}">${fe('age')}</label>
      <label>Gender<select name="gender"><option value="">—</option>${['Male', 'Female', 'Other'].map((g) => `<option ${p.gender === g ? 'selected' : ''}>${g}</option>`).join('')}</select>${fe('gender')}</label>
      <label class="span2">Address<input name="address" maxlength="300" value="${esc(p.address)}">${fe('address')}</label>
      <label class="span2">Medical history / allergies<textarea name="medical_history" rows="3" maxlength="1000">${esc(p.medical_history)}</textarea>${fe('medical_history')}</label>
    </div>`;

  const patientSpec = () => ({
    name: nameErr,
    phone: (v) => normPhone(v).error || '',
    age: (v) => { const x = String(v).trim(); return !x || (/^\d{1,3}$/.test(x) && Number(x) <= 120) ? '' : 'Age must be a whole number from 0 to 120'; },
    gender: (v) => (['', 'Male', 'Female', 'Other'].includes(v) ? '' : 'Choose a valid option'),
    address: (v) => lenErr(v, 300, 'Address') || (hasCtrl(v) ? 'Address has characters that are not allowed' : ''),
    medical_history: (v) => lenErr(v, 1000, 'Medical history') || (hasCtrl(v) ? 'Medical history has characters that are not allowed' : ''),
  });
  const patientFix = { name: oneLine, phone: (v) => normPhone(v).value || v, address: oneLine };

  routes.register = async () => {
    view.innerHTML = `
      <h1>Register new patient</h1>
      <form id="f" class="card" novalidate>
        ${patientForm()}
        <label class="check"><input type="checkbox" name="consent"> The patient has been informed and agrees to their personal and health details being stored for treatment and billing.</label>
        ${fe('consent')}
        <p class="err" id="e" role="alert"></p>
        <button class="btn primary">Register patient</button>
      </form>`;
    const f = document.getElementById('f');
    const e = document.getElementById('e');
    const val = bindValidation(f, { ...patientSpec(), consent: (v) => (v ? '' : 'Patient consent is required to register') }, patientFix);
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      e.textContent = '';
      if (!val.check()) return;
      const btn = f.querySelector('button.primary');
      btn.disabled = true;
      const body = val.values();
      body.consent = f.elements.consent.checked;
      try {
        let r;
        try {
          r = await api('patients', { method: 'POST', body });
        } catch (ex) {
          if (ex.status !== 409) throw ex;
          if (confirm(`${ex.message}.\n\nPress OK to open the existing patient, or Cancel to register a separate new record.`)) {
            location.hash = '#/patient/' + ex.data.existing_id;
            return;
          }
          r = await api('patients', { method: 'POST', body: { ...body, force: true } });
        }
        toast('Patient registered');
        location.hash = '#/patient/' + r.patient.id;
      } catch (ex) {
        e.textContent = ex.message;
        btn.disabled = false;
      }
    });
  };

  // ---------- receipts ----------
  function printReceipt(p, pays, tMap, pendingAfter) {
    const w = window.open('', '_blank', 'width=720,height=900');
    if (!w) { toast('Allow pop-ups to print the receipt', true); return; }
    const total = pays.reduce((s, x) => s + Number(x.amount), 0);
    const rows = pays.map((x) => `<tr><td>${esc((tMap[x.treatment_id] || {}).title || 'Treatment')}</td><td class="r">${inr(x.amount)}</td></tr>`).join('');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(pays[0].receipt_no)}</title><style>
      body{font:14px/1.5 system-ui,Arial,sans-serif;margin:32px;color:#111}
      h1{margin:0;font-size:22px} .c{color:#555}
      table{width:100%;border-collapse:collapse;margin:18px 0} td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}
      .r{text-align:right} .tot{font-size:17px;font-weight:700} .sig{margin-top:70px;text-align:right}
    </style></head><body>
      <h1>${esc(CLINIC)}</h1><div class="c">Payment receipt</div><hr>
      <p><b>Receipt no:</b> ${esc(pays[0].receipt_no)}<br><b>Date:</b> ${esc(dtt(pays[0].paid_at))}<br>
      <b>Patient:</b> ${esc(p.name)} (${esc(p.phone)})<br><b>Payment mode:</b> ${esc(pays[0].mode)}</p>
      <table><tr><th>Towards</th><th class="r">Amount</th></tr>${rows}
      <tr><td class="tot">Total received</td><td class="r tot">${inr(total)}</td></tr></table>
      ${pendingAfter != null ? `<p>Pending balance after this payment: <b>${inr(pendingAfter)}</b></p>` : ''}
      <div class="sig">Authorised signature</div></body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
  }

  // ---------- patient page ----------
  routes.patient = async (id, live) => {
    if (!id) { location.hash = '#/search'; return; }
    const d = await api('patients?id=' + encodeURIComponent(id));
    if (!live()) return;
    const { patient: p, treatments, payments, totals } = d;
    const tMap = Object.fromEntries(treatments.map((t) => [t.id, t]));
    const openT = treatments.filter((t) => t.status === 'open' && Number(t.balance) > 0);
    const pending = Number(totals.pending);

    const treatRows = treatments.length ? treatments.slice().reverse().map((t) => `
      <tr>
        <td>${dt(t.created_at)}</td>
        <td><strong>${esc(t.title)}</strong>${t.tooth ? ` <span class="muted">· tooth ${esc(t.tooth)}</span>` : ''}${t.details ? `<div class="muted small">${esc(t.details)}</div>` : ''}</td>
        <td class="r">${inr(t.estimate)}</td><td class="r">${inr(t.paid)}</td><td class="r"><strong>${inr(t.balance)}</strong></td>
        <td><span class="pill ${t.status === 'open' ? 'warn' : 'good'}">${t.status === 'open' ? 'In progress' : 'Closed'}</span></td>
        <td class="noprint"><button class="btn small ghost" data-edit-t="${esc(t.id)}">Edit</button></td>
      </tr>`).join('') : '<tr><td colspan="7" class="muted">No treatments yet. Use “Start new treatment”.</td></tr>';

    const payRows = payments.length ? payments.map((x) => `
      <tr class="${x.voided_at ? 'void' : ''}">
        <td>#${esc(x.receipt_no)}</td><td>${dtt(x.paid_at)}</td>
        <td>${esc((tMap[x.treatment_id] || {}).title || '')}</td>
        <td>${esc(x.mode)}${x.note ? `<div class="muted small">${esc(x.note)}</div>` : ''}</td>
        <td class="r">${inr(x.amount)}</td>
        <td class="noprint nostrike">${x.voided_at
          ? `<span class="muted small">Cancelled: ${esc(x.void_reason)}</span>`
          : `<button class="btn small ghost" data-receipt="${esc(x.receipt_no)}">Receipt</button> <button class="btn small danger" data-void="${esc(x.id)}">Cancel</button>`}</td>
      </tr>`).join('') : '<tr><td colspan="6" class="muted">No payments yet.</td></tr>';

    const payBlock = pending > 0 ? `
      <form id="payf" class="payform" novalidate>
        <label>Amount received (₹) *<input name="amount" inputmode="decimal" autocomplete="off" placeholder="up to ${inr(pending)}">${fe('amount')}</label>
        <label>Mode of payment *<select name="mode">${modeOptions('Cash')}</select>${fe('mode')}</label>
        <label>Apply to<select name="treatment_id"><option value="" data-bal="${pending.toFixed(2)}">Oldest treatment first</option>${openT.map((t) => `<option value="${esc(t.id)}" data-bal="${Number(t.balance).toFixed(2)}">${esc(t.title)} (${inr(t.balance)} due)</option>`).join('')}</select></label>
        <label>Note<input name="note" maxlength="200" placeholder="optional">${fe('note')}</label>
        <p class="err" id="payerr" role="alert" style="grid-column:1/-1"></p>
        <div class="actions"><button type="button" class="btn ghost" id="payfull">Fill full balance</button><button class="btn primary">Save payment</button></div>
      </form>` : '<p class="muted">Nothing pending. All treatments are settled.</p>';

    view.innerHTML = `
      <div class="head">
        <div class="grow">
          <h1>${esc(p.name)}</h1>
          <div class="muted">${esc(p.phone)}${p.age != null ? ` · ${esc(p.age)} yrs` : ''}${p.gender ? ` · ${esc(p.gender)}` : ''}${p.address ? ` · ${esc(p.address)}` : ''}</div>
          <div class="muted small">Registered ${dt(p.created_at)}${p.consent_at ? ' · consent recorded' : ' · <span class="bad-t">no consent recorded</span>'}</div>
        </div>
        <div class="actions noprint">
          <button class="btn" id="editp">Edit details</button>
          <button class="btn primary" id="newt">Start new treatment</button>
        </div>
      </div>
      ${p.medical_history ? `<div class="alert"><strong>Medical history / allergies:</strong> ${esc(p.medical_history)}</div>` : ''}
      <div class="cards">
        ${stat('Total estimate', inr(totals.estimate))}
        ${stat('Total paid', inr(totals.paid), 'good')}
        ${stat('Pending balance', inr(pending), pending > 0 ? 'bad' : 'good')}
      </div>
      <section class="card"><h2>Treatment records</h2>
        <div class="tablewrap"><table><thead><tr><th>Started</th><th>Treatment</th><th class="r">Estimate</th><th class="r">Paid</th><th class="r">Balance</th><th>Status</th><th class="noprint"></th></tr></thead><tbody>${treatRows}</tbody></table></div>
      </section>
      <section class="card"><h2>Payment history</h2>
        <div class="tablewrap"><table><thead><tr><th>Receipt</th><th>Date</th><th>Treatment</th><th>Mode</th><th class="r">Amount</th><th class="noprint"></th></tr></thead><tbody>${payRows}</tbody></table></div>
      </section>
      <section class="card noprint"><h2>Pending balance</h2>
        <div class="pendingbar"><div class="pending ${pending > 0 ? 'bad-t' : 'good-t'}">${inr(pending)}</div>
        <span class="muted">${pending > 0 ? 'Record a payment below. It is deducted from the pending amount, and a treatment closes when its balance reaches ₹0.' : ''}</span></div>
        ${payBlock}
      </section>`;

    document.getElementById('editp').addEventListener('click', () => editPatient(p));
    document.getElementById('newt').addEventListener('click', () => newTreatment(p, pending));
    view.querySelectorAll('[data-edit-t]').forEach((b) => b.addEventListener('click', () => editTreatment(tMap[b.dataset.editT])));
    view.querySelectorAll('[data-receipt]').forEach((b) => b.addEventListener('click', () => {
      printReceipt(p, payments.filter((x) => String(x.receipt_no) === b.dataset.receipt && !x.voided_at), tMap, null);
    }));
    view.querySelectorAll('[data-void]').forEach((b) => b.addEventListener('click', () => voidPayment(b.dataset.void)));

    const payf = document.getElementById('payf');
    if (payf) {
      const apply = payf.elements.treatment_id;
      const maxBal = () => Number(apply.selectedOptions[0].dataset.bal);
      const val = bindValidation(payf, {
        amount: (v) => moneyErr(v, { label: 'Amount', max: maxBal() }),
        mode: (v) => (MODES.includes(v) ? '' : 'Choose a payment mode'),
        note: (v) => lenErr(v, 200, 'Note') || (hasCtrl(v) ? 'Note has characters that are not allowed' : ''),
      }, { note: oneLine });
      // One key per unchanged form: a double click or a retry after a dropped connection is
      // recognised by the server and recorded only once. Any edit to the form gets a new key.
      apply.addEventListener('change', () => val.recheck());   // the limit depends on the chosen treatment
      let payKey = uid();
      const newKey = () => { payKey = uid(); };
      payf.addEventListener('input', newKey);
      payf.addEventListener('change', newKey);
      document.getElementById('payfull').addEventListener('click', () => {
        payf.elements.amount.value = maxBal().toFixed(2);
        payf.elements.amount.dispatchEvent(new Event('input', { bubbles: true }));
      });
      payf.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const err = document.getElementById('payerr');
        err.textContent = '';
        if (!val.check()) return;
        const btn = payf.querySelector('.btn.primary');
        btn.disabled = true;
        const f = val.values();
        try {
          const r = await api('payments', { method: 'POST', body: {
            patient_id: p.id, amount: f.amount, mode: f.mode, note: f.note,
            treatment_id: f.treatment_id || null, request_key: payKey,
          } });
          await route();
          const m = modal('Payment saved',
            `<p><strong>${inr(r.total)}</strong> received by ${esc(f.mode)}.</p><p>Pending balance now: <strong>${inr(r.pending_after)}</strong>${r.pending_after <= 0 ? ' — all settled' : ''}.</p>`,
            { cancel: 'Close' });
          const pr = document.createElement('button');
          pr.type = 'button'; pr.className = 'btn primary'; pr.textContent = 'Print receipt';
          pr.addEventListener('click', () => printReceipt(p, r.payments, tMap, r.pending_after));
          m.el.querySelector('.mfoot').appendChild(pr);
        } catch (ex) {
          err.textContent = ex.message;
          btn.disabled = false;
        }
      });
    }
  };

  function editPatient(p) {
    modal('Edit patient details', patientForm(p), {
      wide: true,
      spec: patientSpec(),
      fix: patientFix,
      onSubmit: async (f, close) => {
        await api('patients', { method: 'PUT', body: { ...f, id: p.id } });
        close(); toast('Details updated'); route();
      },
    });
  }

  const moneyNum = (v) => Number(String(v ?? '').trim().replace(/,/g, ''));

  function newTreatment(p, pending) {
    const note = pending > 0
      ? `This patient already has <strong>${inr(pending)}</strong> pending. The new treatment will be added to the same ledger.`
      : 'This patient has no pending amount, so a new ledger entry will be created.';
    // Keys make a double click or a retry harmless (see the payment form).
    const keys = { t: uid(), a: uid() };
    const m = modal('Start new treatment', `
      <p class="muted">${note}</p>
      <label>Treatment / procedure *<input name="title" maxlength="150" placeholder="e.g. Root canal, Crown, Scaling">${fe('title')}</label>
      <div class="fgrid">
        <label>Tooth number<input name="tooth" maxlength="20" placeholder="optional, e.g. 36">${fe('tooth')}</label>
        <label>Estimated cost (₹) *<input name="estimate" inputmode="decimal" autocomplete="off">${fe('estimate')}</label>
      </div>
      <label>Details / treatment plan<textarea name="details" rows="3" maxlength="1000"></textarea>${fe('details')}</label>
      <div class="fgrid">
        <label>Advance paid today (₹)<input name="advance" inputmode="decimal" autocomplete="off" placeholder="optional">${fe('advance')}</label>
        <label>Mode of advance<select name="mode">${modeOptions('Cash')}</select>${fe('mode')}</label>
      </div>`, {
      submit: 'Save treatment',
      spec: {
        title: (v) => titleErr(v, 'Treatment'),
        tooth: toothErr,
        estimate: (v) => moneyErr(v, { label: 'Estimated cost' }),
        details: (v) => lenErr(v, 1000, 'Details') || (hasCtrl(v) ? 'Details have characters that are not allowed' : ''),
        advance: (v, all) => moneyErr(v, { label: 'Advance', allowZero: true, required: false })
          || (String(v).trim() && !moneyErr(all.estimate, { label: 'x' }) && moneyNum(v) > moneyNum(all.estimate)
            ? 'Advance cannot be more than the estimated cost' : ''),
        mode: (v) => (MODES.includes(v) ? '' : 'Choose a payment mode'),
      },
      fix: { title: oneLine, tooth: oneLine },
      onSubmit: async (f, close) => {
        const advance = moneyNum(f.advance || '0');
        const r = await api('treatments', { method: 'POST', body: {
          patient_id: p.id, title: f.title, tooth: f.tooth, details: f.details, estimate: f.estimate, request_key: keys.t,
        } });
        if (advance > 0) {
          try {
            await api('payments', { method: 'POST', body: {
              patient_id: p.id, amount: f.advance, mode: f.mode, treatment_id: r.treatment.id, note: 'Advance', request_key: keys.a,
            } });
          } catch (ex) {
            close(); route();
            toast(`Treatment saved, but the advance was not recorded: ${ex.message}`, true);
            return;
          }
        }
        close();
        toast(r.added_to_existing_ledger ? 'Treatment added to the existing ledger' : 'New ledger created for this treatment');
        route();
      },
    });
    const renew = () => { keys.t = uid(); keys.a = uid(); };
    m.form.addEventListener('input', renew);
    m.form.addEventListener('change', renew);
  }

  function editTreatment(t) {
    modal('Edit treatment', `
      <label>Treatment / procedure *<input name="title" maxlength="150" value="${esc(t.title)}">${fe('title')}</label>
      <div class="fgrid">
        <label>Tooth number<input name="tooth" maxlength="20" value="${esc(t.tooth)}">${fe('tooth')}</label>
        <label>Estimated cost (₹) *<input name="estimate" inputmode="decimal" autocomplete="off" value="${esc(t.estimate)}">${fe('estimate')}</label>
      </div>
      <label>Details<textarea name="details" rows="3" maxlength="1000">${esc(t.details)}</textarea>${fe('details')}</label>
      <p class="muted small">Already paid: ${inr(t.paid)}. The estimate cannot be set below this.</p>`, {
      spec: {
        title: (v) => titleErr(v, 'Treatment'),
        tooth: toothErr,
        estimate: (v) => moneyErr(v, { label: 'Estimate' })
          || (moneyNum(v) < Number(t.paid) ? `Estimate cannot be less than the ${inr(t.paid)} already paid` : ''),
        details: (v) => lenErr(v, 1000, 'Details') || (hasCtrl(v) ? 'Details have characters that are not allowed' : ''),
      },
      fix: { title: oneLine, tooth: oneLine },
      onSubmit: async (f, close) => {
        await api('treatments', { method: 'PUT', body: { ...f, id: t.id } });
        close(); toast('Treatment updated'); route();
      },
    });
  }

  function voidPayment(id) {
    modal('Cancel this payment?', `
      <p class="muted">Use this only for a payment entered by mistake. It stays in the history, marked as cancelled, and the amount goes back to the pending balance.</p>
      <label>Reason *<input name="reason" maxlength="200" placeholder="e.g. Wrong amount entered">${fe('reason')}</label>`, {
      submit: 'Cancel payment',
      spec: {
        reason: (v) => {
          const x = oneLine(v);
          return x.length < 3 ? 'Please give a reason (at least 3 characters)'
            : x.length > 200 ? 'Reason is too long (max 200 characters)'
            : hasCtrl(x) ? 'Reason has characters that are not allowed' : '';
        },
      },
      fix: { reason: oneLine },
      onSubmit: async (f, close) => {
        await api('payments', { method: 'POST', body: { action: 'void', id, reason: f.reason } });
        close(); toast('Payment cancelled'); route();
      },
    });
  }

  // ---------- unpaid report ----------
  routes.unpaid = async (_, live) => {
    const d = await api('reports?type=unpaid');
    if (!live()) return;
    view.innerHTML = `
      <h1>Unpaid patients report</h1>
      <div class="print-only"><strong>${esc(CLINIC)}</strong> · generated ${esc(dtt(d.generated_at))}</div>
      <div class="toolbar noprint">
        <label class="grow">Filter by name or phone<input id="flt" type="search" maxlength="50"></label>
        <label>Minimum pending (₹)<input id="min" inputmode="decimal" value="0" autocomplete="off"><small class="ferr" id="minerr"></small></label>
        <label>Sort by<select id="srt"><option value="amt">Highest pending</option><option value="age">Waiting longest</option><option value="name">Name</option></select></label>
        <button class="btn" id="prt">Print</button>
        <button class="btn primary" id="csv">Download CSV</button>
      </div>
      <section class="card"><div class="tablewrap"><table>
        <thead><tr><th>#</th><th>Patient</th><th>Phone</th><th class="r">Estimate</th><th class="r">Paid</th><th class="r">Pending</th><th>Last payment</th><th class="r">Days pending</th></tr></thead>
        <tbody id="tb"></tbody><tfoot id="tf"></tfoot></table></div></section>`;

    let shown = [];
    const draw = () => {
      const q = document.getElementById('flt').value.trim().toLowerCase();
      const minRaw = document.getElementById('min').value.trim().replace(/,/g, '');
      const minBad = minRaw !== '' && !/^\d{1,8}(\.\d{1,2})?$/.test(minRaw);
      document.getElementById('minerr').textContent = minBad ? 'Enter a plain amount like 5000' : '';
      const min = minBad ? 0 : Number(minRaw || 0);
      const sort = document.getElementById('srt').value;
      shown = d.rows.filter((r) => Number(r.pending) >= min && (!q || `${r.name} ${r.phone}`.toLowerCase().includes(q)));
      shown.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name)
        : sort === 'age' ? new Date(a.oldest_open) - new Date(b.oldest_open)
        : Number(b.pending) - Number(a.pending));
      document.getElementById('tb').innerHTML = shown.length ? shown.map((r, i) => `
        <tr><td>${i + 1}</td><td>${patientLink(r.id, r.name)}</td><td>${esc(r.phone)}</td>
        <td class="r">${inr(r.total_estimate)}</td><td class="r">${inr(r.total_paid)}</td>
        <td class="r bad-t"><strong>${inr(r.pending)}</strong></td>
        <td>${r.last_payment_at ? dt(r.last_payment_at) : 'Never'}</td><td class="r">${daysSince(r.oldest_open) ?? '—'}</td></tr>`).join('')
        : '<tr><td colspan="8" class="muted">No unpaid patients match.</td></tr>';
      const total = shown.reduce((s, r) => s + Number(r.pending), 0);
      document.getElementById('tf').innerHTML = `<tr><td colspan="5">${shown.length} patient(s)</td><td class="r">${inr(total)}</td><td colspan="2"></td></tr>`;
    };
    ['flt', 'min', 'srt'].forEach((i) => document.getElementById(i).addEventListener('input', draw));
    document.getElementById('prt').addEventListener('click', () => window.print());
    document.getElementById('csv').addEventListener('click', () => download(`unpaid-patients-${todayStr()}.csv`, toCsv(
      ['Patient', 'Phone', 'Total estimate', 'Total paid', 'Pending', 'Last payment', 'Days pending'],
      shown.map((r) => [r.name, r.phone, r.total_estimate, r.total_paid, r.pending, r.last_payment_at ? dt(r.last_payment_at) : 'Never', daysSince(r.oldest_open) ?? '']))));
    draw();
  };

  // ---------- collections report ----------
  routes.collections = async (_, live) => {
    const today = todayStr();
    view.innerHTML = `
      <h1>Collections report</h1>
      <div class="print-only"><strong>${esc(CLINIC)}</strong></div>
      <div class="toolbar noprint">
        <label>From<input id="from" type="date" value="${today.slice(0, 8)}01"></label>
        <label>To<input id="to" type="date" value="${today}"></label>
        <button class="btn primary" id="go">Show</button>
        <button class="btn" id="prt">Print</button>
        <button class="btn" id="csv">Download CSV</button>
      </div>
      <p class="err noprint" id="rerr" role="alert"></p>
      <div id="out"></div>`;
    let last = null;
    const realDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
    const rangeErr = () => {
      const a = document.getElementById('from').value;
      const b = document.getElementById('to').value;
      if (!a || !b) return 'Choose both a start and an end date';
      if (!realDate(a) || !realDate(b)) return 'Enter real dates';
      if (a > b) return 'The start date is after the end date';
      if ((Date.parse(b) - Date.parse(a)) / 86400000 > 366) return 'Choose a range of one year or less';
      return '';
    };
    const load = async () => {
      const out = document.getElementById('out');
      const bad = rangeErr();
      document.getElementById('rerr').textContent = bad;
      if (bad) return;
      out.innerHTML = '<p class="muted">Loading…</p>';
      try {
        const d = await api(`reports?type=collections&from=${document.getElementById('from').value}&to=${document.getElementById('to').value}`);
        if (!live()) return;
        last = d;
        const modes = Object.entries(d.by_mode).map(([m, v]) => stat(m, inr(v))).join('');
        out.innerHTML = `
          <div class="print-only">Period: ${esc(d.from)} to ${esc(d.to)}</div>
          <div class="cards">${stat('Total collected', inr(d.total), 'good')}${modes}</div>
          <section class="card"><div class="tablewrap"><table>
            <thead><tr><th>Receipt</th><th>Date</th><th>Patient</th><th>Treatment</th><th>Mode</th><th class="r">Amount</th></tr></thead>
            <tbody>${d.rows.length ? d.rows.map((r) => `<tr><td>#${esc(r.receipt_no)}</td><td>${dtt(r.paid_at)}</td><td>${patientLink(r.patient_id, r.patients ? r.patients.name : '')}</td><td>${esc(r.treatments ? r.treatments.title : '')}</td><td>${esc(r.mode)}</td><td class="r">${inr(r.amount)}</td></tr>`).join('') : '<tr><td colspan="6" class="muted">No payments in this period.</td></tr>'}</tbody>
            <tfoot><tr><td colspan="5">${d.rows.length} payment(s)</td><td class="r">${inr(d.total)}</td></tr></tfoot></table></div></section>`;
      } catch (e) {
        out.innerHTML = `<div class="card bad">${esc(e.message)}</div>`;
      }
    };
    document.getElementById('go').addEventListener('click', load);
    document.getElementById('prt').addEventListener('click', () => window.print());
    document.getElementById('csv').addEventListener('click', () => {
      if (!last) return;
      download(`collections-${last.from}-to-${last.to}.csv`, toCsv(
        ['Receipt', 'Date', 'Patient', 'Phone', 'Treatment', 'Mode', 'Amount', 'Note'],
        last.rows.map((r) => [r.receipt_no, dtt(r.paid_at), r.patients && r.patients.name, r.patients && r.patients.phone, r.treatments && r.treatments.title, r.mode, r.amount, r.note])));
    });
    await load();
  };

  // ---------- backup ----------
  routes.backup = async () => {
    view.innerHTML = `
      <h1>Backup data</h1>
      <section class="card">
        <p>Download a copy of every patient, treatment and payment as spreadsheet (CSV) files. Do this once a week and keep the files somewhere private, such as a password-protected folder or drive.</p>
        <p class="muted small">Your browser may ask permission to download several files.</p>
        <button class="btn primary" id="bk">Download backup</button>
        <p class="err" id="e"></p>
      </section>`;
    document.getElementById('bk').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      document.getElementById('e').textContent = '';
      try {
        const d = await api('export');
        const pm = Object.fromEntries(d.patients.map((p) => [p.id, p]));
        const tm = Object.fromEntries(d.treatments.map((t) => [t.id, t]));
        const stamp = todayStr();
        const files = [
          [`patients-${stamp}.csv`, toCsv(['Name', 'Phone', 'Age', 'Gender', 'Address', 'Medical history', 'Consent given', 'Registered'],
            d.patients.map((p) => [p.name, p.phone, p.age, p.gender, p.address, p.medical_history, p.consent_at ? 'Yes' : 'No', p.created_at]))],
          [`treatments-${stamp}.csv`, toCsv(['Patient', 'Phone', 'Treatment', 'Tooth', 'Details', 'Estimate', 'Status', 'Started', 'Closed'],
            d.treatments.map((t) => { const p = pm[t.patient_id] || {}; return [p.name, p.phone, t.title, t.tooth, t.details, t.estimate, t.status, t.created_at, t.closed_at]; }))],
          [`payments-${stamp}.csv`, toCsv(['Receipt', 'Date', 'Patient', 'Phone', 'Treatment', 'Amount', 'Mode', 'Note', 'Cancelled', 'Cancel reason'],
            d.payments.map((x) => { const p = pm[x.patient_id] || {}; const t = tm[x.treatment_id] || {}; return [x.receipt_no, x.paid_at, p.name, p.phone, t.title, x.amount, x.mode, x.note, x.voided_at ? 'Yes' : '', x.void_reason]; }))],
        ];
        files.forEach(([name, text], i) => setTimeout(() => download(name, text), i * 500));
        toast(`Backup downloaded: ${d.patients.length} patients, ${d.payments.length} payments`);
      } catch (ex) {
        document.getElementById('e').textContent = ex.message;
      } finally {
        btn.disabled = false;
      }
    });
  };

  // ---------- start ----------
  document.getElementById('menu').addEventListener('click', () => document.getElementById('side').classList.toggle('open'));
  document.getElementById('logout').addEventListener('click', async () => {
    try { await api('logout', { method: 'POST' }); } catch { /* ignore */ }
    location.replace('/');
  });
  window.addEventListener('hashchange', route);

  (async () => {
    try {
      const s = await api('session');
      CLINIC = s.clinic || CLINIC;
      document.getElementById('brand').textContent = CLINIC;
      document.getElementById('brandTop').textContent = CLINIC;
      document.title = CLINIC;
    } catch { return; }
    route();
  })();
})();
