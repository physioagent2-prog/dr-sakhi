// Rules that turn a scanned sheet into assessment fields. Run: node --test tests/frontend/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, sameName } = require('../../frontend/js/scan-parse.js');

const L = (text, low = 0.99) => ({ text, conf: 0.99, low, cells: text.split('\t').map(t => ({ text: t })) });
const run = (...pages) => {
  const r = parse(pages.map(p => ({ lines: p.map(x => (typeof x === 'string' ? L(x) : x)) })));
  r.get = k => r.fields.find(f => f.key === k);
  return r;
};

test('a complete two-page sheet fills every field, in page order', () => {
  const r = run(
    ['SAKHI PHYSIO CARE', 'Physiotherapy Assessment Form', 'Patient Name: Asha Mehta Age: 46 Phone: 98765 43210', 'Date: 21/12/2026',
      'Chief Complaint: Right shoulder pain while lifting arm overhead since 3', 'weeks', 'Onset of Symptoms: Gradual', 'Pain Intensity (0-10): 7/10',
      'Pain Type: Sharp, radiating', 'Associated Symptoms: Tingling, weakness', 'Posture Observation: Forward head, rounded shoulders'],
    ['Range of Motion', 'Joint\tActive ROM\tPassive ROM\tPain', 'Shoulder\t110\t130\tSevere', 'Neck\t40\t45\tMild', 'Elbow\t135\t140\tNo',
      "Special Tests: Neer's positive, Hawkins positive", 'Functional Limitations: Lifting, sleeping, combing hair', 'MMT: Deltoid 3+/5', 'Remarks: Diabetic, on metformin']);
  assert.equal(r.get('chief_complaint').value, 'Right shoulder pain while lifting arm overhead since 3 weeks');
  assert.equal(r.get('onset').value, 'Gradual');
  assert.equal(r.get('pain_intensity').value, 7);
  assert.deepEqual(r.get('pain_types').value, ['Sharp', 'Radiating']);
  assert.deepEqual(r.get('associated_symptoms').value, ['Tingling', 'Weakness']);
  assert.deepEqual(r.get('posture_observation').value, ['Forward head', 'Rounded shoulders']);
  assert.deepEqual(r.get('functional_limitations').value, ['Lifting', 'Sleeping', 'combing hair']);
  assert.deepEqual(r.rom.map(x => [x.joint, x.active, x.passive, x.pain]), [['Shoulder', '110', '130', 'Severe'], ['Neck', '40', '45', 'Mild'], ['Elbow', '135', '140', 'No']]);
  assert.deepEqual(r.notes.map(n => n.text), ['MMT: Deltoid 3+/5', 'Remarks: Diabetic, on metformin']);
  assert.equal(r.patientName, 'Asha Mehta');
  assert.deepEqual(r.missing, []);
});

test('nothing is invented: absent or empty fields stay missing', () => {
  const r = run(['Chief complaint: Low back pain', 'Pain type: ____', 'Onset:']);
  assert.deepEqual(r.fields.map(f => f.key), ['chief_complaint']);
  assert.ok(r.missing.some(m => m.key === 'pain_intensity'));
  assert.deepEqual(run(['', '   ']).fields, []);
});

test('an unclear pain score is left for the doctor, never guessed', () => {
  for (const bad of ['7//0', '4-6', '0 1 2 3 4 5 6 7 8 9 10', '17/10', '1710', 'bad']) {
    const f = run([`Pain score: ${bad}`]).get('pain_intensity');
    assert.equal(f.value, null, bad); assert.equal(f.check, true);
  }
  for (const [good, n] of [['7/10', 7], ['10', 10], ['0/10', 0], ['6 out of 10', 6]]) assert.equal(run([`VAS: ${good}`]).get('pain_intensity').value, n);
});

test('denied symptoms are not ticked', () => {
  const f = run(['Associated symptoms: no tingling, numbness absent, swelling']).get('associated_symptoms');
  assert.deepEqual(f.value, ['no tingling', 'numbness absent', 'Swelling']);
});

test('a printed list of choices is not read as findings', () => {
  assert.deepEqual(run(['Pain type: Sharp Dull Burning Throbbing Radiating']).get('pain_types').value, []);
  assert.equal(run(['Onset: Sudden / Gradual / Post-trauma']).get('onset').value, '');
  assert.deepEqual(run(['Functional limitations: Walking, sitting, standing, bending']).get('functional_limitations').value, ['Walking', 'Sitting', 'Standing', 'Bending']);
  const ticks = run(['Pain type: ☑ Sharp ☐ Dull ☐ Burning ☑ Radiating']).get('pain_types');
  assert.deepEqual(ticks.value, ['Sharp', 'Radiating']); assert.equal(ticks.check, true);
});

test('hard-to-read letters are marked for checking', () => {
  const r = run([L('Chief complaint: Light shoulder pain', 0.6), 'Associated symptoms: Jingling']);
  assert.equal(r.get('chief_complaint').check, true);
  assert.deepEqual(r.get('associated_symptoms').value, ['Tingling']); assert.equal(r.get('associated_symptoms').check, true);
});

test('patient details stay out of the notes', () => {
  const r = run(['Name: Asha Mehta', 'Mobile: 98765 43210', 'Address: 12 MG Road', 'Occupation: Teacher', 'Gait: antalgic']);
  assert.deepEqual(r.notes.map(n => n.text), ['Gait: antalgic']);
});

test('ROM rows: sides, movements, ranges, and pain that was not written', () => {
  const r = run(['ROM', 'Right knee flexion\t0-120\t0-135', 'Knee (L)\t130\t135\tmoderate', 'Shoulder abduction 95 110']);
  assert.deepEqual(r.rom.map(x => [x.joint, x.active, x.passive, x.pain]), [['Right knee flexion', '0-120', '0-135', 'Not noted'], ['Knee (L)', '130', '135', 'Mod'], ['Shoulder abduction', '95', '110', 'Not noted']]);
  assert.equal(run(['Knee pain for 3 weeks']).rom.length, 0);
  assert.equal(run(['ROM', 'Knee\t1300\t135']).rom.length, 0);
  assert.equal(run(['ROM', 'Knee\t190\t135']).rom[0].check, true);
});

test('the name on the paper is compared with the chosen patient', () => {
  assert.equal(sameName('Mrs Asha Mehta', 'Asha Mehta'), true);
  assert.equal(sameName('Acha Mehta', 'Asha Mehta'), true);
  assert.equal(sameName('Ravi Shah', 'Asha Mehta'), false);
  assert.equal(sameName('', 'Asha Mehta'), null);
});
