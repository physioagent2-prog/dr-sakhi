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
  assert.deepEqual(r.mmt.map(x => [x.muscle, x.left, x.right, x.grade]), [['Deltoid', '', '', '3+/5']]);
  assert.deepEqual(r.notes.map(n => n.text), ['Remarks: Diabetic, on metformin']);
  assert.equal(r.patientName, 'Asha Mehta');
  assert.ok(!r.missing.some(m => ['chief_complaint', 'rom', 'mmt', 'special_tests'].includes(m.key)));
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
  const r = run(['Name: Asha Mehta', 'Mobile: 98765 43210', 'Address: 12 MG Road', 'Occupation: Teacher', 'Lives alone']);
  assert.deepEqual(r.notes.map(n => n.text), ['Lives alone']);
});

test('ROM rows: sides, movements, ranges, and pain that was not written', () => {
  const r = run(['ROM', 'Right knee flexion\t0-120\t0-135', 'Knee (L)\t130\t135\tmoderate', 'Shoulder abduction 95 110']);
  assert.deepEqual(r.rom.map(x => [x.joint, x.active, x.passive, x.pain]), [['Right knee flexion', '0-120', '0-135', ''], ['Knee (L)', '130', '135', 'Mod'], ['Shoulder abduction', '95', '110', '']]);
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

// The clinic's own "Physical therapy evaluation form", with an invented patient.
test('every section of the evaluation form is read, and the treatment plan is kept apart', () => {
  const r = run([
    'PHYSICAL THERAPY EVALUATION FORM', '1. PATIENT INFORMATION', 'Name: Asha Mehta Date: 21/12/2026', 'Occupation: Teacher Referred By (Doctor): Dr. A Rao', 'Diagnosis: Right knee osteoarthritis',
    '2. MEDICAL HISTORY', '☑ Hypertension ☐ Diabetes ☐ Heart Disease', '☑ Thyroid Disorder ☐ Arthritis', 'Allergies: Penicillin Medications: Amlodipine', 'Previous Injuries / Surgeries: Fall in 2019',
    '3. PRESENT COMPLAINT', 'Chief Complaint: Knee pain on stairs', 'Onset: ☐ Sudden ☑ Gradual ☐ Post-Trauma', 'Duration: 3 months', 'Pain Type: ☐ Sharp ☑ Dull', 'Pain Intensity (0-10): 5/10',
    'Aggravating Factors: Stairs, squatting', 'Relieving Factors: Rest', 'Associated Symptoms: ☑ Swelling ☐ Numbness', '4. FUNCTIONAL ASSESSMENT', 'Limitations in: Walking, bending', 'Activities of Daily Living Affected: Sitting on the floor',
    '5. POSTURE & OBSERVATION', 'Posture: ☐ Normal ☑ Scoliosis', 'Gait: ☐ Normal ☑ Antalgic ☐ Limp'], [
    '6. RANGE OF MOTION (ROM)', 'Joint/Region\tActive\tPassive\tPain\tLimitation', 'Neck', 'Knee\t100\t110\tMild\tStiff at end range', 'Ankle\tFull\tFull',
    '7. MUSCLE STRENGTH TESTING (MMT)', 'Muscle Group\tLeft\tRight\tGrade (0-5)', 'Quadriceps\t5/5\t3+/5', 'Hip abductors\t4\t4-', 'Left hamstrings 4/5',
    '8. SPECIAL TESTS / NEUROLOGICAL', 'Special Tests Used: McMurray +ve', 'Sensations: Normal', 'Reflexes: Hypoactive', '9. ASSESSMENT SUMMARY', 'Findings: Weak quadriceps', 'Problem List: Pain on stairs', 'Unable to squat', 'MRI: small meniscus tear', 'B.P: 130/80',
    '10. TREATMENT PLAN', 'Short Term Goals: Less pain', 'Duration: 4 weeks', 'Modalities: IFT, ultrasound', 'Therapist Signature: ____']);
  const v = k => r.get(k) && r.get(k).value;
  assert.deepEqual({ ref: v('referred_by'), dx: v('diagnosis'), all: v('allergies'), meds: v('medications'), prev: v('previous_injuries'), dur: v('duration'), worse: v('aggravating_factors'), better: v('relieving_factors'), adl: v('adl_affected') },
    { ref: 'Dr. A Rao', dx: 'Right knee osteoarthritis', all: 'Penicillin', meds: 'Amlodipine', prev: 'Fall in 2019', dur: '3 months', worse: 'Stairs, squatting', better: 'Rest', adl: 'Sitting on the floor' });
  assert.deepEqual([v('conditions'), v('onset'), v('pain_types'), v('associated_symptoms'), v('functional_limitations'), v('posture_observation'), v('gait')],
    [['Hypertension', 'Thyroid disorder'], 'Gradual', ['Dull'], ['Swelling'], ['Walking', 'Bending'], ['Scoliosis'], 'Antalgic']);
  assert.deepEqual(r.rom.map(x => [x.joint, x.active, x.passive, x.pain, x.limitation]), [['Knee', '100', '110', 'Mild', 'Stiff at end range'], ['Ankle', 'Full', 'Full', '', '']]);
  assert.deepEqual(r.mmt.map(x => [x.muscle, x.left, x.right, x.grade]), [['Quadriceps', '5/5', '3+/5', ''], ['Hip abductors', '4', '4-', ''], ['Hamstrings', '4/5', '', '']]);
  assert.deepEqual([v('special_tests'), v('sensations'), v('reflexes'), v('findings'), v('problem_list'), v('reports'), v('blood_pressure')],
    ['McMurray +ve', 'Normal', 'Hypoactive', 'Weak quadriceps', 'Pain on stairs\nUnable to squat', 'MRI: small meniscus tear', '130/80']);
  assert.equal(r.plan, true);
  assert.deepEqual(r.notes, []); assert.deepEqual(r.missing, []);
  assert.ok(!JSON.stringify(r.fields).includes('4 weeks') && !JSON.stringify(r.fields).includes('ultrasound') && !r.text.includes('ultrasound'));
  assert.deepEqual(r.planned, ['Short Term Goals: Less pain', 'Duration: 4 weeks', 'Modalities: IFT, ultrasound']);     // kept by itself; the empty signature line is not
});

test('a table that only says normal, and a crossed-out group', () => {
  const r = run(['Range of motion', 'WNL', 'MMT: WFL', 'Associated symptoms: NA']);
  assert.equal(r.get('rom_normal').value, true); assert.equal(r.get('mmt_normal').value, true);
  assert.deepEqual(r.get('associated_symptoms').value, ['None']);
  assert.ok(!r.missing.some(m => ['rom', 'mmt'].includes(m.key)));
});

test('a printed list of conditions without readable ticks is never taken as a diagnosis', () => {
  const f = run(['2. MEDICAL HISTORY', 'Hypertension Diabetes Heart Disease Asthma', 'Thyroid Disorder Arthritis Recent Surgery']).get('conditions');
  assert.deepEqual(f.value, []); assert.equal(f.check, true);
});

// What the reader really returns for the printed form: joined words, titles missed, notes beside the boxes. Invented patient.
test('the printed form as the reader sees it', () => {
  const r = run(['1. PATIENT INFORMATION', 'Name: Asha MehtaDate:12/12/25', 'Asha', 'Adrss: C-204, Green Avenue', '0cupation: Clerk', 'Phone:9812345670', 'Diagnosis: PTFL sprain',
    'HypertensionDiabetesHeart DiseaseAsthmaRespiratory Disorder', 'Thyroid DisorderArthritisNeurological DisorderRecent SurgeryOther:', '140/90', 'Allergies:PeanutMedications:',
    'Chief Complaint: Shoulder\tPain since -5 months', 'Onset of Symptoms: SuddenGradualPost-TraumaDuration:', 'Pain Type: SharpDul Burning Throbbing Radiatingo', '5. POSTURE & OBSERVATION', 'Normal'],
  ['Flex- 160.', 'IR-85', 'Neck-\tShoulder- ER\u201430"', 'Elbow- WFL\tHip-', 'Knee-\tAnkle-', 'Muscle Group |Left| Right | Grade (0-5)', 'Abductor-3/5', 'Quadriceps 3+15 415', 'Sensations: NormalDecreased Absent\tHawkins +ve',
    'Goals (Short-Term / Long-Term):', 'Less pain', 'Treatment Modalities Planned: Exercise Therapy Manual Therapy', 'Frequency:5 sessions/week Duration:2 weeks', 'Therapist\'s Name & Signature: Dr X']);
  const v = k => r.get(k) && r.get(k).value;
  assert.deepEqual([v('diagnosis'), v('blood_pressure'), v('allergies'), v('chief_complaint'), v('duration'), v('medications')], ['PTFL sprain', '140/90', 'Peanut', 'Shoulder', '5 months', undefined]);
  // Printed choices with nothing marked: the doctor is asked, nothing is picked, not even a lone "Normal"
  for (const k of ['conditions', 'pain_types', 'posture_observation']) { assert.deepEqual(v(k), [], k); assert.equal(r.get(k).check, true); }
  assert.deepEqual([v('onset'), v('sensations')], ['', '']);
  assert.deepEqual(r.rom.map(x => [x.joint, x.active]), [['Flex', '160'], ['IR', '85'], ['Shoulder ER', '30'], ['Elbow', 'WFL']]);
  assert.deepEqual(r.mmt.map(x => [x.muscle, x.left, x.right, x.grade]), [['Abductor', '', '', '3/5'], ['Quadriceps', '3+/5', '4/5', '']]);
  assert.equal(r.mmt[1].check, true);
  assert.deepEqual(r.notes.map(n => n.text), ['Hawkins +ve']);
  assert.equal(r.plan, true);
  assert.ok(!/Green|98123|Clerk|Less pain|Dr X/.test(JSON.stringify([r.fields.map(f => f.value), r.notes])));
});

test('two findings joined by "and" were written by hand', () => {
  assert.deepEqual(run(['Pain type: sharp and burning']).get('pain_types').value, ['Sharp', 'Burning']);
});

test('words written next to a printed heading are kept', () => {
  const r = run(['3. PRESENT COMPLAINT\tACL repair in May', 'Chief Complaint: Knee pain']);
  assert.equal(r.get('chief_complaint').value, 'ACL repair in May\nKnee pain');
});

test('the text for sorting by meaning has the findings, not who the patient is or the plan', () => {
  const lines = ['Patient Name: Asha Mehta', 'Address: 12 Palm Road', 'Near the lake', 'Ph: 9876543210', 'Diagnosis: Frozen shoulder', 'Asha sleeps badly', 'Gender:', 'Occupation: ____',
    'Treatment Plan', 'Ultrasound 5 min'].map((text, i) => ({ text, conf: 1, low: 0, y: i * 30, h: 20 }));
  const r = parse([{ lines }]);
  assert.equal(r.text, 'Diagnosis: Frozen shoulder\nthe patient sleeps badly');
  assert.deepEqual(r.personal, ['Patient Name: Asha Mehta', 'Address: 12 Palm Road', 'Near the lake', 'Ph: 9876543210']);       // kept, only not sent
  assert.deepEqual(r.planned, ['Ultrasound 5 min']); assert.deepEqual(r.notes, []);
});

test('a grade read without the space before it is still a grade', () => {
  assert.deepEqual(parse([{ lines: [L('MMT: Deltoid3+/5')] }]).mmt.map((x) => [x.muscle, x.grade]), [['Deltoid', '3+/5']]);
});
