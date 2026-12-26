/**
 * Clinic onboarding (first sign-in) and the Clinic Profile page.
 *
 * - After sign-in, ClinicProfile.onSignedIn() asks the backend for the doctor's clinic.
 *   No clinic, or an unfinished draft, opens the five-step onboarding. A completed profile never shows it again.
 * - Each Continue saves a draft (PUT /api/clinic/profile/draft), so a refresh or logout resumes where the doctor left.
 * - Save Clinic Profile / Save Changes sends everything to PUT /api/clinic/profile, which checks the mandatory fields.
 * - The Profile page (top-right menu > Clinic Profile) shows every section with Edit Profile.
 */
(function () {
  'use strict';

  /* ---------------- catalogues ---------------- */
  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var CLINIC_TYPES = ['Physiotherapy clinic', 'Multi-speciality rehabilitation centre', 'Sports injury clinic',
    'Neuro rehabilitation centre', 'Paediatric therapy centre', 'Hospital physiotherapy department',
    'Home-care physiotherapy', 'Wellness & fitness centre', 'Other'];
  var STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana',
    'Himachal Pradesh', 'Jammu & Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Madhya Pradesh', 'Maharashtra',
    'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
    'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Chandigarh', 'Other'];
  var SERVICES = ['Orthopaedic', 'Neurological', 'Sports', 'Paediatric', 'Geriatric', 'Post-operative',
    'Cardiopulmonary rehabilitation', 'Pain management', "Women's health", 'Vestibular rehabilitation', 'Manual therapy',
    'Dry needling', 'Kinesio taping', 'Cupping therapy', 'Spinal rehabilitation', 'Hand therapy',
    'Ergonomic assessment', 'Lymphoedema management', 'Obesity & lifestyle', 'Hydrotherapy'];
  var AMENITIES = ['Exercise area', 'Waiting area', 'Washroom', 'Wheelchair accessibility', 'Parking', 'Drinking water',
    'Air conditioning', 'Changing room', 'Lift / elevator', 'Ramp access', 'Reception desk', 'Wi-Fi',
    'Separate female treatment area', 'Hydrotherapy pool'];
  var EQUIPMENT = [
    ['Electrotherapy', ['TENS', 'IFT', 'Ultrasound therapy', 'Muscle stimulator (EMS)', 'Shortwave diathermy', 'Laser therapy',
      'Shockwave therapy', 'Hot pack / hydrocollator', 'Cold therapy unit', 'Wax bath']],
    ['Traction & tables', ['Cervical traction', 'Lumbar traction', 'Treatment bed', 'Tilt table', 'Hi-lo couch']],
    ['Exercise', ['Treadmill', 'Exercise bike', 'Cross trainer', 'Weights / dumbbells', 'Resistance bands', 'Swiss ball',
      'Medicine ball', 'Wall bars', 'Shoulder wheel', 'Pulley system', 'CPM machine']],
    ['Balance & mobility', ['Balance board', 'Wobble board', 'BOSU ball', 'Parallel bars', 'Walker', 'Crutches',
      'Wheelchair', 'Stair trainer']],
    ['Assessment', ['Goniometer', 'Dynamometer', 'Pulse oximeter', 'BP monitor', 'Weighing scale', 'Reflex hammer']]
  ];
  var EQ_CATS = EQUIPMENT.map(function (c) { return c[0]; }).concat(['Other']);
  var STAFF = [
    ['physiotherapists', 'Physiotherapists', '🩺', 'Required: at least 1'],
    ['doctors', 'Doctors', '👨‍⚕️', ''],
    ['rehab_assistants', 'Rehabilitation assistants', '🤝', ''],
    ['support_staff', 'Support staff', '🧹', ''],
    ['receptionists', 'Receptionists', '💁', ''],
    ['admin_staff', 'Administrative staff', '🗂️', '']
  ];
  var ROLES = ['Physiotherapist', 'Doctor', 'Rehabilitation assistant', 'Support staff', 'Receptionist', 'Administrative staff', 'Other'];
  var TRASH = [[7, '7 days'], [15, '15 days'], [30, '1 month'], [60, '2 months'], [90, '3 months'], [180, '6 months']];
  var STEPS = [
    { t: 'Clinic', h: 'Clinic information', p: 'The basics patients and your team will see. You can change these later from Profile.' },
    { t: 'Services', h: 'Clinical services', p: 'Pick the services you offer, add your own, and set home visits and daily capacity.' },
    { t: 'Facilities', h: 'Infrastructure & amenities', p: 'Rooms and facilities at the clinic, and how prepared you are for emergencies.' },
    { t: 'Equipment', h: 'Equipment inventory', p: 'Tick what you have and set quantities. Add anything that is not on the list.' },
    { t: 'Team', h: 'Workforce', p: 'How many people work at the clinic. Add named staff now or later.' }
  ];

  /* ---------------- state ---------------- */
  var S = { profile: null, data: null, step: 1, mode: 'onboard', root: null, errors: {}, open: {}, eqSearch: '',
    svcSearch: '', saving: false, savedAt: '', userId: '' };

  function $(sel, r) { return (r || document).querySelector(sel); }
  function esc(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function currentUser() { try { return window.currentUser || JSON.parse(localStorage.getItem('mb_user') || 'null') || {}; } catch (e) { return {}; } }
  function cacheKey() { return 'mb_clinic_profile'; }

  function blank(user) {
    user = user || {};
    return {
      clinic: { name: user.clinic_name || '', type: 'Physiotherapy clinic', address: '', city: '', state: '', pincode: '',
        phone: user.phone || user.phone_number || '', email: user.email || '', website: '',
        working_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], opening_time: '09:00', closing_time: '19:00',
        break_start: '', break_end: '', holidays: [] },
      services: { selected: [], custom: [] },
      infrastructure: { treatment_rooms: 1, consultation_rooms: 1, area_sq_ft: 0, amenities: ['Waiting area', 'Washroom'], custom_amenities: [] },
      equipment: [],
      staff_counts: { physiotherapists: 1, doctors: 0, rehab_assistants: 0, support_staff: 0, receptionists: 0, admin_staff: 0 },
      staff: [],
      credentials: { registration_number: '', registration_authority: '', owner_qualification: '', council_registration: '', established_year: 0, gst_number: '' },
      emergency: { first_aid_kit: true, fire_extinguisher: false, oxygen_cylinder: false, aed: false, cpr_trained_staff: false, emergency_contact: '', nearest_hospital: '' },
      home_visit: { available: false, radius_km: 0, fee: 0 },
      capacity: { patients_per_day: 20, session_duration_mins: 60, concurrent_patients: 2 },
      trash_days: 60
    };
  }

  /** Server record -> editable data, filling any section the record lacks with defaults. */
  function toData(p) {
    var d = blank(currentUser());
    if (!p) return d;
    ['clinic', 'services', 'infrastructure', 'staff_counts', 'credentials', 'emergency', 'home_visit', 'capacity'].forEach(function (k) {
      if (p[k]) Object.keys(p[k]).forEach(function (f) { if (p[k][f] !== null && p[k][f] !== undefined) d[k][f] = p[k][f]; });
    });
    if (p.trash_days) d.trash_days = p.trash_days;
    d.equipment = (p.equipment || []).map(function (e) { return { name: e.name, category: e.category || '', quantity: e.quantity, custom: !!e.custom }; });
    d.staff = (p.staff || []).map(function (m) { return Object.assign({ name: '', role: 'Physiotherapist', qualification: '', phone: '', email: '', experience_years: 0 }, m); });
    return d;
  }

  function getPath(path) { return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, S.data); }
  function setPath(path, v) {
    var ks = path.split('.'), o = S.data;
    for (var i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = v;
  }

  /* ---------------- validation (mirrors the backend) ---------------- */
  var PHONE = /^\+?[0-9][0-9 \-]{6,18}$/, EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  function validate(step) {
    var d = S.data, c = d.clinic, e = {};
    function need(ok, f, m) { if (!ok && !e[f]) e[f] = m; }
    if (!step || step === 1) {
      need(c.name.trim(), 'clinic.name', 'Clinic name is required.');
      need(c.type, 'clinic.type', 'Choose a clinic type.');
      need(c.address.trim(), 'clinic.address', 'Address is required.');
      need(c.city.trim(), 'clinic.city', 'City is required.');
      need(c.phone.trim(), 'clinic.phone', 'Contact number is required.');
      if (c.phone.trim()) need(PHONE.test(c.phone.trim()), 'clinic.phone', 'Enter a valid phone number.');
      if (c.email.trim()) need(EMAIL.test(c.email.trim()), 'clinic.email', 'Enter a valid email, like clinic@example.com.');
      need(c.working_days.length, 'clinic.working_days', 'Pick at least one working day.');
      need(c.opening_time, 'clinic.opening_time', 'Opening time is required.');
      need(c.closing_time, 'clinic.closing_time', 'Closing time is required.');
      if (c.opening_time && c.closing_time) need(c.closing_time > c.opening_time, 'clinic.closing_time', 'Closing time must be after opening time.');
      if (!!c.break_start !== !!c.break_end) need(false, 'clinic.break_end', 'Give both break start and end, or neither.');
      else if (c.break_start) need(c.break_end > c.break_start, 'clinic.break_end', 'Break end must be after break start.');
      if (d.emergency.emergency_contact) need(PHONE.test(d.emergency.emergency_contact), 'emergency.emergency_contact', 'Enter a valid phone number.');
    }
    if (!step || step === 2) need(d.services.selected.length + d.services.custom.length, 'services', 'Pick at least one clinical service.');
    if (!step || step === 3) {
      need(d.infrastructure.treatment_rooms >= 1, 'infrastructure.treatment_rooms', 'Enter at least one treatment room.');
      if (d.emergency.emergency_contact) need(PHONE.test(d.emergency.emergency_contact), 'emergency.emergency_contact', 'Enter a valid phone number.');
    }
    if (!step || step === 5) {
      need(d.staff_counts.physiotherapists >= 1, 'staff_counts.physiotherapists', 'Enter at least one physiotherapist.');
      d.staff.forEach(function (m, i) {
        need(m.name.trim(), 'staff.' + i + '.name', 'Name is required.');
        if (m.phone) need(PHONE.test(m.phone), 'staff.' + i + '.phone', 'Enter a valid phone number.');
        if (m.email) need(EMAIL.test(m.email), 'staff.' + i + '.email', 'Enter a valid email.');
      });
    }
    return e;
  }
  var FIELD_STEP = { clinic: 1, services: 2, home_visit: 2, capacity: 2, infrastructure: 3, emergency: 3, equipment: 4, staff_counts: 5, staff: 5, credentials: 1 };

  /** What the API gets: trimmed strings, staff rows without a name dropped from drafts. */
  function payload(forDraft) {
    var d = clone(S.data);
    function trim(o) { Object.keys(o).forEach(function (k) { if (typeof o[k] === 'string') o[k] = o[k].trim(); }); }
    ['clinic', 'credentials', 'emergency'].forEach(function (k) { trim(d[k]); });
    d.staff.forEach(trim);
    if (forDraft) {
      d.staff = d.staff.filter(function (m) { return m.name; });
      if (d.clinic.phone && !PHONE.test(d.clinic.phone)) d.clinic.phone = '';
      if (d.clinic.email && !EMAIL.test(d.clinic.email)) d.clinic.email = '';
      if (d.emergency.emergency_contact && !PHONE.test(d.emergency.emergency_contact)) d.emergency.emergency_contact = '';
      d.staff.forEach(function (m) { if (m.phone && !PHONE.test(m.phone)) m.phone = ''; if (m.email && !EMAIL.test(m.email)) m.email = ''; });
    }
    // The version this screen loaded: if a colleague saved in between, the server refuses (409 stale_version)
    if (S.profile && typeof S.profile.version === 'number' && !S.profile.legacy) d.version = S.profile.version;
    return d;
  }

  /* ---------------- API ---------------- */
  // api.js declares `const API` (a global binding, not a window property)
  function apiClient() { return typeof API !== 'undefined' ? API : window.API; }
  function api(method, path, body) {
    return apiClient()._fetch('/clinic' + path, method, body === undefined ? null : body);
  }

  /* ---------------- small builders ---------------- */
  function req(isReq) { return isReq ? '<span class="cp-req" aria-hidden="true">*</span>' : ''; }
  function field(path, label, inner, opts) {
    opts = opts || {};
    var err = S.errors[path] || '';
    return '<div class="cp-f' + (err ? ' bad' : '') + (opts.full ? ' full' : '') + '" data-field="' + path + '">' +
      (label ? '<label for="cp-' + path.replace(/\./g, '-') + '">' + esc(label) + req(opts.req) + '</label>' : '') + inner +
      (opts.hint ? '<span class="cp-hint">' + esc(opts.hint) + '</span>' : '') +
      '<span class="cp-err">' + esc(err) + '</span></div>';
  }
  function input(path, label, type, opts) {
    opts = opts || {};
    var v = getPath(path);
    if (type === 'number' && !v) v = '';
    var attrs = ' id="cp-' + path.replace(/\./g, '-') + '" data-path="' + path + '"' + (type === 'number' ? ' data-type="int" inputmode="numeric" min="0"' : '') +
      (opts.ph ? ' placeholder="' + esc(opts.ph) + '"' : '') + (opts.max ? ' maxlength="' + opts.max + '"' : '') +
      (opts.auto ? ' autocomplete="' + opts.auto + '"' : '') + (opts.list ? ' list="' + opts.list + '"' : '');
    var el = type === 'textarea' ? '<textarea' + attrs + ' rows="2">' + esc(v) + '</textarea>'
      : '<input type="' + type + '"' + attrs + ' value="' + esc(v) + '">';
    return field(path, label, el, opts);
  }
  function select(path, label, options, opts) {
    var v = getPath(path);
    var html = '<select id="cp-' + path.replace(/\./g, '-') + '" data-path="' + path + '"' + (opts && opts.int ? ' data-type="int"' : '') + '>' +
      (opts && opts.empty ? '<option value="">' + esc(opts.empty) + '</option>' : '') +
      options.map(function (o) {
        var value = Array.isArray(o) ? o[0] : o;
        return '<option value="' + esc(value) + '"' + (value === v ? ' selected' : '') + '>' + esc(Array.isArray(o) ? o[1] : o) + '</option>';
      }).join('') + '</select>';
    return field(path, label, html, opts);
  }
  function stepper(path, max) {
    var v = Number(getPath(path)) || 0;
    return '<div class="cp-num"><button type="button" data-inc="' + path + '" data-d="-1" aria-label="Decrease">−</button>' +
      '<input type="number" data-path="' + path + '" data-type="int" inputmode="numeric" min="0" max="' + (max || 999) + '" value="' + v + '" aria-label="' + esc(path) + '">' +
      '<button type="button" data-inc="' + path + '" data-d="1" aria-label="Increase">+</button></div>';
  }
  function toggle(path, label, sub) {
    return '<label class="cp-switch"><span>' + esc(label) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span>' +
      '<span class="cp-tg"><input type="checkbox" data-path="' + path + '" data-type="bool"' + (getPath(path) ? ' checked' : '') + '><i></i></span></label>';
  }
  function chips(listPath, options, customPath) {
    var sel = getPath(listPath), custom = customPath ? getPath(customPath) : [];
    var q = (listPath === 'services.selected' ? S.svcSearch : '').toLowerCase();
    var shown = options.filter(function (o) { return !q || o.toLowerCase().indexOf(q) > -1 || sel.indexOf(o) > -1; });
    return '<div class="cp-chips">' + shown.map(function (o) {
      var on = sel.indexOf(o) > -1;
      return '<button type="button" class="cp-chip' + (on ? ' on' : '') + '" data-chip="' + listPath + '" data-v="' + esc(o) + '" aria-pressed="' + on + '"><span class="tick">' + (on ? '✓' : '') + '</span>' + esc(o) + '</button>';
    }).join('') + custom.map(function (o, i) {
      return '<button type="button" class="cp-chip on" data-unchip="' + customPath + '" data-i="' + i + '" title="Remove"><span class="tick">✓</span>' + esc(o) + '<span class="x">×</span></button>';
    }).join('') + (shown.length || custom.length ? '' : '<span class="cp-empty">No match. Add it as a custom entry below.</span>') + '</div>' +
      (customPath ? '<div class="cp-add"><input type="text" maxlength="80" placeholder="Add your own…" data-addinput="' + customPath + '"><button type="button" class="cp-btn small" data-add="' + customPath + '">+ Add</button></div>' : '');
  }
  function optional(key, title, body) {
    var open = !!S.open[key];
    return '<div class="cp-card"><button type="button" class="cp-more' + (open ? ' open' : '') + '" data-open="' + key + '">' + esc(title) +
      ' <span class="cp-tag">Optional</span><span class="chev">▾</span></button>' + (open ? '<div class="cp-more-body">' + body + '</div>' : '') + '</div>';
  }
  function card(title, tag, body) {
    return '<div class="cp-card"><h3>' + esc(title) + (tag === 'req' ? '<span class="cp-tag req">Required</span>' : tag === 'opt' ? '<span class="cp-tag">Optional</span>' : '') + '</h3>' + body + '</div>';
  }

  /* ---------------- steps ---------------- */
  var dayText = function (iso) { return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); };
  function holidays(c) {
    return '<div class="cp-hol"><input type="date" class="cp-in" id="cp-hol-new" aria-label="Holiday date"><button type="button" class="ds-btn ds-btn-soft" data-hol-add="1">Add</button></div>' +
      '<div class="cp-chips">' + (c.holidays || []).map(function (d) {
        return '<button type="button" class="cp-chip on" data-hol="' + esc(d) + '" aria-label="Remove ' + esc(dayText(d)) + '">' + esc(dayText(d)) + ' &times;</button>';
      }).join('') + '</div>';
  }
  /* The clinic's look: logo, exact name and letterpad. New pictures stay in S.look until the page is saved. */
  function pick(id, label, accept) {
    return '<label class="ds-btn ds-btn-soft cp-pick">' + window.DS.icon('images', 17) + '<span>' + label + '</span><input type="file" id="' + id + '" accept="' + accept + '"></label>';
  }
  function lookNote(what) {
    var L = S.look;
    return L.busy === what ? '<p class="cp-look-msg" role="status"><span class="cp-spin small"></span>' + (what === 'logo' ? 'Reading your logo\u2019s colours\u2026' : 'Straightening and cleaning the page\u2026') + '</p>'
      : L.err[what] ? '<p class="cp-err" role="alert">' + esc(L.err[what]) + '</p>' : '';
  }
  function hasLogo() { var L = S.look, b = window.Brand.current || {}; return L.logo ? !L.logo.off : !!b.logo_id; }
  function padNow() { var L = S.look, b = window.Brand.current || {}; return L.pad ? (L.pad.off ? null : L.pad) : b.pad_id ? { image: L.savedPad || '', area: b.pad_area } : null; }
  function lookCards() {
    var logo = S.look.logo && !S.look.logo.off ? S.look.logo.image : S.look.logo ? '' : null, pad = padNow();
    var shown = logo || (logo === null && window.Brand.logoFor(S.data.clinic.name)) || '';
    var pct = function (v) { return (v * 100).toFixed(2) + '%'; };
    return card('Clinic logo', '', '<div class="cp-logo-row"><div class="cp-logo-big">' + (shown ? '<img src="' + esc(shown) + '" alt="Clinic logo">' : window.DS.icon('images', 30)) + '</div>' +
        '<div class="cp-logo-txt"><p>The app\u2019s colours, your PDFs and your emails are made from this logo.</p><div class="cp-logo-acts">' +
          pick('cp-logo-file', hasLogo() ? 'Change logo' : 'Add your logo', 'image/png,image/jpeg,image/webp') +
          (hasLogo() ? '<button type="button" class="ds-btn ds-btn-ghost" data-look="logo-off">Remove</button>' : '') + '</div>' + lookNote('logo') +
        (S.look.logo && !S.look.logo.off ? '<p class="cp-look-ok">' + window.DS.icon('circle-check', 16) + ' Your colours are ready. This page already shows them.</p>' : '') + '</div></div>') +
      card('Clinic name', 'req', '<div class="cp-grid">' + input('clinic.name', 'Exact name of the clinic, as patients should see it', 'text', { req: 1, full: 1, ph: 'e.g. Sunrise Physiotherapy Clinic', max: 150 }) + '</div>') +
      card('Clinic letterpad', 'opt', '<div class="cp-pad' + (pad ? ' has' : '') + '"><div class="cp-pad-txt"><p>' +
        (pad ? 'Every invoice, receipt and plan is printed on this page. Drag the two lines so the writing stays in the empty part.'
          : 'Add a photo or PDF of your blank letterpad and every invoice, receipt and plan is printed on it. Without one, the app uses a standard page with your logo, name, contact and address.') + '</p>' +
        '<div class="cp-logo-acts">' + pick('cp-pad-file', pad ? 'Change letterpad' : 'Add letterpad', 'image/*,application/pdf') +
          (pad ? '<button type="button" class="ds-btn ds-btn-ghost" data-look="pad-off">Remove</button>' : '') + '</div>' + lookNote('pad') + '</div>' +
        (pad ? '<div class="cp-page" style="--top:' + pct(pad.area.top) + ';--bottom:' + pct(pad.area.bottom) + '">' + (pad.image ? '<img src="' + esc(pad.image) + '" alt="Your letterpad" draggable="false">' : '') +
          '<div class="cp-page-text" aria-hidden="true"></div>' +
          ['top', 'bottom'].map(function (k) {
            return '<button type="button" class="cp-line ' + k + '" data-line="' + k + '" role="slider" aria-label="' + (k === 'top' ? 'Writing starts here' : 'Writing ends here') +
              '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(pad.area[k] * 100) + '"><span>' + (k === 'top' ? 'Writing starts here' : 'Writing ends here') + '</span></button>';
          }).join('') + '</div>' : '') + '</div>');
  }
  async function chooseLogo(file) {
    var L = S.look; L.busy = 'logo'; L.err.logo = ''; renderStepOnly();
    try {
      var r = await (await window.Brand.call('POST', '/logo/prepare?name=' + encodeURIComponent(S.data.clinic.name || ''), await smaller(file, 1200))).json();
      if (S.look !== L) return;
      L.logo = { image: r.image, theme: r.theme };
      window.Brand.preview({ logo: r.image, theme: r.theme });
    } catch (e) { L.err.logo = e.message; }
    L.busy = ''; if (S.look === L && S.root) renderStepOnly();
  }
  async function choosePad(file) {
    var L = S.look; L.busy = 'pad'; L.err.pad = ''; renderStepOnly();
    try {
      var r = await (await window.Brand.call('POST', '/letterpad/prepare', await window.AssessmentScan.sheet(file))).json();
      if (S.look !== L) return;
      L.pad = { image: r.image, area: r.area, isNew: true };
    } catch (e) { L.err.pad = e.message; }
    L.busy = ''; if (S.look === L && S.root) renderStepOnly();
  }
  /** Phone photos are bigger than the server takes: send at most this many pixels a side. */
  async function smaller(file, side) {
    var bmp;
    try { bmp = await createImageBitmap(file); } catch (e) { throw new Error('Please choose a PNG or JPEG picture.'); }
    var k = Math.min(1, side / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    return new Promise(function (ok) { c.toBlob(ok, 'image/png'); });
  }
  function moveLine(k, v) {
    var pad = padNow(), page = S.root.querySelector('.cp-page'); if (!pad || !page) return;
    v = k === 'top' ? Math.min(Math.max(v, 0.02), 0.6, pad.area.bottom - 0.3) : Math.max(Math.min(v, 0.98), 0.4, pad.area.top + 0.3);
    var area = Object.assign({}, pad.area); area[k] = Math.round(v * 1000) / 1000;
    S.look.pad = Object.assign({}, pad, { area: area });
    page.style.setProperty('--' + k, (area[k] * 100).toFixed(2) + '%');
    page.querySelector('.cp-line.' + k).setAttribute('aria-valuenow', Math.round(area[k] * 100));
  }
  function onDrag(e) {
    var line = e.target.closest('[data-line]'); if (!line) return;
    e.preventDefault(); line.focus(); line.setPointerCapture(e.pointerId);
    var k = line.dataset.line, box = line.parentNode;
    var move = function (ev) { var r = box.getBoundingClientRect(); moveLine(k, (ev.clientY - r.top) / r.height); };
    line.addEventListener('pointermove', move);
    ['pointerup', 'pointercancel'].forEach(function (n) { line.addEventListener(n, function () { line.removeEventListener('pointermove', move); }, { once: true }); });
  }
  function freshLook() {
    var L = { logo: null, pad: null, busy: '', err: {}, savedPad: '' };
    S.look = L;
    var b = window.Brand.current;
    S.lookVersion = b && b.version;
    if (!S.lookVersion) window.Brand.load().then(function (x) { if (S.look === L) S.lookVersion = x.version; }).catch(function () {});
    if (b && b.pad_id) window.Brand.call('GET', '/letterpad').then(function (r) { return r.blob(); }).then(window.Brand.toDataUrl).then(function (u) {
      L.savedPad = u; if (S.look === L && S.root && S.step === 1 && !L.pad) renderStepOnly();
    }).catch(function () {});
  }
  /** Saves the pictures. Each one that is saved leaves the list, so trying again does not repeat it. */
  async function saveLook() {
    var L = S.look, B = window.Brand;
    if (L.logo) {
      if (L.logo.off) await B.call('DELETE', '/logo'); else await B.call('PUT', '/logo', await (await fetch(L.logo.image)).blob());
      L.logo = null; await B.load();
    }
    if (L.pad) {
      if (L.pad.off) { await B.call('DELETE', '/letterpad'); L.savedPad = ''; }
      else { await B.call('PUT', '/letterpad', { image: L.pad.isNew ? L.pad.image : '', area: L.pad.area }); if (L.pad.isNew) L.savedPad = L.pad.image; }
      L.pad = null; await B.load();
    }
  }

  function step1() {
    var c = S.data.clinic;
    var days = '<div class="cp-days">' + DAYS.map(function (d) {
      return '<button type="button" class="cp-day' + (c.working_days.indexOf(d) > -1 ? ' on' : '') + '" data-day="' + d + '" aria-pressed="' + (c.working_days.indexOf(d) > -1) + '">' + d + '</button>';
    }).join('') + '</div>';
    return lookCards() + card('Clinic details', 'req', '<div class="cp-grid">' +
        select('clinic.type', 'Clinic type', CLINIC_TYPES, { req: 1, empty: 'Select type' }) +
        input('clinic.phone', 'Contact number', 'tel', { req: 1, ph: '+91 98765 43210', max: 20, auto: 'tel' }) +
        input('clinic.address', 'Address', 'textarea', { req: 1, full: 1, ph: 'Building, street, area', max: 300 }) +
        input('clinic.city', 'City', 'text', { req: 1, ph: 'e.g. Ahmedabad', max: 80 }) +
        select('clinic.state', 'State', STATES, { empty: 'Select state' }) +
        input('clinic.pincode', 'PIN code', 'text', { ph: '380001', max: 12 }) +
        input('clinic.email', 'Clinic email', 'email', { ph: 'clinic@example.com', max: 120, auto: 'email' }) +
        '</div>') +
      card('Operating hours', 'req', '<div class="cp-grid">' +
        field('clinic.working_days', 'Working days', days, { req: 1, full: 1 }) +
        input('clinic.opening_time', 'Opens at', 'time', { req: 1 }) +
        input('clinic.closing_time', 'Closes at', 'time', { req: 1 }) +
        input('clinic.break_start', 'Break from', 'time', { hint: 'Optional, e.g. lunch' }) +
        input('clinic.break_end', 'Break until', 'time', {}) +
        field('clinic.holidays', 'Holidays', holidays(c), { full: 1, hint: 'Optional. No sessions are booked with a staff member on these days.' }) + '</div>') +
      card('Cancelled appointments', '', '<div class="cp-grid">' +
        select('trash_days', 'Delete cancelled appointments after', TRASH, { int: 1, full: 1,
          hint: 'Until then you can restore them from Trash. After that they are deleted for good. A change applies to appointments cancelled from now on.' }) + '</div>') +
      optional('cred', 'Registration & professional credentials', '<div class="cp-grid">' +
        input('credentials.registration_number', 'Clinic registration number', 'text', { max: 80 }) +
        input('credentials.registration_authority', 'Registered with', 'text', { ph: 'e.g. Municipal Corporation', max: 120 }) +
        input('credentials.owner_qualification', 'Your qualification', 'text', { ph: 'e.g. BPT, MPT (Ortho)', max: 120 }) +
        input('credentials.council_registration', 'Council registration no.', 'text', { ph: 'State physiotherapy council', max: 80 }) +
        input('credentials.established_year', 'Year established', 'number', { ph: '2018' }) +
        input('credentials.gst_number', 'GST number', 'text', { max: 20 }) +
        input('clinic.website', 'Website', 'text', { ph: 'https://', max: 200, full: 1 }) + '</div>');
  }

  function step2() {
    var svc = S.data.services, n = svc.selected.length + svc.custom.length;
    var hv = S.data.home_visit;
    return '<div class="cp-card' + (S.errors.services ? ' bad' : '') + '" data-field="services"><h3>Services offered <span class="cp-tag req">Required</span></h3>' +
        '<div class="cp-summary"><span class="cp-pill">' + n + ' selected</span></div>' +
        (S.errors.services ? '<div class="cp-block-err">' + esc(S.errors.services) + '</div>' : '') +
        '<div class="cp-search"><input type="search" placeholder="Search services" data-search="svc" value="' + esc(S.svcSearch) + '" aria-label="Search services"></div>' +
        '<div data-chipbox="svc">' + chips('services.selected', SERVICES, 'services.custom') + '</div></div>' +
      card('Treatment capacity', 'opt', '<div class="cp-grid3">' +
        field('capacity.patients_per_day', 'Patients per day', stepper('capacity.patients_per_day', 5000)) +
        field('capacity.session_duration_mins', 'Session length (min)', stepper('capacity.session_duration_mins', 600)) +
        field('capacity.concurrent_patients', 'Patients at a time', stepper('capacity.concurrent_patients', 500)) + '</div>') +
      card('Home visits', 'opt', toggle('home_visit.available', 'Home-visit physiotherapy available', 'Treat patients at their home') +
        (hv.available ? '<div class="cp-grid" style="margin-top:10px">' +
          field('home_visit.radius_km', 'Service radius (km)', stepper('home_visit.radius_km', 500)) +
          input('home_visit.fee', 'Visit fee (₹)', 'number', { ph: '800' }) + '</div>' : ''));
  }

  function step3() {
    var inf = S.data.infrastructure;
    return card('Rooms', 'req', '<div class="cp-grid3">' +
        field('infrastructure.treatment_rooms', 'Treatment rooms', stepper('infrastructure.treatment_rooms', 500), { req: 1 }) +
        field('infrastructure.consultation_rooms', 'Consultation rooms', stepper('infrastructure.consultation_rooms', 500)) +
        input('infrastructure.area_sq_ft', 'Area (sq ft)', 'number', { ph: '1200' }) + '</div>') +
      card('Amenities & facilities', 'opt', '<div class="cp-summary"><span class="cp-pill">' +
        (inf.amenities.length + inf.custom_amenities.length) + ' available</span></div>' +
        chips('infrastructure.amenities', AMENITIES, 'infrastructure.custom_amenities')) +
      optional('emg', 'Emergency preparedness',
        toggle('emergency.first_aid_kit', 'First-aid kit') + toggle('emergency.fire_extinguisher', 'Fire extinguisher') +
        toggle('emergency.oxygen_cylinder', 'Oxygen cylinder') + toggle('emergency.aed', 'AED (defibrillator)') +
        toggle('emergency.cpr_trained_staff', 'CPR / BLS trained staff') +
        '<div class="cp-grid" style="margin-top:12px">' +
        input('emergency.emergency_contact', 'Emergency contact number', 'tel', { max: 20 }) +
        input('emergency.nearest_hospital', 'Nearest hospital', 'text', { max: 150 }) + '</div>');
  }

  function eqRow(item, idx, catalog) {
    var on = idx > -1, q = on ? S.data.equipment[idx].quantity : 0;
    return '<div class="cp-eq' + (on ? ' on' : '') + '">' +
      '<span class="cp-chk" data-eq="' + esc(item.name) + '" data-cat="' + esc(item.category) + '" role="checkbox" aria-checked="' + on + '" tabindex="0">' + (on ? '✓' : '') + '</span>' +
      '<span class="nm" data-eq="' + esc(item.name) + '" data-cat="' + esc(item.category) + '">' + esc(item.name) + (catalog ? '' : '<small>' + esc(item.category || 'Custom') + '</small>') + '</span>' +
      (on ? '<div class="cp-num"><button type="button" data-eqinc="' + idx + '" data-d="-1" aria-label="Decrease">−</button>' +
        '<input type="number" min="0" max="9999" inputmode="numeric" data-eqqty="' + idx + '" value="' + q + '" aria-label="Quantity of ' + esc(item.name) + '">' +
        '<button type="button" data-eqinc="' + idx + '" data-d="1" aria-label="Increase">+</button></div>' : '') +
      (!catalog ? '<button type="button" class="rm" data-eqrm="' + idx + '" aria-label="Remove ' + esc(item.name) + '">×</button>' : '') + '</div>';
  }
  function eqIndex(name) {
    var n = name.toLowerCase();
    for (var i = 0; i < S.data.equipment.length; i++) if (S.data.equipment[i].name.toLowerCase() === n) return i;
    return -1;
  }
  function step4() {
    var eq = S.data.equipment, q = S.eqSearch.toLowerCase(), total = 0, known = {};
    eq.forEach(function (e) { total += Number(e.quantity) || 0; });
    var list = EQUIPMENT.map(function (cat) {
      var items = cat[1].filter(function (n) { known[n.toLowerCase()] = 1; return !q || n.toLowerCase().indexOf(q) > -1; });
      if (!items.length) return '';
      return '<div class="cp-eq-cat">' + esc(cat[0]) + '</div>' + items.map(function (n) { return eqRow({ name: n, category: cat[0] }, eqIndex(n), true); }).join('');
    }).join('');
    var custom = eq.map(function (e, i) { return { e: e, i: i }; }).filter(function (x) { return !known[x.e.name.toLowerCase()]; });
    return '<div class="cp-card"><h3>Your equipment <span class="cp-tag">Optional</span></h3>' +
        '<div class="cp-summary"><span class="cp-pill">' + eq.length + ' types</span><span class="cp-pill">' + total + ' items in total</span></div>' +
        '<div class="cp-search"><input type="search" placeholder="Search equipment" data-search="eq" value="' + esc(S.eqSearch) + '" aria-label="Search equipment"></div>' +
        '<div data-eqbox="1">' + (list || '<p class="cp-empty">No match in the list. Add it below as custom equipment.</p>') + '</div></div>' +
      '<div class="cp-card"><h3>Custom equipment</h3>' +
        (custom.length ? custom.map(function (x) { return eqRow(x.e, x.i, false); }).join('') : '<p class="cp-empty" style="margin:0 0 6px">Anything not in the list above, with its quantity.</p>') +
        '<div class="cp-grid3" style="margin-top:10px">' +
          '<div class="cp-f"><label for="cp-neweq">Equipment name</label><input type="text" id="cp-neweq" maxlength="80" placeholder="e.g. Cupping set"></div>' +
          '<div class="cp-f"><label for="cp-neweq-cat">Category</label><select id="cp-neweq-cat">' + EQ_CATS.map(function (c) { return '<option' + (c === 'Other' ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>' +
          '<div class="cp-f"><label for="cp-neweq-q">Quantity</label><input type="number" id="cp-neweq-q" min="1" max="9999" value="1" inputmode="numeric"></div>' +
        '</div><div style="margin-top:10px"><button type="button" class="cp-btn small" data-eqadd="1">+ Add equipment</button></div></div>';
  }

  function step5() {
    var counts = STAFF.map(function (s) {
      var path = 'staff_counts.' + s[0], err = S.errors[path];
      return '<div class="cp-counter' + (err ? ' cp-f bad' : '') + '" data-field="' + path + '"><span class="ic">' + s[2] + '</span><span class="t">' + esc(s[1]) +
        (s[3] ? req(1) + '<small>' + esc(err || s[3]) + '</small>' : '') + '</span>' + stepper(path, 999) + '</div>';
    }).join('');
    var total = STAFF.reduce(function (a, s) { return a + (Number(S.data.staff_counts[s[0]]) || 0); }, 0);
    var members = S.data.staff.map(function (m, i) {
      var p = 'staff.' + i + '.';
      return '<div class="cp-member"><div class="cp-member-head">Staff member ' + (i + 1) +
        '<button type="button" class="cp-btn small ghost danger" data-staffrm="' + i + '">Remove</button></div><div class="cp-grid">' +
        input(p + 'name', 'Full name', 'text', { req: 1, max: 100 }) + select(p + 'role', 'Role', ROLES, { req: 1 }) +
        input(p + 'qualification', 'Qualification', 'text', { max: 120, ph: 'e.g. BPT' }) +
        input(p + 'experience_years', 'Experience (years)', 'number', {}) +
        input(p + 'phone', 'Phone', 'tel', { max: 20 }) + input(p + 'email', 'Email', 'email', { max: 120 }) + '</div></div>';
    }).join('');
    return card('Team size', 'req', '<div class="cp-summary"><span class="cp-pill">' + total + ' people</span></div>' + counts) +
      '<div class="cp-card"><h3>Staff details <span class="cp-tag">Optional</span></h3>' +
        (members || '<p class="cp-empty" style="margin:0 0 10px">Add each team member with their role. This will be used for staff accounts later.</p>') +
        '<button type="button" class="cp-btn small" data-staffadd="1">+ Add staff member</button></div>';
  }

  /* ---------------- wizard shell ---------------- */
  function ensureRoot() {
    if (S.root) return S.root;
    var r = document.createElement('div');
    r.className = 'cp-root'; r.id = 'cp-root'; r.setAttribute('role', 'dialog'); r.setAttribute('aria-modal', 'true');
    document.body.appendChild(r);
    document.body.classList.add('cp-open');
    r.addEventListener('click', onClick);
    r.addEventListener('input', onInput);
    r.addEventListener('change', onInput);
    r.addEventListener('keydown', onKey);
    r.addEventListener('pointerdown', onDrag);
    S.root = r;
    return r;
  }
  function close() {
    if (S.root) { S.root.remove(); S.root = null; }
    document.body.classList.remove('cp-open');
  }

  function renderWizard(keepScroll) {
    var r = ensureRoot(), st = STEPS[S.step - 1], edit = S.mode === 'edit';
    var body = r.querySelector('.cp-body'), top = keepScroll && body ? body.scrollTop : 0;
    var focused = document.activeElement && r.contains(document.activeElement) ? document.activeElement.getAttribute('data-search') : null;
    var pct = Math.round((S.step - 1) / STEPS.length * 100 + 100 / STEPS.length);
    r.innerHTML =
      '<div class="cp-top"><div class="cp-top-row"><div class="cp-logo ds-brand-tile"><i class="ds-brand-mark"></i></div><div class="cp-top-title"><small>' +
        (edit ? 'Edit clinic profile' : 'Set up your clinic') + '</small><b>' + esc(st.h) + '</b></div>' +
        (edit ? '<button type="button" class="cp-top-btn" data-act="cancel">Cancel</button>' : '<button type="button" class="cp-top-btn" data-act="logout">Sign out</button>') +
      '</div><div class="cp-progress"><div class="cp-progress-meta"><span>Step ' + S.step + ' of ' + STEPS.length + '</span><span>' + pct + '%</span></div>' +
        '<div class="cp-bar"><i style="width:' + pct + '%"></i></div><div class="cp-steps">' +
        STEPS.map(function (s, i) {
          var n = i + 1, cls = n === S.step ? 'on' : n < S.step || edit ? 'done' : '';
          var click = edit || n < S.step;
          return '<button type="button" class="cp-step ' + cls + (click ? ' click' : '') + '"' + (click ? ' data-goto="' + n + '"' : ' tabindex="-1"') + '><span class="n">' + (n < S.step && !edit ? '✓' : n) + '</span>' + esc(s.t) + '</button>';
        }).join('') + '</div></div></div>' +
      '<div class="cp-body"><div class="cp-wrap"><div class="cp-head"><h2>' + esc(st.h) + '</h2><p>' + esc(st.p) + '</p>' +
        '<div class="cp-legend">Fields marked <span class="cp-req">*</span> are required. Everything else is optional.</div></div>' +
        (S.errors._form ? '<div class="cp-block-err" role="alert">' + esc(S.errors._form) + '</div>' : '') +
        [step1, step2, step3, step4, step5][S.step - 1]() + '</div></div>' +
      '<div class="cp-foot"><div class="cp-foot-row">' +
        (S.step > 1 ? '<button type="button" class="cp-btn" data-act="back">← Back</button>' : '') +
        '<span class="grow cp-saved">' + esc(S.savedAt) + '</span>' +
        (edit && S.step < 5 ? '<button type="button" class="cp-btn" data-act="next">Continue</button>' : '') +
        (S.step < 5 && !edit ? '<button type="button" class="cp-btn primary" data-act="next"' + (S.saving ? ' disabled' : '') + '>' + (S.saving ? 'Saving…' : 'Continue →') + '</button>' : '') +
        (S.step === 5 || edit ? '<button type="button" class="cp-btn primary" data-act="save"' + (S.saving ? ' disabled' : '') + '>' + (S.saving ? 'Saving…' : edit ? 'Save Changes' : 'Save Clinic Profile') + '</button>' : '') +
      '</div></div>';
    body = r.querySelector('.cp-body');
    if (body) body.scrollTop = top;
    if (focused) { var f = r.querySelector('[data-search="' + focused + '"]'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }
  }

  function renderStepOnly() { renderWizard(true); }

  function showErrors(errs) {
    S.errors = errs;
    renderWizard(true);
    var first = S.root.querySelector('.cp-f.bad, .cp-card.bad, .cp-block-err');
    if (first && first.scrollIntoView) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  /* ---------------- events ---------------- */
  function onInput(e) {
    var t = e.target;
    if (t.type === 'file') {
      var file = t.files[0]; if (e.type !== 'change' || !file) return;
      t.value = '';
      return t.id === 'cp-logo-file' ? chooseLogo(file) : choosePad(file);
    }
    // text fields are handled on 'input'; their 'change' fires again on blur and would redraw under a click
    if (e.type === 'change' && t.tagName !== 'SELECT' && t.type !== 'checkbox') return;
    if (t.dataset.search) {
      if (t.dataset.search === 'eq') S.eqSearch = t.value; else S.svcSearch = t.value;
      var box = S.root.querySelector(t.dataset.search === 'eq' ? '[data-eqbox]' : '[data-chipbox]');
      if (box) {
        var tmp = document.createElement('div');
        tmp.innerHTML = t.dataset.search === 'eq' ? step4() : step2();
        var fresh = tmp.querySelector(t.dataset.search === 'eq' ? '[data-eqbox]' : '[data-chipbox]');
        if (fresh) box.innerHTML = fresh.innerHTML;
      }
      return;
    }
    if (t.dataset.eqqty !== undefined) {
      var it = S.data.equipment[+t.dataset.eqqty];
      if (it) it.quantity = Math.max(0, Math.min(9999, parseInt(t.value, 10) || 0));
      return;
    }
    var path = t.dataset.path;
    if (!path) return;
    var v;
    if (t.dataset.type === 'bool') v = t.checked;
    else if (t.dataset.type === 'int') v = Math.max(0, parseInt(t.value, 10) || 0);
    else v = t.value;
    setPath(path, v);
    if (S.errors[path]) {
      delete S.errors[path];
      var f = t.closest('.cp-f'); if (f) { f.classList.remove('bad'); var m = f.querySelector('.cp-err'); if (m) m.textContent = ''; }
    }
    if (t.dataset.type === 'bool' || t.tagName === 'SELECT') renderStepOnly();
  }

  function onKey(e) {
    var line = e.target.dataset.line;
    if (line && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); return moveLine(line, padNow().area[line] + (e.key === 'ArrowUp' ? -0.005 : 0.005)); }
    if (e.key === 'Enter' && e.target.dataset.addinput) { e.preventDefault(); addCustom(e.target.dataset.addinput); }
    if (e.key === 'Enter' && e.target.id === 'cp-neweq') { e.preventDefault(); addEquipment(); }
    if ((e.key === ' ' || e.key === 'Enter') && e.target.classList.contains('cp-chk')) { e.preventDefault(); e.target.click(); }
  }

  function addCustom(path) {
    var inp = S.root.querySelector('[data-addinput="' + path + '"]');
    var v = inp ? inp.value.trim() : '';
    if (!v) return;
    var list = getPath(path), base = path === 'services.custom' ? 'services.selected' : 'infrastructure.amenities';
    var catalog = path === 'services.custom' ? SERVICES : AMENITIES;
    var match = catalog.filter(function (o) { return o.toLowerCase() === v.toLowerCase(); })[0];
    if (match) { var sel = getPath(base); if (sel.indexOf(match) < 0) sel.push(match); }
    else if (!list.some(function (o) { return o.toLowerCase() === v.toLowerCase(); })) list.push(v.slice(0, 80));
    if (path === 'services.custom') { S.svcSearch = ''; delete S.errors.services; }
    renderStepOnly();
    var again = S.root.querySelector('[data-addinput="' + path + '"]'); if (again) again.focus();
  }

  function addEquipment() {
    var n = S.root.querySelector('#cp-neweq'), c = S.root.querySelector('#cp-neweq-cat'), q = S.root.querySelector('#cp-neweq-q');
    var name = n.value.trim().slice(0, 80);
    if (!name) { n.focus(); return; }
    var qty = Math.max(1, Math.min(9999, parseInt(q.value, 10) || 1));
    var idx = eqIndex(name);
    if (idx > -1) S.data.equipment[idx].quantity = qty;
    else S.data.equipment.push({ name: name, category: c.value, quantity: qty, custom: true });
    renderStepOnly();
  }

  function onClick(e) {
    var b = e.target.closest('button, [data-eq], [data-act]');
    if (!b || !S.root.contains(b)) return;
    var d = b.dataset;
    if (d.act === 'next') return next();
    if (d.act === 'back') { S.errors = {}; S.step = Math.max(1, S.step - 1); return renderWizard(); }
    if (d.act === 'save') return save();
    if (d.act === 'cancel') { window.Brand.preview(); close(); return openProfile(); }
    if (d.look) {
      if (d.look === 'pad-off') { S.look.pad = (window.Brand.current || {}).pad_id ? { off: true } : null; S.look.err.pad = ''; }
      else {
        var had = (window.Brand.current || {}).logo_id;
        S.look.logo = had ? { off: true } : null; S.look.err.logo = '';
        window.Brand.preview(had ? { logo: '', logo_id: '', theme: {} } : null);
      }
      return renderStepOnly();
    }
    if (d.act === 'logout') { close(); if (apiClient() && apiClient().logout) apiClient().logout(); return; }
    if (d.act === 'edit') return openEditor(+d.step || 1);
    if (d.act === 'close') return close();
    if (d.goto) { S.errors = {}; S.step = +d.goto; return renderWizard(); }
    if (d.day) {
      var days = S.data.clinic.working_days, i = days.indexOf(d.day);
      if (i > -1) days.splice(i, 1); else days.push(d.day);
      S.data.clinic.working_days = DAYS.filter(function (x) { return days.indexOf(x) > -1; });
      delete S.errors['clinic.working_days'];
      return renderStepOnly();
    }
    if (d.holAdd) {
      var day = document.getElementById('cp-hol-new').value, had = S.data.clinic.holidays || [];
      if (day && had.indexOf(day) < 0) S.data.clinic.holidays = had.concat(day).sort();
      return renderStepOnly();
    }
    if (d.hol) {
      S.data.clinic.holidays = S.data.clinic.holidays.filter(function (x) { return x !== d.hol; });
      return renderStepOnly();
    }
    if (d.chip) {
      var list = getPath(d.chip), j = list.indexOf(d.v);
      if (j > -1) list.splice(j, 1); else list.push(d.v);
      if (d.chip === 'services.selected') delete S.errors.services;
      return renderStepOnly();
    }
    if (d.unchip) { getPath(d.unchip).splice(+d.i, 1); return renderStepOnly(); }
    if (d.add) return addCustom(d.add);
    if (d.inc) {
      var v = (Number(getPath(d.inc)) || 0) + Number(d.d);
      setPath(d.inc, Math.max(0, v)); delete S.errors[d.inc];
      return renderStepOnly();
    }
    if (d.open) { S.open[d.open] = !S.open[d.open]; return renderStepOnly(); }
    if (d.eq) {
      var k = eqIndex(d.eq);
      if (k > -1) S.data.equipment.splice(k, 1);
      else S.data.equipment.push({ name: d.eq, category: d.cat || '', quantity: 1, custom: false });
      return renderStepOnly();
    }
    if (d.eqinc !== undefined) {
      var it = S.data.equipment[+d.eqinc];
      it.quantity = Math.max(0, Math.min(9999, (Number(it.quantity) || 0) + Number(d.d)));
      return renderStepOnly();
    }
    if (d.eqrm !== undefined) { S.data.equipment.splice(+d.eqrm, 1); return renderStepOnly(); }
    if (d.eqadd) return addEquipment();
    if (d.staffadd) {
      S.data.staff.push({ name: '', role: 'Physiotherapist', qualification: '', phone: '', email: '', experience_years: 0 });
      renderStepOnly();
      var inputs = S.root.querySelectorAll('[data-path$=".name"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
      return;
    }
    if (d.staffrm !== undefined) {
      S.data.staff.splice(+d.staffrm, 1);
      Object.keys(S.errors).forEach(function (key) { if (key.indexOf('staff.') === 0) delete S.errors[key]; });
      return renderStepOnly();
    }
  }

  function stamp() {
    var t = new Date();
    return 'Saved ' + t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  async function next() {
    var errs = validate(S.step);
    if (Object.keys(errs).length) return showErrors(errs);
    S.errors = {};
    if (S.mode === 'edit') { S.step++; return renderWizard(); }
    S.saving = true; renderWizard(true);
    try {
      var body = payload(true); body.onboarding_step = Math.min(5, S.step + 1);
      S.profile = await api('PUT', '/profile/draft', body);
      if (S.look.logo || S.look.pad) await saveLook();
      S.savedAt = 'Progress ' + stamp().toLowerCase();
    } catch (err) {
      if (err && err.status === 409 && err.code === 'stale_version') {
        try { S.profile = await api('GET', '/profile'); } catch (e2) {}   // a colleague saved: continue on theirs
      } else if (err && err.status === 409) { S.saving = false; return finished(await api('GET', '/profile')); }
      // offline or server trouble: keep going locally, the final save will retry
      S.savedAt = 'Not saved yet (offline)';
    }
    S.saving = false;
    S.step++;
    renderWizard();
  }

  async function save() {
    var errs = validate(0);
    var keys = Object.keys(errs);
    if (keys.length) {
      S.step = Math.min.apply(null, keys.map(function (k) { return FIELD_STEP[k.split('.')[0]] || 1; }));
      if (keys.some(function (k) { return k.indexOf('emergency.') === 0; })) S.open.emg = true;
      return showErrors(errs);
    }
    S.saving = true; S.errors = {}; renderWizard(true);
    try {
      var saved = await api('PUT', '/profile', payload(false)), first = S.mode !== 'edit';
      S.profile = saved;      // the pictures come next: if one fails, trying again starts from this saved profile
      await saveLook();
      var look = await window.Brand.load().catch(function () { return null; });
      S.saving = false;
      // A new logo, name or letterpad, or the first setup: a fresh sign-in shows it everywhere.
      if (first || (look && look.version !== S.lookVersion)) { finished(saved); return window.Brand.signInAgain(); }
      finished(saved, 'Clinic profile updated');
    } catch (err) {
      S.saving = false;
      var missing = err && err.detail && err.detail.missing;
      S.errors = { _form: (err && err.message) || 'Could not save. Please check your connection and try again.' };
      if (missing && missing.length) {
        S.step = missing[0].step;
        missing.forEach(function (m) { S.errors[m.field] = m.message; });
      }
      renderWizard();
    }
  }

  function finished(profile, msg) {
    S.profile = profile;
    S.savedAt = '';
    cacheProfile(profile);
    applyBranding(profile);
    close();
    if (msg) toast(msg);
    window.dispatchEvent(new CustomEvent('clinicProfileUpdated', { detail: profile }));
  }

  /* ---------------- profile page ---------------- */
  function dl(rows) {
    var html = rows.filter(function (r) { return r[1] !== '' && r[1] != null && r[1] !== 0; }).map(function (r) {
      return '<div class="' + (r[2] ? 'full' : '') + '"><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
    }).join('');
    return html ? '<dl class="cp-dl">' + html + '</dl>' : '<p class="cp-empty">Nothing added yet.</p>';
  }
  function section(title, step, body) {
    return '<div class="cp-card"><h3>' + esc(title) + '<button type="button" class="cp-edit-link" data-act="edit" data-step="' + step + '">Edit</button></h3>' + body + '</div>';
  }
  function yes(v) { return v ? 'Yes' : 'No'; }
  function fmtTime(t) {
    if (!t) return '';
    var p = t.split(':'), h = +p[0];
    return ((h % 12) || 12) + ':' + p[1] + (h < 12 ? ' AM' : ' PM');
  }
  function daysText(days) {
    if (!days || !days.length) return '';
    var idx = days.map(function (d) { return DAYS.indexOf(d); }).sort();
    var run = idx.every(function (v, i) { return !i || v === idx[i - 1] + 1; });
    return run && days.length > 2 ? DAYS[idx[0]] + ' – ' + DAYS[idx[idx.length - 1]] : days.join(', ');
  }

  function renderProfile(p) {
    var r = ensureRoot(), d = toData(p), c = d.clinic, sc = d.staff_counts;
    var staffTotal = STAFF.reduce(function (a, s) { return a + (Number(sc[s[0]]) || 0); }, 0);
    var eqTotal = d.equipment.reduce(function (a, e) { return a + (Number(e.quantity) || 0); }, 0);
    var services = d.services.selected.concat(d.services.custom);
    var amen = d.infrastructure.amenities.concat(d.infrastructure.custom_amenities);
    var hours = c.opening_time ? fmtTime(c.opening_time) + ' – ' + fmtTime(c.closing_time) + (c.break_start ? ' (break ' + fmtTime(c.break_start) + ' – ' + fmtTime(c.break_end) + ')' : '') : '';
    var emg = [['first_aid_kit', 'First-aid kit'], ['fire_extinguisher', 'Fire extinguisher'], ['oxygen_cylinder', 'Oxygen cylinder'], ['aed', 'AED'], ['cpr_trained_staff', 'CPR trained staff']]
      .filter(function (x) { return d.emergency[x[0]]; }).map(function (x) { return x[1]; });
    var canEdit = window.Access.can('clinic.edit');
    var pillList = function (arr) { return arr.length ? '<div class="cp-chips">' + arr.map(function (s) { return '<span class="cp-chip on" style="cursor:default">' + esc(s) + '</span>'; }).join('') + '</div>' : '<p class="cp-empty">Nothing added yet.</p>'; };

    r.innerHTML =
      '<div class="cp-top"><div class="cp-top-row"><div class="cp-logo ds-brand-tile"><i class="ds-brand-mark"></i></div><div class="cp-top-title"><small>Clinic profile</small><b>' + esc(c.name || 'Your clinic') + '</b></div>' +
        '<button type="button" class="cp-top-btn" data-act="close">✕ Close</button></div></div>' +
      '<div class="cp-body"><div class="cp-wrap">' +
        '<div class="cp-hero"><div class="av">' + esc(clinicInitials(c.name)) + '</div><div class="info"><h2>' + esc(c.name) + '</h2><p>' + esc([c.type, c.city, c.state].filter(Boolean).join(' · ')) + '</p>' +
          '<p><span class="cp-tag ' + (p && p.status === 'completed' ? 'ok">Profile complete' : 'draft">Draft') + '</span>' +
          (p && p.updated_at ? ' <span class="cp-hint">Updated ' + esc(new Date(p.updated_at).toLocaleDateString()) + '</span>' : '') + '</p></div>' +
          (canEdit ? '<button type="button" class="cp-btn primary" data-act="edit" data-step="1">✎ Edit Profile</button>' : '') + '</div>' +
        '<div class="cp-stats"><div class="cp-stat"><b>' + services.length + '</b><span>Services</span></div><div class="cp-stat"><b>' + d.infrastructure.treatment_rooms +
          '</b><span>Treatment rooms</span></div><div class="cp-stat"><b>' + eqTotal + '</b><span>Equipment items</span></div><div class="cp-stat"><b>' + staffTotal + '</b><span>Team members</span></div></div>' +
        section('Clinic information', 1, dl([['Clinic type', c.type], ['Contact number', c.phone], ['Email', c.email], ['Website', c.website],
          ['Address', [c.address, c.city, c.state, c.pincode].filter(Boolean).join(', '), 1], ['Working days', daysText(c.working_days)], ['Hours', hours], ['Holidays', (c.holidays || []).map(dayText).join(', ')]])) +
        section('Cancelled appointments', 1, dl([['Deleted for good after', TRASH.filter(function (t) { return t[0] === d.trash_days; })[0][1]]])) +
        section('Registration & credentials', 1, dl([['Registration number', d.credentials.registration_number], ['Registered with', d.credentials.registration_authority],
          ['Qualification', d.credentials.owner_qualification], ['Council registration', d.credentials.council_registration],
          ['Established', d.credentials.established_year || ''], ['GST number', d.credentials.gst_number]])) +
        section('Clinical services', 2, pillList(services)) +
        section('Home visits & capacity', 2, dl([['Home visits', d.home_visit.available ? 'Available' + (d.home_visit.radius_km ? ' within ' + d.home_visit.radius_km + ' km' : '') : 'Not offered'],
          ['Home visit fee', d.home_visit.available && d.home_visit.fee ? '₹' + d.home_visit.fee : ''], ['Patients per day', d.capacity.patients_per_day],
          ['Session length', d.capacity.session_duration_mins ? d.capacity.session_duration_mins + ' min' : ''], ['Patients at a time', d.capacity.concurrent_patients]])) +
        section('Infrastructure & amenities', 3, dl([['Treatment rooms', d.infrastructure.treatment_rooms], ['Consultation rooms', d.infrastructure.consultation_rooms],
          ['Area', d.infrastructure.area_sq_ft ? d.infrastructure.area_sq_ft + ' sq ft' : '']]) + '<div style="margin-top:12px">' + pillList(amen) + '</div>') +
        section('Emergency preparedness', 3, dl([['Available', emg.join(', '), 1], ['Emergency contact', d.emergency.emergency_contact], ['Nearest hospital', d.emergency.nearest_hospital]])) +
        section('Equipment inventory', 4, d.equipment.length ? '<table class="cp-table"><thead><tr><th>Equipment</th><th>Category</th><th style="text-align:right">Qty</th></tr></thead><tbody>' +
          d.equipment.map(function (e) { return '<tr><td>' + esc(e.name) + '</td><td>' + esc(e.category || 'Other') + '</td><td class="q">' + esc(e.quantity) + '</td></tr>'; }).join('') + '</tbody></table>'
          : '<p class="cp-empty">No equipment added yet.</p>') +
        section('Workforce', 5, dl(STAFF.map(function (s) { return [s[1], sc[s[0]]]; })) +
          (d.staff.length ? '<table class="cp-table" style="margin-top:12px"><thead><tr><th>Name</th><th>Role</th><th>Qualification</th></tr></thead><tbody>' +
            d.staff.map(function (m) { return '<tr><td>' + esc(m.name) + (m.phone ? '<div class="cp-hint">' + esc(m.phone) + '</div>' : '') + '</td><td>' + esc(m.role) + '</td><td>' + esc(m.qualification) + (m.experience_years ? ' · ' + m.experience_years + ' yrs' : '') + '</td></tr>'; }).join('') +
            '</tbody></table>' : '')) +
      '</div></div>';
    if (!canEdit) Array.prototype.forEach.call(r.querySelectorAll('.cp-edit-link'), function (x) { x.remove(); });
  }

  async function openProfile() {
    var r = ensureRoot();
    r.innerHTML = '<div class="cp-top"><div class="cp-top-row"><div class="cp-logo ds-brand-tile"><i class="ds-brand-mark"></i></div><div class="cp-top-title"><small>Clinic profile</small><b>Loading…</b></div>' +
      '<button type="button" class="cp-top-btn" data-act="close">✕ Close</button></div></div><div class="cp-loading"><div class="cp-spin"></div>Loading your clinic profile…</div>';
    try {
      var p = await api('GET', '/profile');
      if (!S.root) return;
      if (!p || p.status !== 'completed') {
        if (owner()) return startOnboarding(p);
        close(); toast('The clinic owner has not set up the clinic profile yet.'); return;
      }
      S.profile = p; cacheProfile(p); applyBranding(p);
      renderProfile(p);
    } catch (err) {
      var cached = readCache();
      if (cached && S.root) { renderProfile(cached); toast('Showing saved copy. ' + (err.message || ''), true); }
      else if (S.root) r.querySelector('.cp-loading').innerHTML = '<p>' + esc((err && err.message) || 'Could not load the profile.') + '</p><button type="button" class="cp-btn" data-act="retry-profile">Try again</button>';
      var retry = r.querySelector('[data-act="retry-profile"]'); if (retry) retry.onclick = openProfile;
    }
  }

  function openEditor(step) {
    S.mode = 'edit'; S.data = toData(S.profile); S.step = step || 1; S.errors = {}; S.open = { cred: step === 1, emg: step === 3 }; S.savedAt = '';
    S.eqSearch = ''; S.svcSearch = '';
    freshLook(); renderWizard();
  }

  /** Straight to the logo, the name and the letterpad of a clinic that is already set up. */
  async function editLook() {
    await openProfile();
    if (S.root && S.profile && S.profile.status === 'completed') openEditor(1);
  }

  function startOnboarding(p) {
    freshLook();
    S.mode = 'onboard'; S.profile = p; S.data = toData(p); S.errors = {}; S.open = {}; S.eqSearch = ''; S.svcSearch = '';
    S.step = p && p.onboarding_step ? Math.min(5, Math.max(1, p.onboarding_step)) : 1;
    S.savedAt = p ? 'Resumed your saved progress' : '';
    renderWizard();
  }

  /* ---------------- app integration ---------------- */
  function cacheProfile(p) {
    try { localStorage.setItem(cacheKey(), JSON.stringify(Object.assign({ _uid: S.userId }, p))); } catch (e) {}
  }
  function readCache() {
    try {
      var c = JSON.parse(localStorage.getItem(cacheKey()) || 'null');
      return c && c._uid === S.userId && c.status === 'completed' ? c : null;
    } catch (e) { return null; }
  }
  function clinicName() { var p = S.profile || readCache(); return (p && p.clinic && p.clinic.name) || (currentUser() || {}).clinic_name || ''; }

  /** One to three letters for the profile circle: the first letter of each word of the clinic's name. */
  function clinicInitials(name) {
    var words = String(name || '').replace(/['\u2019.]/g, '').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) || [];
    var main = words.filter(function (w) { return !/^(and|of|the|for)$/i.test(w); });
    return (main.length ? main : words).slice(0, 3).map(function (w) { return Array.from(w)[0]; }).join('').toUpperCase();
  }

  /** Show the clinic's name across the app: header, menu, and window.currentUser for other screens. */
  function applyBranding(p) {
    var name = p && p.clinic && p.clinic.name;
    if (!name) return;
    var h1 = document.querySelector('#app-section .header-info h1');
    if (h1) h1.textContent = name;
    var sub = document.querySelector('#a-sheet .who span');
    if (sub) sub.textContent = name;
    var u = currentUser();
    if (u && u.clinic_name !== name) {
      u.clinic_name = name;
      window.currentUser = u;
      try { localStorage.setItem('mb_user', JSON.stringify(u)); } catch (e) {}
    }
    var headerSub = document.querySelector('.header-info p');
    if (headerSub && u.full_name) headerSub.textContent = u.full_name + ' · ' + name;
  }

  function owner() { return ((currentUser() || {}).clinic_role || 'owner') === 'owner'; }
  var checking = null;
  /** Called by auth.js after every sign-in or session restore. */
  function onSignedIn(user) {
    var uid = (user && (user.id || user.uid)) || '';
    if (S.userId && S.userId !== uid) { close(); S.profile = null; }
    S.userId = uid;
    var cached = readCache();
    if (cached) applyBranding(cached);
    if (checking) return checking;
    checking = (async function () {
      for (var attempt = 0; attempt < 3; attempt++) {
        try {
          var p = await api('GET', '/profile');
          if (S.userId !== uid) return;  // signed out meanwhile
          if (p && p.status === 'completed') {
            S.profile = p; cacheProfile(p); applyBranding(p);
          } else if (!owner()) {
            return;   // only the owner sets up the clinic; its staff never see that
          } else if (!S.root || S.mode !== 'onboard') {
            close();
            startOnboarding(p);
          }
          return;
        } catch (err) {
          if (err && err.status === 401) return;
          if (!(err && 'status' in err)) console.error('[clinic] onboarding check failed', err);
          await new Promise(function (res) { setTimeout(res, 1500 * (attempt + 1)); });
        }
      }
    })().finally(function () { checking = null; });
    return checking;
  }

  function onSignedOut() {
    close();
    S.profile = null; S.data = null; S.userId = '';
    try { localStorage.removeItem(cacheKey()); } catch (e) {}
    var h1 = document.querySelector('#app-section .header-info h1');
    if (h1) h1.textContent = '';
  }

  function toast(msg, isErr) {
    var t = document.createElement('div');
    t.className = 'cp-toast' + (isErr ? ' err' : ''); t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }

  window.ClinicProfile = {
    onSignedIn: onSignedIn,
    onSignedOut: onSignedOut,
    openProfile: openProfile,
    editLook: editLook,
    clinicName: clinicName,
    clinicInitials: clinicInitials,
    smaller: smaller,
    get profile() { return S.profile; }
  };
})();
