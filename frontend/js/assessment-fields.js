/* Move Better: the sections and fields of an assessment, in the order of the clinic's paper
 * "Physical therapy evaluation form" (sections 2 to 9), plus what doctors write beside the printed boxes.
 *
 * One list for every way of recording: the form (js/assessment-form.js), the notes from a recording or a scan
 * (js/assessment-note.js), the scanner (js/scan-parse.js), voice notes (backend/app/services/voice.py uses the same keys), the patient's record
 * and the AI planner's summary. The treatment plan (section 10 of the paper) is made on the Plan page.
 *
 * type     text | area | one (pick one, or Other) | many (pick any, or Other) | score (0-10) | flag | rom | mmt
 * names    the labels a paper may use for it, in lower case
 * patient  kept in the patient's record (medical history, referring doctor), not in the assessment
 * away     not on the form or in the reminder (asked at registration, or only found on paper); kept with the notes if a sheet or a recording has it
 * beside   not printed on the paper form, so a sheet without it is not reported as incomplete
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AssessmentFields = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SECTIONS = [
    { id: 'diagnosis', side: 1, icon: 'stethoscope', title: 'Diagnosis', fields: [
      { key: 'diagnosis', label: 'Diagnosis', type: 'area', ph: 'Medical or physiotherapy diagnosis', names: ['diagnosis', 'provisional diagnosis', 'medical diagnosis', 'dx'] },
      { key: 'body_part', label: 'Body part', type: 'text', beside: true, ph: 'e.g. Knee, lower back', names: ['body part', 'affected part', 'affected area', 'site of pain', 'location of pain', 'pain location', 'pain site'] },
      { key: 'affected_side', label: 'Affected side', type: 'one', beside: true, options: ['Left', 'Right', 'Both'], names: ['affected side', 'side affected', 'side'] },
      { key: 'referred_by', label: 'Referred by (doctor)', type: 'text', patient: true, away: true, ph: 'Name of the doctor', names: ['referred by', 'referred by doctor', 'referring doctor', 'ref by', 'reference by'] },
    ] },
    { id: 'history', side: 1, icon: 'file-text', title: 'Medical history', note: 'Saved in the patient\'s record, so it is already here next time.', fields: [
      { key: 'conditions', label: 'Known conditions', type: 'many', patient: true, none: true, names: ['medical history', 'past medical history', 'known conditions', 'medical conditions', 'co morbidities', 'comorbidities', 'past history'],
        options: ['Hypertension', 'Diabetes', 'Heart disease', 'Asthma', 'Respiratory disorder', 'Thyroid disorder', 'Arthritis', 'Neurological disorder', 'Recent surgery'] },
      { key: 'allergies', label: 'Allergies', type: 'text', patient: true, names: ['allergies', 'allergy'] },
      { key: 'medications', label: 'Medications', type: 'area', patient: true, ph: 'One medicine per line', names: ['medications', 'medication', 'current medications', 'current medication', 'medicines', 'drug history'] },
      { key: 'previous_injuries', label: 'Previous injuries or surgeries', type: 'area', patient: true, names: ['previous injuries / surgeries', 'previous injuries/surgeries', 'previous injuries surgeries', 'previous injuries or surgeries', 'previous injuries', 'previous surgeries', 'past surgeries', 'surgical history'] },
      { key: 'blood_pressure', label: 'Blood pressure', type: 'text', beside: true, ph: 'e.g. 120/80', names: ['blood pressure', 'bp', 'b p'] },
    ] },
    { id: 'complaint', side: 1, icon: 'activity', title: 'Present complaint', fields: [
      { key: 'chief_complaint', label: 'Chief complaint', type: 'area', ph: 'The main problem, in the patient\'s words', names: ['chief complaint', 'chief complaints', 'presenting complaint', 'present complaint', 'main complaint', 'complaint', 'complaints', 'c/o', 'cc', 'complains of'] },
      { key: 'onset', label: 'Onset', type: 'one', options: ['Sudden', 'Gradual', 'Post-trauma'], names: ['onset of symptoms', 'onset', 'mode of onset', 'type of onset'] },
      { key: 'duration', label: 'Duration', type: 'text', ph: 'e.g. 3 months', names: ['duration', 'duration of symptoms', 'duration of pain', 'pain since', 'since'] },
      { key: 'pain_types', label: 'Pain type', type: 'many', options: ['Sharp', 'Dull', 'Burning', 'Throbbing', 'Radiating'], names: ['pain type', 'type of pain', 'nature of pain', 'pain nature', 'character of pain', 'quality of pain', 'pain quality'] },
      { key: 'pain_intensity', label: 'Pain intensity now', type: 'score', names: ['pain intensity', 'pain intensity now', 'pain score', 'pain scale', 'pain level', 'pain rating', 'severity of pain', 'pain severity', 'vas', 'vas score', 'nprs', 'nrs', 'intensity of pain', 'intensity'] },
      { key: 'pain_worst', label: 'Pain at its worst', type: 'score', beside: true, names: ['pain at worst', 'pain at its worst', 'worst pain', 'maximum pain'] },
      { key: 'aggravating_factors', label: 'What makes it worse', type: 'area', ph: 'Aggravating factors, e.g. stairs, lifting the arm', names: ['aggravating factors', 'aggravating factor', 'aggravated by', 'worse with'] },
      { key: 'relieving_factors', label: 'What makes it better', type: 'area', ph: 'Relieving factors, e.g. rest, ice', names: ['relieving factors', 'relieving factor', 'relieved by', 'eased by', 'easing factors', 'better with'] },
      { key: 'associated_symptoms', label: 'Associated symptoms', type: 'many', none: true, options: ['Tingling', 'Numbness', 'Weakness', 'Swelling'], names: ['associated symptoms', 'associated symptom', 'other symptoms', 'symptoms'] },
    ] },
    { id: 'function', side: 1, icon: 'footprints', title: 'Functional assessment', fields: [
      { key: 'functional_limitations', label: 'Difficulty with', type: 'many', none: true, options: ['Walking', 'Sitting', 'Standing', 'Bending', 'Lifting', 'Sleeping'], names: ['functional assessment', 'functional limitations', 'functional limitation', 'limitations in', 'limitation in', 'limitations', 'activity limitations', 'activity limitation', 'adl limitations', 'difficulty in', 'difficulty with'] },
      { key: 'adl_affected', label: 'Daily activities affected', type: 'area', ph: 'e.g. combing hair, climbing stairs, squatting', names: ['activities of daily living affected', 'activities of daily living', 'daily activities affected', 'adl affected', 'adls affected', 'adl', 'adls'] },
    ] },
    { id: 'posture', side: 2, icon: 'user', title: 'Posture and observation', fields: [
      { key: 'posture_observation', label: 'Posture', type: 'many', options: ['Normal', 'Forward head', 'Rounded shoulders', 'Scoliosis', 'Kyphosis', 'Pelvic tilt'], names: ['posture observation', 'postural observation', 'posture assessment', 'postural assessment', 'posture'] },
      { key: 'gait', label: 'Gait (walking)', type: 'one', options: ['Normal', 'Antalgic', 'Unsteady', 'Limp'], names: ['gait', 'gait pattern', 'gait analysis'] },
      { key: 'observations', label: 'Other observations', type: 'area', beside: true, ph: 'e.g. balance, swelling, scars, tender points', names: ['observation', 'observations', 'on observation', 'balance', 'palpation', 'tenderness'], keep: ['balance', 'palpation', 'tenderness'] },
    ] },
    { id: 'rom', side: 2, icon: 'bone', title: 'Range of motion (ROM)', fields: [
      { key: 'rom_normal', label: 'All tested joints are within normal limits', type: 'flag' },
      { key: 'rom', label: 'Range of motion', type: 'rom', names: ['range of motion', 'range of motion rom', 'rom assessment', 'rom', 'range of movement', 'joint rom'] },
    ] },
    { id: 'strength', side: 2, icon: 'dumbbell', title: 'Muscle strength (MMT)', fields: [
      { key: 'mmt_normal', label: 'All tested muscles are within normal limits', type: 'flag' },
      { key: 'mmt', label: 'Muscle strength', type: 'mmt', names: ['muscle strength testing', 'muscle strength testing mmt', 'muscle strength', 'manual muscle testing', 'manual muscle test', 'manual muscle testing mmt', 'muscle testing', 'muscle power', 'mmt'] },
    ] },
    { id: 'tests', side: 2, icon: 'search', title: 'Special tests and nerves', fields: [
      { key: 'special_tests', label: 'Special tests', type: 'area', ph: 'Test and result, e.g. McMurray positive, SLR negative', names: ['special tests used', 'special tests', 'special test'] },
      { key: 'sensations', label: 'Sensation', type: 'one', options: ['Normal', 'Decreased', 'Absent'], names: ['sensations', 'sensation', 'sensory'] },
      { key: 'reflexes', label: 'Reflexes', type: 'one', options: ['Normal', 'Hypoactive', 'Hyperactive'], names: ['reflexes', 'reflex', 'deep tendon reflexes', 'dtr'] },
    ] },
    { id: 'summary', side: 2, icon: 'clipboard-list', title: 'Assessment summary', fields: [
      { key: 'findings', label: 'Findings', type: 'area', names: ['findings', 'clinical findings', 'assessment findings', 'key findings'] },
      { key: 'problem_list', label: 'Problem list', type: 'area', ph: 'One problem per line', names: ['problem list', 'problems list', 'problems'] },
    ] },
    { id: 'reports', side: 2, icon: 'scan-text', title: 'Reports', fields: [
      { key: 'reports', label: 'Reports and scans (MRI, X-ray)', type: 'area', beside: true, ph: 'What the report says', names: ['reports and scans', 'reports', 'scan report', 'investigations', 'investigation', 'mri', 'mri findings', 'mri report', 'x ray', 'xray', 'x-ray', 'ct scan', 'usg', 'radiology'], keep: ['mri', 'x ray', 'xray', 'x-ray', 'ct scan', 'usg'] },
    ] },
    // Whatever a recording or a sheet says beside the sections above. Nothing is thrown away.
    { id: 'extra', side: 2, icon: 'clipboard-list', title: 'Extra details', fields: [
      { key: 'doctor_notes', label: 'Extra details', type: 'area', beside: true, ph: 'Anything that does not fit a section above', names: [] },
      { key: 'personal_details', label: 'Personal details', type: 'area', away: true, names: [] },              // never sent to the AI planner
      { key: 'paper_plan', label: 'Treatment plan on the paper', type: 'area', away: true, names: [] },         // the plan itself is made on the Plan page
    ] },
  ];

  var FIELDS = [];
  SECTIONS.forEach(function (s) { s.fields.forEach(function (f) { f.section = s.id; FIELDS.push(f); }); });

  var JOINTS = ['Neck', 'Shoulder', 'Elbow', 'Hip', 'Knee', 'Ankle'];
  var ROM_PAIN = ['No', 'Mild', 'Mod', 'Severe'];
  var GRADES = ['0', '1', '2', '3-', '3', '3+', '4-', '4', '4+', '5', 'Normal'];
  var MUSCLES = ['Neck flexors', 'Neck extensors', 'Shoulder flexors', 'Shoulder extensors', 'Shoulder abductors', 'Shoulder internal rotators', 'Shoulder external rotators', 'Elbow flexors', 'Elbow extensors',
    'Wrist extensors', 'Grip', 'Trunk flexors', 'Trunk extensors', 'Hip flexors', 'Hip extensors', 'Hip abductors', 'Hip adductors', 'Quadriceps', 'Hamstrings', 'Ankle dorsiflexors', 'Ankle plantarflexors'];

  function field(key) { return FIELDS.filter(function (f) { return f.key === key; })[0]; }
  function list(v) { return (Array.isArray(v) ? v : v ? String(v).split(/,\s*/) : []).filter(Boolean).map(String); }
  function bare(v) { return String(v == null ? '' : v).replace(/(^|, )Other:\s*/g, '$1').trim(); }

  // Words older records and other people's lists use for the same choice.
  var SAME = { thyroid: 'thyroid disorder', neurological: 'neurological disorder', 'post traumatic': 'post-trauma', 'post-traumatic': 'post-trauma', 'post trauma': 'post-trauma', bilateral: 'both', na: 'none', 'n/a': 'none', nil: 'none' };
  /** The form's own choice for a word, or null. */
  function option(f, word) {
    var w = bare(word).toLowerCase(); w = SAME[w] || w;
    return (f.options || []).concat(f.none ? ['None'] : []).filter(function (o) { return o.toLowerCase() === w; })[0] || null;
  }

  function romRows(v) { return (Array.isArray(v) ? v : []).filter(function (r) { return r && (r.active || r.passive || r.limitation || (r.pain && r.pain !== 'No' && r.pain !== 'Not noted')); }); }
  function mmtRows(v) { return (Array.isArray(v) ? v : []).filter(function (r) { return r && (r.left || r.right || r.grade); }); }

  // Records saved by an earlier version, or by voice only, keep some answers under these names.
  var EARLIER = { chief_complaint: 'complaint', pain_intensity: 'pain_score', associated_symptoms: 'symptoms', rom: 'range_of_motion' };
  /** What an assessment (as the server sends it, or as the app holds it) has for a field. */
  function value(a, key) {
    var x = (a && a.extra) || {}, v = x[key] !== undefined ? x[key] : a ? a[key] : undefined;
    if ((v === undefined || v === null || (v === '' && key === 'chief_complaint')) && EARLIER[key] && a) v = x[EARLIER[key]] !== undefined ? x[EARLIER[key]] : a[EARLIER[key]];
    return v == null ? '' : v;
  }

  /** A field's value as one line of plain words, '' when nothing was recorded. */
  function text(f, v) {
    if (f.type === 'rom') return typeof v === 'string' ? v : romRows(v).map(function (r) {
      return r.joint + ': ' + [r.active && 'active ' + r.active, r.passive && 'passive ' + r.passive, r.pain && r.pain !== 'Not noted' && 'pain ' + r.pain.toLowerCase(), r.limitation && 'limitation ' + r.limitation].filter(Boolean).join(', ');
    }).join('; ');
    if (f.type === 'mmt') return typeof v === 'string' ? v : mmtRows(v).map(function (r) {
      return (r.muscle || 'Muscle') + ': ' + [r.left && 'left ' + r.left, r.right && 'right ' + r.right, r.grade && 'grade ' + r.grade].filter(Boolean).join(', ');
    }).join('; ');
    if (f.type === 'flag') return v === true ? 'Yes' : '';
    if (f.type === 'score') return v === '' || v == null ? '' : v + '/10';
    return bare(Array.isArray(v) ? v.join(', ') : v);
  }

  /* The patient's medical history is kept under the questions the registration page used to ask. */
  var HISTORY = { conditions: 'Known conditions (check all that apply)', medications: 'Current medications', allergies: 'Allergies', previous_injuries: 'Previous injuries or surgeries' };
  function historyObject(raw) {
    var h = raw;
    if (typeof h === 'string' && h.trim().charAt(0) === '{') { try { h = JSON.parse(h); } catch (_) { h = {}; } }
    if (typeof h === 'string' && h.trim()) { var o = {}; o[HISTORY.conditions] = ['Other: ' + h.trim()]; return o; }   // written as plain text
    return h && typeof h === 'object' && !Array.isArray(h) ? h : {};
  }
  function historyIn(raw) {
    var h = historyObject(raw), out = {};
    Object.keys(HISTORY).forEach(function (k) { out[k] = k === 'conditions' ? (Array.isArray(h[HISTORY[k]]) ? h[HISTORY[k]] : list(h[HISTORY[k]])) : String(h[HISTORY[k]] || ''); });
    return out;
  }
  /** Everything the form shows from the patient's record: the medical history. */
  function patientAnswers(p) { return historyIn(p.medical_history); }
  /** The history to save: what is there now, with the given answers changed. Other questions stay as they are. */
  function historyOut(raw, answers) {
    var h = Object.assign({}, historyObject(raw));
    Object.keys(HISTORY).forEach(function (k) { if (answers[k] !== undefined) h[HISTORY[k]] = answers[k]; });
    return h;
  }

  return { SECTIONS: SECTIONS, FIELDS: FIELDS, JOINTS: JOINTS, ROM_PAIN: ROM_PAIN, GRADES: GRADES, MUSCLES: MUSCLES, HISTORY: Object.keys(HISTORY),
    PATIENT: FIELDS.filter(function (f) { return f.patient && !f.away; }).map(function (f) { return f.key; }), patientAnswers: patientAnswers,
    field: field, list: list, bare: bare, option: option, romRows: romRows, mmtRows: mmtRows, value: value, text: text, historyIn: historyIn, historyOut: historyOut };
});
