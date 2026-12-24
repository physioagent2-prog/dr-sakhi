/* =========================================
   UI NAVIGATION & TABS
   ========================================= */

// SECURITY: enterClinicDirectly() with fake tokens has been REMOVED.
// All authentication now goes through real Supabase Auth via /api/auth/login.

function show(id, btn) {
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    if (btn) btn.classList.add('active');
    
    // Control Trash Bin visibility
    const trashFab = document.getElementById('trash-fab');
    if (trashFab) {
        if (id === 'dashboard') {
            trashFab.style.display = 'flex';
        } else {
            trashFab.style.display = 'none';
        }
    }

    // Proactively refresh dropdowns when entering sensitive tabs
    if (id === 'appointments' || id === 'assessment' || id === 'session-design' || id === 'treatment-plan') {
        loadPatientSelects();
    }

    if (id === 'register') showRegForm();

    if (id === 'assessment') {
        initAssessmentUI();
    }
}

/**
 * CLINICAL SNAPSHOT GENERATORS
 * Creates structured JSON mirrors of the UI state for specific database tables.
 */

function getPatientSnapshot() {
    return {
        "Patient Profile": {
            "Full Name": document.getElementById('reg-name').value,
            "Date of Birth": document.getElementById('reg-dob').value,
            "Age": document.getElementById('reg-age').value,
            "Gender": document.getElementById('reg-gender').value,
            "Contact Number": document.getElementById('reg-phone').value,
            "Address": document.getElementById('reg-address').value,
            "Problem": document.getElementById('reg-problem').value,
            "Occupation": document.getElementById('reg-occupation').value
        }
    };
}

function getAppointmentSnapshot(patientName) {
    let displayTime = schedSelectedTime || "--";
    if (schedSelectedTime) {
        let [h, m] = schedSelectedTime.split(':');
        h = parseInt(h);
        let ampm = h >= 12 ? 'PM' : 'AM';
        let h12 = h % 12 || 12;
        displayTime = `${String(h12).padStart(2,'0')}:${m} ${ampm}`;
    }

    const sessEl = document.getElementById('sched-session-number');
    const sessVal = sessEl ? sessEl.value : '1';
    const sessionText = sessVal === '1' ? 'Session 1 — Initial Assessment' : `Session ${sessVal}`;

    return {
        "Appointment Details": {
            "Patient Name": patientName || document.getElementById('s-name').textContent,
            "Date": schedSelectedDate || "--",
            "Time Slot": displayTime,
            "Status": schedSelectedStatus,
            "Session": sessionText
        }
    };
}

function getAssessmentSnapshot() {
    const onsetVal = document.querySelector('input[name="as-onset"]:checked')?.value;
    const onsetText = sanitizeClinicalText(onsetVal, 'as-onset-other-val');
    
    const getChecked = (name, otherValId) => {
        let vals = Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map(cb => cb.value);
        if (vals.includes('Other')) {
            const other = document.getElementById(otherValId)?.value.trim();
            if (other) vals = vals.map(v => v === 'Other' ? `Other: ${other}` : v);
        }
        return vals;
    };

    const romData = [];
    document.querySelectorAll('#as-rom-tbody tr').forEach(tr => {
        const joint = tr.getAttribute('data-joint') || tr.querySelector('.rom-joint-name')?.value || 'Unknown';
        romData.push({
            "Joint": joint,
            "Active ROM": formatClinicalMeasure(tr.querySelector('.rom-active')?.value),
            "Passive ROM": formatClinicalMeasure(tr.querySelector('.rom-passive')?.value),
            "Pain": tr.querySelector('.rom-pain')?.value
        });
    });

    const customFunctional = Array.from(document.querySelectorAll('.as-custom-functional-val'))
                                  .map(input => input.value.trim())
                                  .filter(v => v);

    return {
        "Chief Complaint & Pain": {
            "Patient Name": document.getElementById('assessment-patient-search').value,
            "Chief Complaint": document.getElementById('as-complaint').value,
            "Onset of Symptoms": onsetText,
            "Pain Intensity": document.getElementById('as-pain-slider').value + "/10",
            "Pain Type": getChecked('as-pain-type', 'as-pain-other-val'),
            "Associated Symptoms": getChecked('as-symptoms', 'as-symptoms-other-val')
        },
        "Range of Motion & Posture": {
            "Posture Observation": getChecked('as-posture', 'as-posture-other-val'),
            "ROM Assessment": romData,
            "Special Tests Used": document.getElementById('as-special-tests').value,
            "Functional Limitations": [...getChecked('as-functional', 'as-func-other-val'), ...customFunctional]
        }
    };
}

function getAudioSnapshot(fileName, filePath, transcript) {
    return {
        "Audio Metadata": {
            "File Name": fileName,
            "File Path": filePath || "N/A",
            "Transcript": transcript
        }
    };
}

/* =========================================
   SESSION & AUTH MANAGEMENT
   ========================================= */

let currentUser = null;

async function checkSession() {
    // auth.js AuthModule validates the token with the server.
    // If AuthModule isn't loaded yet (race), fall back to showing auth page.
    if (window.AuthModule && window.AuthModule.checkSession) {
        await window.AuthModule.checkSession();
    } else {
        const authPage = document.getElementById('auth-page');
        const appSection = document.getElementById('app-section');
        if (authPage) authPage.style.display = 'flex';
        if (appSection) appSection.style.display = 'none';
    }
}

function setupAuthenticatedUI() {
    const authPage = document.getElementById('auth-page');
    const appSection = document.getElementById('app-section');
    if (authPage)   authPage.style.display   = 'none';
    if (appSection) appSection.style.display = 'block';

    const user = window.currentUser || JSON.parse(localStorage.getItem('mb_user') || '{}');
    if (user) {
        const displayName = user.full_name || (user.email ? user.email.split('@')[0] : 'Admin');
        const nameEl = document.getElementById('current-user-name');
        if (nameEl) nameEl.textContent = displayName;
        // Dynamically set top-right avatar initials from account holder's name
        const avatarEl = document.querySelector('.user-avatar');
        if (avatarEl) {
            const parts = displayName.replace(/^(Dr\.?\s+)/i, '').trim().split(/\s+/);
            const initials = parts.length >= 2
                ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
                : displayName.slice(0, 2).toUpperCase();
            avatarEl.textContent = initials || 'DS';
        }
        currentUser = user;
    }

    // Admin tab always visible (single-clinic setup)
    const adminTab = document.getElementById('admin-nav-tab');
    if (adminTab) adminTab.style.display = 'block';

    // Initial data load
    loadDashboard();
}
/* OLD auth-form handler removed — now handled by auth.js */

/* =========================================
   DASHBOARD LOGIC
   ========================================= */

async function loadDashboard() {
    try {
        const stats = await API.getDashboardStats();
        if (document.getElementById('stat-patients')) {
            document.getElementById('stat-patients').textContent = stats.active_patients;
            document.getElementById('stat-pending').textContent = stats.pending_appointments;
            document.getElementById('stat-appointments').textContent = stats.today_appointments;
            document.getElementById('stat-sessions').textContent = stats.sessions_week;
            
            const welcomeText = stats.today_appointments > 0 
                ? `You have ${stats.today_appointments} patients scheduled for today. Best of luck with your sessions!`
                : `No appointments scheduled for today yet. Use this time for patient record management!`;
            document.getElementById('dashboard-welcome').textContent = welcomeText;
        }
        
        // Populate Smart Appointments Board
        if (document.getElementById('appointments-board-list')) {
            try {
                schedAllAppointments = await API.getAppointments();
                renderAppointmentsBoard(); // Use default active filter
            } catch(e) {
                console.error("Failed to load appointments for board", e);
            }
        }
        
        // Populate Trash Bin
        if (stats.cancelled_list) {
            renderTrashList(stats.cancelled_list);
        }

        // Populate selection dropdowns (also gives the pending list its phone numbers)
        await loadPatientSelects();

        renderNewPatients(schedAllAppointments.filter(a => a.status === 'Pending'));
    } catch (err) {
        console.error("Dashboard stats failed", err);
    }
}

/** The dashboard's New patients list: appointments without a time yet, newest registration first. */
function renderNewPatients(waiting) {
    const container = document.getElementById('pending-patients-list');
    if (!container) return;
    document.getElementById('pending-count-badge').textContent = waiting.length;
    if (!waiting.length) {
        container.innerHTML = DS.empty({ icon: 'circle-check', title: 'No one is waiting', text: 'Patients saved from Register appear here until they are booked or assessed.' });
        return;
    }
    const rows = waiting.map(a => {
        const p = allPatientsRaw.find(x => x.id === a.patient_id) || { id: a.patient_id, full_name: a.patient_name || 'Patient' };
        return { a, p, since: p.created_at || a.created_at };
    }).sort((x, y) => String(y.since).localeCompare(String(x.since)));
    container.innerHTML = rows.map(({ a, p, since }, i) => {
        const initials = p.full_name.trim().split(/\s+/).map(n => n[0]).join('').toUpperCase().slice(0, 2);
        return `
        <div class="pending-patient-row ds-prow np-row${i === 0 ? ' first' : ''}" style="animation-delay:${Math.min(i, 8) * 40}ms">
            <div class="ds-prow-av">${escapeHtml(initials)}</div>
            <div class="ds-prow-info">
                <button type="button" class="ds-prow-name np-name" data-np="view">${escapeHtml(p.full_name)}</button>
                <div class="ds-prow-sub">${escapeHtml(patientLine(p) || 'No phone')}</div>
                ${p.problem ? `<div class="np-problem">${escapeHtml(p.problem)}</div>` : ''}
                <div class="ds-prow-sub">Registered ${escapeHtml(getTimeAgo(new Date(since)).toLowerCase())}${a.session_number > 1 ? ` · Waiting for session ${Number(a.session_number)}` : ''}</div>
            </div>
            <div class="np-actions">
                <button type="button" class="ds-prow-btn" data-np="schedule">Schedule</button>
                <button type="button" class="ds-prow-btn" data-np="assess">Start assessment</button>
            </div>
        </div>`;
    }).join('');
    container.querySelectorAll('.np-row').forEach((row, i) => row.addEventListener('click', e => {
        const { a, p } = rows[i], action = e.target.closest('[data-np]')?.dataset.np;
        if (action === 'view') openViewPanel(p.id);
        if (action === 'schedule') navigateToBooking(p.id, p.full_name, a.id);
        if (action === 'assess') addAssessmentFor(p.id, a.session_number || 1);
    }));
}

/**
 * The first save of an assessment for a patient still waiting for a time means the visit is happening now:
 * their appointment gets today's date and time, so they move from New patients to the Appointments list.
 */
async function markVisitStarted(patientId, sessionNumber) {
    try {
        const waiting = (await API.getAppointments()).find(a => a.patient_id === patientId && a.status === 'Pending'
            && !a.date && a.session_number === sessionNumber);
        if (!waiting) return;
        const now = new Date();
        let minute = now.getHours() * 60 + now.getMinutes();
        for (let tries = 0; tries < 10 && minute < 1440; tries++, minute++) {  // two patients can't share a minute
            const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
            try {
                await API.updateAppointment(waiting.id, { date: localToday(), time, status: 'Confirmed' });
                break;
            } catch (err) {
                if (err.status !== 409) throw err;
            }
        }
        loadDashboard();
    } catch (err) {
        console.error('The appointment stays under New patients', err);  // the assessment itself is saved
    }
}

function getTimeAgo(date) {
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);
    
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
}

function navigateToBooking(patientId, patientName, appointmentId) {
    // Open scheduler modal in "pending booking" mode
    pendingBookingPatientId = patientId;
    pendingBookingPatientName = patientName;
    pendingBookingApptId = appointmentId || null;  // existing appointment to PATCH
    openSchedulerModal();
    selectStatus('Confirmed');  // booking a time is why they came here; Pending stays one tap away
}


let allPatients = [];     // Deduplicated list for search dropdowns
let allPatientsRaw = [];  // Full list for aggregated session lookups

async function loadPatientSelects() {
    const selects = [
        document.getElementById('appt-patient-select')
    ];
    
    try {
        const rawPatients = await API.getPatients();

        // Phone kyarek "phone" ane kyarek "contact_number" ma hoy chhe -> ek j field banavo
        rawPatients.forEach(p => { if (!p.phone) p.phone = p.contact_number || ''; });

        allPatientsRaw = rawPatients; // Store full list for aggregated lookups
        
        // DEDUPLICATION LOGIC: Filter unique Name + Phone pairs
        const uniqueMap = new Map();
        rawPatients.forEach(p => {
            const key = `${(p.full_name || "").toLowerCase()}_${(p.phone || "").toLowerCase()}`;
            if (!uniqueMap.has(key)) {
                uniqueMap.set(key, p);
            }
        });
        allPatients = Array.from(uniqueMap.values());
        
        console.log("Loaded Unique Patients:", allPatients.length);
        
        // Populate standard selects
        selects.forEach(select => {
            if (!select) return;
            const currentVal = select.value;
            select.innerHTML = '<option value="">— Select registered patient —</option>';
            allPatients.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.id;
                opt.textContent = p.phone ? `${p.full_name} (${p.phone})` : p.full_name;
                select.appendChild(opt);
            });
            select.value = currentVal;
        });

        // Initialize Searchable Select for Session Design Builder
        setupSessionDesignSearch();

        // Initialize Searchable Select for Treatment Plan Viewer
        setupTreatmentViewerSearch();

        // Initialize Searchable Select for Assessment Page
        setupAssessmentSearch();

        return true;
    } catch (err) {
        console.error("Failed to load patients for selects", err);
        return false;
    }
}

async function refreshPatientList() {
    const ok = await loadPatientSelects();
    if (ok) {
        showToast(`Patient list refreshed (${allPatients.length} patients)`, 'success');
    } else {
        showToast('Could not load patient list. Check internet / login again.', 'warning');
    }
}

/**
 * Opens the assessment for a patient. With no session given it picks the latest session from their
 * appointments; pass a session number to add or continue that session's assessment (also used from
 * the patient panel's "Add assessment").
 */
async function selectAssessmentPatient(p, sessionNumber = null) {
    const searchInput = document.getElementById('assessment-patient-search');
    const hiddenIdInput = document.getElementById('assessment-patient-id');
    searchInput.value = p.full_name;
    hiddenIdInput.value = p.id;
    showToast(`Clinical Session Initialized: ${p.full_name}`, "info");

    // Choose the method again for every patient
    currentAssessmentMode = null;
    const mainArea = document.getElementById('as-main-content-area');
    const step2 = document.getElementById('as-step-2-container');
    if (mainArea) mainArea.classList.add('is-locked');
    if (step2) step2.style.display = 'block';
    applyAssessmentModeUI();
    document.querySelectorAll('.status-dot').forEach(dot => dot.classList.remove('green'));
    document.querySelectorAll('.mode-option-v2').forEach(btn => btn.classList.remove('active'));

    // Aggregate sessions for ALL IDs matching this name + phone
    await loadAggregatedSessions({ name: p.full_name, phone: p.phone || p.contact_number }, 'assessment-sessions-list', 'assessment-session-select');
    if (sessionNumber) document.getElementById('assessment-session-select').value = sessionNumber;
    await loadAssessmentForSession();
}

/* ---------- Assessments added or finished later (drafts) ---------- */

const AS_MANUAL_INPUTS = ['as-complaint', 'as-pain-slider', 'as-special-tests', 'as-onset-other-val', 'as-pain-other-val',
    'as-symptoms-other-val', 'as-posture-other-val', 'as-func-other-val'];

let patientAssessments = [];   // saved assessments of the selected patient, one per session
let loadedAssessment = null;   // the one shown in the form right now

function escapeHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function assessmentStatus(a) {
    return a && a.status === 'draft' ? 'draft' : 'completed';
}

function clearAssessmentForm() {
    AS_MANUAL_INPUTS.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = (id === 'as-pain-slider' ? '5' : '');
    });
    const painDisplay = document.getElementById('pain-val-display');
    if (painDisplay) painDisplay.textContent = '5/10';
    document.querySelectorAll('#assessment input[type="checkbox"], #assessment input[type="radio"]').forEach(el => el.checked = false);
    ['as-onset-other-wrapper', 'as-pain-other-wrapper', 'as-symptoms-other-wrapper', 'as-posture-other-wrapper', 'as-func-other-wrapper']
        .forEach(id => toggleAsOther(id, false));
    document.querySelectorAll('.custom-functional-item').forEach(el => el.remove());
    document.querySelectorAll('.rom-custom-row').forEach(row => row.remove());
    document.querySelectorAll('.rom-active, .rom-passive').forEach(el => el.value = '');
    document.querySelectorAll('.rom-pain').forEach(el => {
        Array.from(el.options).filter(o => o.value === 'Not noted').forEach(o => o.remove());
        el.selectedIndex = 0;
    });
    const notes = document.getElementById('pt-notes');
    if (notes) notes.value = '';
    const statusEl = document.getElementById('pt-audio-status');
    if (statusEl) statusEl.style.display = 'none';
}

// Ticks the boxes of a checkbox/radio group; values not in the group go to its "Other" box.
function fillAsGroup(name, values, otherCheckId, otherValId, otherWrapperId) {
    const list = (Array.isArray(values) ? values : (values ? String(values).split(/,\s*/) : [])).filter(Boolean);
    const inputs = Array.from(document.querySelectorAll(`#assessment input[name="${name}"]`));
    const others = [];
    list.forEach(v => {
        const text = String(v);
        const match = inputs.find(i => i.value === text && i.value !== 'Other');
        if (match) match.checked = true;
        else others.push(text.replace(/^Other:\s*/, ''));
    });
    if (others.length && otherCheckId) {
        const check = document.getElementById(otherCheckId);
        if (check) check.checked = true;
        const val = document.getElementById(otherValId);
        if (val) val.value = others.join(', ');
        toggleAsOther(otherWrapperId, true);
    }
    return others;
}

function fillAssessmentForm(a) {
    clearAssessmentForm();
    if (!a) return;
    document.getElementById('as-complaint').value = a.chief_complaint || a.complaint || '';
    const pain = parseInt(a.pain_intensity ?? a.pain_score, 10);
    if (!isNaN(pain)) {
        document.getElementById('as-pain-slider').value = pain;
        document.getElementById('pain-val-display').textContent = pain + '/10';
    }
    fillAsGroup('as-onset', a.onset ? [a.onset] : [], 'as-onset-other-radio', 'as-onset-other-val', 'as-onset-other-wrapper');
    fillAsGroup('as-pain-type', a.pain_types, 'as-pain-other-check', 'as-pain-other-val', 'as-pain-other-wrapper');
    fillAsGroup('as-symptoms', a.associated_symptoms ?? a.symptoms, 'as-symptoms-other-check', 'as-symptoms-other-val', 'as-symptoms-other-wrapper');
    fillAsGroup('as-posture', a.posture_observation, 'as-posture-other-check', 'as-posture-other-val', 'as-posture-other-wrapper');
    // Functional limitations: known boxes, then one custom row per other entry
    const extraFunctional = fillAsGroup('as-functional', a.functional_limitations, null);
    extraFunctional.forEach(v => {
        addAsFunctionalRow();
        const inputs = document.querySelectorAll('.as-custom-functional-val');
        inputs[inputs.length - 1].value = v;
    });
    document.getElementById('as-special-tests').value = a.special_tests || '';
    if (Array.isArray(a.rom)) {
        a.rom.forEach(r => {
            if (!r || !(r.active || r.passive || (r.pain && r.pain !== 'No'))) return;
            let tr = document.querySelector(`#as-rom-tbody tr.rom-fixed-row[data-joint="${CSS.escape(r.joint || '')}"]`);
            if (!tr) {
                addAsROMRow();
                const rows = document.querySelectorAll('#as-rom-tbody tr.rom-custom-row');
                tr = rows[rows.length - 1];
                tr.querySelector('.rom-joint-name').value = r.joint || '';
            }
            tr.querySelector('.rom-active').value = r.active || '';
            tr.querySelector('.rom-passive').value = r.passive || '';
            const sel = tr.querySelector('.rom-pain');
            // A scanned sheet may not say anything about pain: keep that, instead of showing "No"
            if (r.pain === 'Not noted') sel.add(new Option('Not noted'));
            if (r.pain) sel.value = r.pain;
        });
    }
    if (a.transcript) document.getElementById('pt-notes').value = a.transcript;
}

function renderAssessmentBanner(sessionNumber) {
    const banner = document.getElementById('as-existing-banner');
    if (!banner) return;
    const a = loadedAssessment;
    if (!a) {
        banner.className = 'as-existing-banner new';
        banner.innerHTML = `<b>Session ${sessionNumber}: new assessment.</b> Fill it now or save a draft and finish it later.`;
    } else {
        const draft = assessmentStatus(a) === 'draft';
        const when = a.updated_at ? new Date(a.updated_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
        const how = { voice: 'via audio script', scan: 'from a scanned sheet' }[a.entry_mode] || 'manually';
        banner.className = 'as-existing-banner ' + (draft ? 'draft' : 'done');
        banner.innerHTML = draft
            ? `<b>Session ${sessionNumber}: draft saved ${escapeHtml(when)}</b> (${how}). It is loaded below, so continue where you left off.`
            : `<b>Session ${sessionNumber}: assessment completed ${escapeHtml(when)}</b> (${how}). It is loaded below, so you can update it.`;
    }
    banner.style.display = 'block';
    const planBtn = document.getElementById('as-generate-plan');
    if (planBtn) planBtn.style.display = (a && assessmentStatus(a) !== 'draft') ? '' : 'none';
    if (a && assessmentStatus(a) !== 'draft') {
        banner.innerHTML += ` <button type="button" class="as-chip done" onclick="openTreatmentPlanFromAssessment()">✨ Generate Treatment Plan</button>`;
    }

    // Every saved session of this patient, to jump between them or start a new one
    const chips = document.getElementById('as-session-chips');
    if (!chips) return;
    const maxSaved = patientAssessments.reduce((m, x) => Math.max(m, x.session_number), 0);
    const maxInput = parseInt(document.getElementById('assessment-session-select').getAttribute('data-max-existing') || 0, 10) || 0;
    const nextSession = Math.max(maxSaved, maxInput, sessionNumber) + 1;
    chips.innerHTML = patientAssessments.map(x => {
        const draft = assessmentStatus(x) === 'draft';
        const on = x.session_number === sessionNumber ? ' on' : '';
        return `<button type="button" class="as-chip ${draft ? 'draft' : 'done'}${on}" onclick="openAssessmentSession(${x.session_number})">S${x.session_number} · ${draft ? 'Draft' : 'Done'}</button>`;
    }).join('') + `<button type="button" class="as-chip add" onclick="openAssessmentSession(${nextSession})">+ Session ${nextSession}</button>`;
}

// Opens AI treatment planning for exactly this patient and assessment session (js/treatment-ai.js).
function openTreatmentPlanFromAssessment(patientId, sessionNumber) {
    patientId = patientId || document.getElementById('assessment-patient-id').value;
    sessionNumber = sessionNumber || parseInt(document.getElementById('assessment-session-select').value || 1, 10) || 1;
    if (!patientId) { showToast('Select a patient first', 'error'); return; }
    if (!window.TreatmentAI) { showToast('Treatment planning is still loading. Try again in a moment.', 'error'); return; }
    window.TreatmentAI.openFromAssessment(patientId, sessionNumber);
}

// Loads the saved assessment (if any) for the selected patient and session into both forms.
async function loadAssessmentForSession() {
    const patientId = document.getElementById('assessment-patient-id').value;
    const sessionNumber = parseInt(document.getElementById('assessment-session-select').value || 1, 10) || 1;
    if (!patientId) return;
    try {
        patientAssessments = await API.listAssessments(patientId);
    } catch (err) {
        patientAssessments = [];
        console.warn('Could not load saved assessments', err);
    }
    loadedAssessment = patientAssessments.find(a => a.session_number === sessionNumber) || null;
    fillAssessmentForm(loadedAssessment);
    if (!loadedAssessment && sessionNumber === 1) {  // what the front desk wrote down starts the first assessment
        document.getElementById('as-complaint').value = allPatientsRaw.find(p => p.id === patientId)?.problem || '';
    }
    renderAssessmentBanner(sessionNumber);
    if (window.AssessmentScan) AssessmentScan.onSession(patientId, sessionNumber, loadedAssessment);
}

function openAssessmentSession(sessionNumber) {
    document.getElementById('assessment-session-select').value = sessionNumber;
    loadAssessmentForSession();
}

// From the patient panel: go to Assessment with this patient and session ready, then choose manual or voice.
async function addAssessmentFor(patientId, sessionNumber = null) {
    closeViewPanel();
    const navBtn = Array.from(document.querySelectorAll('.nav .nav-btn')).find(b => (b.getAttribute('onclick') || '').includes("'assessment'"));
    if (navBtn) navBtn.click(); else show('assessment', null);
    window.scrollTo(0, 0);
    if (!allPatientsRaw.length) await loadPatientSelects();
    let p = allPatientsRaw.find(x => x.id === patientId);
    if (!p) {
        try { p = (await API.getPatientProfile(patientId)).patient; } catch (e) { p = null; }
    }
    if (!p) { showToast('Could not open this patient. Please try again.', 'error'); return; }
    if (!sessionNumber) {
        const saved = await API.listAssessments(patientId).catch(() => []);
        const draft = saved.find(a => assessmentStatus(a) === 'draft');
        sessionNumber = draft ? draft.session_number : (saved.reduce((m, a) => Math.max(m, a.session_number), 0) + 1);
    }
    await selectAssessmentPatient(p, sessionNumber);
    document.getElementById('as-step-2-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function setupAssessmentSearch() {
    const searchInput = document.getElementById('assessment-patient-search');
    const resultsList = document.getElementById('assessment-search-results');
    const hiddenIdInput = document.getElementById('assessment-patient-id');

    if (!searchInput || !resultsList) return;

    // Prevent multiple listeners
    if (searchInput.hasAttribute('data-has-listener')) return;
    searchInput.setAttribute('data-has-listener', 'true');

    // Changing the session number loads that session's saved assessment (or a blank one)
    const sessionInput = document.getElementById('assessment-session-select');
    if (sessionInput) sessionInput.addEventListener('change', () => loadAssessmentForSession());

    searchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();
        resultsList.innerHTML = '';
        
        if (!query) {
            resultsList.classList.remove('active');
            return;
        }

        if (!allPatients || allPatients.length === 0) {
            console.warn("No patients loaded for search");
            return;
        }

        const filtered = allPatients.filter(p => {
            const name = (p.full_name || "").toLowerCase();
            const phone = (p.phone || p.contact_number || "").toLowerCase();
            return name.includes(query) || phone.includes(query);
        });

        if (filtered.length > 0) {
            resultsList.classList.add('active');
            filtered.forEach(p => {
                const phone = p.phone || p.contact_number || '--';
                
                const li = document.createElement('li');
                li.className = 'search-result-item';
                li.style.padding = '12px 16px';
                li.innerHTML = `
                    <div style="font-weight:600; color:#2d3748;">${p.full_name} <span style="font-weight:400; color:#718096; font-size:12px; margin-left:8px;">(${phone})</span></div>
                    <div style="color:#a0aec0; font-size:11px; margin-top:2px;">Patient Clinical Profile</div>
                `;
                
                li.onclick = () => {
                    resultsList.classList.remove('active');
                    selectAssessmentPatient(p);
                };
                resultsList.appendChild(li);
            });
        } else {
            resultsList.classList.add('active');
            const li = document.createElement('li');
            li.className = 'search-result-item';
            li.style.color = '#7f8c8d';
            li.style.cursor = 'default';
            li.textContent = 'No matching patients found';
            resultsList.appendChild(li);
        }
    });

    // Close results on blur
    document.addEventListener('click', (e) => {
        if (!searchInput.contains(e.target) && !resultsList.contains(e.target)) {
            resultsList.classList.remove('active');
        }
    });
}

/* =========================================
   CLINICAL FORMS HANDLERS
   ========================================= */

// PATIENT REGISTRATION
const regVal = id => document.getElementById(id).value.trim();
const localToday = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/** Whole years from a YYYY-MM-DD date until today. */
function yearsSince(day) {
    const [y, m, d] = day.split('-').map(Number), now = new Date();
    return now.getFullYear() - y - (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d) ? 1 : 0);
}

/** Age from the date of birth, or the age staff typed plus the years since then. '' when neither is known. */
function patientAge(p) {
    if (p.dob) return yearsSince(p.dob);
    if (p.age === undefined || p.age === null || p.age === '') return '';
    return Number(p.age) + (p.age_on ? Math.max(0, yearsSince(p.age_on)) : 0);
}

/** The ten digits of an Indian number, also when pasted as "+91 98765 43210" or "098765 43210". */
function tenDigits(text) {
    let d = String(text || '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    else if (d.length === 11 && d[0] === '0') d = d.slice(1);
    return d;
}

function ageProblem(age) {
    if (!age) return 'Enter the age, or the date of birth.';
    return /^\d{1,3}$/.test(age) && Number(age) <= 120 ? '' : 'Enter the age in years, from 0 to 120.';
}

function dobProblem(input) {
    if (!input.value) return input.validity.badInput ? 'Enter the full date, or clear it.' : '';
    if (input.value > localToday()) return 'Date of birth can\'t be in the future.';
    return yearsSince(input.value) > 120 ? 'Check the year of birth.' : '';
}

const REG_CHECKS = {
    'reg-name': v => (v ? '' : 'Enter the patient\'s full name.'),
    'reg-dob': () => dobProblem(document.getElementById('reg-dob')),
    'reg-age': ageProblem,
    'reg-gender': v => (v ? '' : 'Select the gender.'),
    'reg-phone': v => (!v ? 'Enter the contact number.' : v.length === 10 ? '' : `Enter 10 digits. This has ${v.length}.`),
    'reg-email': v => (!v || V1.EMAIL.test(v) ? '' : 'Use an address like name@example.com, or leave it empty.')
};

function checkRegField(id) {
    const problem = REG_CHECKS[id](regVal(id));
    document.getElementById(id + '-err').textContent = problem;
    document.getElementById(id).setAttribute('aria-invalid', problem ? 'true' : 'false');
    return !problem;
}

/** The date of birth decides the age; without one, staff type the age. */
function syncRegAge() {
    const age = document.getElementById('reg-age'), dob = regVal('reg-dob');
    const known = !!dob && !REG_CHECKS['reg-dob']();
    if (known) age.value = yearsSince(dob);
    else if (age.readOnly) age.value = '';
    age.readOnly = known;
    if (known) checkRegField('reg-age');
}

function hideRegDuplicates() {
    const box = document.getElementById('reg-dup');
    box.hidden = true;
    box.innerHTML = '';
}

/** Families often share a number, so this only warns: open the existing patient, or carry on. */
function showRegDuplicates(matches) {
    const box = document.getElementById('reg-dup');
    box.innerHTML = `<b>This number is already registered</b>
        <p>Open the patient if it is the same person. If a family member shares the number, save them as new.</p>
        ${matches.slice(0, 5).map(p => `<div class="reg-dup-row"><span>${escapeHtml(p.full_name)}<small>${escapeHtml(patientLine(p))}</small></span>
            <button type="button" class="ds-btn" data-open="${escapeHtml(p.id)}">Open</button></div>`).join('')}
        ${matches.length > 5 ? `<p>and ${matches.length - 5} more</p>` : ''}
        <button type="button" class="ds-btn ds-btn-soft" data-anyway>Save as a new patient</button>`;
    box.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openViewPanel(b.dataset.open)));
    box.querySelector('[data-anyway]').addEventListener('click', () => saveNewPatient(true));
    box.hidden = false;
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/** "34 y · Female · +91 9876543210" */
function patientLine(p) {
    const age = patientAge(p);
    return [age === '' ? '' : `${age} y`, p.gender, p.phone].filter(Boolean).join(' · ');
}

let regBusy = false;

async function saveNewPatient(numberChecked = false) {
    if (regBusy) return;
    const bad = Object.keys(REG_CHECKS).filter(id => !checkRegField(id));
    if (bad.length) {
        document.getElementById(bad[0]).focus();
        return;
    }
    hideRegDuplicates();
    const btn = document.getElementById('reg-save');
    regBusy = btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
        const phone = regVal('reg-phone');
        if (!numberChecked) {
            // A failed check must never stop a registration
            const all = await API.getPatients().catch(() => []);
            const matches = all.filter(p => tenDigits(p.phone) === phone);
            if (matches.length) {
                showRegDuplicates(matches);
                return;
            }
        }
        const data = {
            full_name: regVal('reg-name'), dob: regVal('reg-dob'), gender: regVal('reg-gender'), phone: `+91 ${phone}`,
            email: regVal('reg-email'), address: regVal('reg-address'), occupation: regVal('reg-occupation'),
            problem: regVal('reg-problem'), clinical_snapshot: getPatientSnapshot()
        };
        if (!data.dob) Object.assign(data, { age: Number(regVal('reg-age')), age_on: localToday() });
        const patient = await API.registerPatient(data);
        // An appointment without a time is what puts the patient under New patients on the dashboard
        const waiting = await API.bookAppointment({
            patient_id: patient.id, session_type: 'Initial Assessment', session_number: 1, status: 'Pending'
        }).catch(err => { console.error(err); return null; });
        showRegDone(patient, waiting);
        loadDashboard();
    } catch (err) {
        showToast('The patient could not be saved: ' + escapeHtml(err.message), 'warning');
    } finally {
        regBusy = btn.disabled = false;
        btn.textContent = 'Save patient';
    }
}

/** The patient is saved from here on, so the form is cleared: saving again can't create them twice. */
function showRegDone(patient, waiting) {
    const form = document.getElementById('patient-reg-form');
    form.reset();
    form.hidden = true;
    document.getElementById('reg-done').hidden = false;
    document.getElementById('reg-done-title').textContent = `${patient.full_name} is saved`;
    document.getElementById('reg-done-text').textContent = waiting
        ? 'They are now under New patients on the dashboard.'
        : 'They could not be added to New patients on the dashboard. Book the appointment now so they are not missed.';
    document.getElementById('reg-book').onclick = () => {
        DSShell.go('dashboard');
        navigateToBooking(patient.id, patient.full_name, waiting ? waiting.id : '');
    };
    window.scrollTo(0, 0);
    document.getElementById('reg-done-title').focus({ preventScroll: true });
}

function showRegForm() {
    document.getElementById('reg-done').hidden = true;
    document.getElementById('patient-reg-form').hidden = false;
}

const regForm = document.getElementById('patient-reg-form');
if (regForm) {
    const dob = document.getElementById('reg-dob'), phone = document.getElementById('reg-phone');
    dob.max = localToday();
    dob.addEventListener('input', syncRegAge);
    phone.addEventListener('input', () => {
        const digits = tenDigits(phone.value).slice(0, 10);
        if (phone.value !== digits) phone.value = digits;
        hideRegDuplicates();
    });
    Object.keys(REG_CHECKS).forEach(id => {
        const el = document.getElementById(id);
        el.addEventListener('blur', () => { if (el.value.trim()) checkRegField(id); });
        // Once a problem is shown, clear it as soon as it is fixed
        el.addEventListener('input', () => { if (el.getAttribute('aria-invalid') === 'true') checkRegField(id); });
    });
    regForm.addEventListener('submit', e => { e.preventDefault(); saveNewPatient(); });
    regForm.addEventListener('reset', () => {
        hideRegDuplicates();
        document.getElementById('reg-age').readOnly = false;
        Object.keys(REG_CHECKS).forEach(id => {
            document.getElementById(id + '-err').textContent = '';
            document.getElementById(id).removeAttribute('aria-invalid');
        });
    });
    document.getElementById('reg-again').addEventListener('click', () => { showRegForm(); document.getElementById('reg-name').focus(); });
}


// APPOINTMENT BOOKING (Unified with Scheduler Modal)
const apptForm = document.getElementById('appt-book-form');
if (apptForm) {
    apptForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const patientSelect = document.getElementById('appt-patient-select');
        const patientId = patientSelect.value;
        const patientName = patientSelect.options[patientSelect.selectedIndex].text.split(' (')[0];
        
        if (!patientId) {
            alert('Please select a patient!');
            return;
        }

        // Open unified scheduler with this patient selected
        pendingBookingPatientId = patientId;
        pendingBookingPatientName = patientName;
        pendingBookingApptId = null; 

        // Pre-fill date/time from form if user already picked them
        const preDate = document.getElementById('appt-date').value;
        const preTime = document.getElementById('appt-time').value;
        if (preDate) schedSelectedDate = preDate;
        if (preTime) schedSelectedTime = preTime;

        openSchedulerModal();
    });
}

/* =========================================
   AI CLINICAL ASSISTANT (CHATBOT)
   ========================================= */

function openChatbot() {
    document.getElementById('chatbot-section').style.display = 'block';
}

function closeChatbot() {
    document.getElementById('chatbot-section').style.display = 'none';
}

async function sendChat() {
    const input = document.getElementById('chat-input');
    const msg = input.value.trim();
    if (!msg) return;

    displayChatMessage('user', msg);
    input.value = '';

    try {
        const patientId = document.getElementById('tpv-patient-id')?.value || 
                          document.getElementById('assessment-patient-id')?.value || 
                          null;
        const sessionNum = parseInt(document.getElementById('tp-session-select')?.value || 
                                    document.getElementById('assessment-session-select')?.value || 
                                    document.getElementById('assessment-session-select')?.getAttribute('data-max-existing') ||
                                    1);

        const response = await API.chat(msg, patientId, sessionNum);
        displayChatMessage('ai', response.ai_response);
    } catch (err) {
        displayChatMessage('ai', 'Error: ' + err.message);
    }
}

function displayChatMessage(role, text) {
    const chatContainer = document.getElementById('chat-messages');
    const msgDiv = document.createElement('div');
    msgDiv.className = `chat-msg ${role}`;
    msgDiv.innerHTML = `
        <div class="chat-bubble">
            <div class="chat-sender">${role === 'ai' ? 'Dr. Sakhi AI' : 'You'}</div>
            <div class="chat-text">${text.replace(/\n/g, '<br>')}</div>
        </div>
    `;
    chatContainer.appendChild(msgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

/* =========================================
   UI TOGGLES & MODALS
   ========================================= */

function openPTPanel() {
    document.getElementById('pt-overlay').classList.add('open');
    document.getElementById('pt-panel').classList.add('open');
    document.body.style.overflow = 'hidden';
    loadSavedVoiceNotes();
}

// When the voice panel opens on an empty notes box, show what was already saved for this patient and session.
async function loadSavedVoiceNotes() {
    const notesEl = document.getElementById('pt-notes');
    const patientId = document.getElementById('assessment-patient-id')?.value;
    const sessionNumber = parseInt(document.getElementById('assessment-session-select')?.value || 1) || 1;
    if (!notesEl || notesEl.value.trim() || !patientId) return;
    try {
        const saved = await API.getAssessment(patientId, sessionNumber);
        if (saved && saved.transcript && !notesEl.value.trim()) notesEl.value = saved.transcript;
    } catch (err) {
        console.warn('Could not load saved voice notes', err);
    }
}

function closePTPanel() {
    document.getElementById('pt-overlay').classList.remove('open');
    document.getElementById('pt-panel').classList.remove('open');
    document.body.style.overflow = '';
}

function switchAudioMode(mode, btn) {
    document.querySelectorAll('.audio-mode-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.audio-mode-content').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('audio-mode-' + mode).classList.add('active');
}

/* =========================================
   AI CLINICAL ASSISTANT (AUDIO & WHISPER)
   ========================================= */

let mediaRecorder;
let audioChunks = [];
let recordInterval;
let startTime;
let audioContext;
let analyser;
let dataArray;
let animationId;

/**
 * Premium Integrated Recording Toggle
 */
function toggleInlineRecording() {
    const btn = document.getElementById('inline-record-btn');
    const status = document.getElementById('pt-record-status');
    const parent = document.querySelector('.pt-notes-container');
    
    if (mediaRecorder && mediaRecorder.state === 'recording' && currentAudioTarget === 'notes') {
        mediaRecorder.stop();
        btn.querySelector('span').textContent = '🎤';
        status.style.display = 'none';
        parent.classList.remove('recording-active');
    } else {
        startTranscribableRecording('notes');
        btn.querySelector('span').textContent = '⏹️';
        status.style.display = 'flex';
        parent.classList.add('recording-active');
    }
}


function updateInlineTimer() {
    const diff = Math.floor((Date.now() - startTime) / 1000);
    const mins = Math.floor(diff / 60).toString().padStart(2, '0');
    const secs = (diff % 60).toString().padStart(2, '0');
    
    const inlineTimer = document.getElementById('inline-record-timer');
    if (inlineTimer) inlineTimer.textContent = `${mins}:${secs}`;
    
    const chatTimer = document.getElementById('chat-record-timer');
    if (chatTimer) chatTimer.textContent = `${mins}:${secs}`;
    
    const workTimer = document.getElementById('workspace-mic-status');
    if (workTimer && mediaRecorder && mediaRecorder.state === 'recording') {
        workTimer.textContent = `${mins}:${secs} Listening...`;
    }
}

/**
 * GENERIC RECORDING UTILITY
 */
let currentAudioTarget = null; // 'chat', 'notes', or 'workspace'

async function startTranscribableRecording(target) {
    currentAudioTarget = target;
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        // Compressed speech (about 15 min fits in the 4 MB upload limit). Browsers and the Android WebView differ,
        // so use the first format this one can record.
        const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
        const mimeType = (window.MediaRecorder && MediaRecorder.isTypeSupported)
            ? preferred.find(t => MediaRecorder.isTypeSupported(t)) : undefined;
        const options = { audioBitsPerSecond: 32000 };
        if (mimeType) options.mimeType = mimeType;
        mediaRecorder = new MediaRecorder(stream, options);
        audioChunks = [];

        // Setup Visualizer if target is notes (where the canvas lives)
        if (target === 'notes') {
            setupWaveformVisualizer(stream);
        }

        mediaRecorder.ondataavailable = (e) => audioChunks.push(e.data);
        mediaRecorder.onstop = async () => {
            const type = (mediaRecorder.mimeType || mimeType || 'audio/webm').split(';')[0];
            const ext = type.includes('mp4') ? 'm4a' : (type.includes('ogg') ? 'ogg' : 'webm');
            const audioBlob = new Blob(audioChunks, { type });
            const file = new File([audioBlob], `recording_${Date.now()}.${ext}`, { type });
            clearTimeout(recordLimitTimer);
            if (animationId) cancelAnimationFrame(animationId);
            
            // Cleanup UI
            stream.getTracks().forEach(t => t.stop());
            if (audioContext && target === 'notes') audioContext.close();
            clearInterval(recordInterval);
            
            // Process based on target
            await processAudioTranscription(file, target);
        };

        mediaRecorder.start(1000);
        startTime = Date.now();
        // Stop by itself at 14 minutes so the upload stays under the size limit.
        clearTimeout(recordLimitTimer);
        recordLimitTimer = setTimeout(() => {
            if (mediaRecorder && mediaRecorder.state === 'recording') {
                showToast('Recording stopped at 14 minutes. Record again to add more.', 'info');
                stopActiveRecordingUI();
                mediaRecorder.stop();
            }
        }, 14 * 60 * 1000);
        recordInterval = setInterval(updateInlineTimer, 1000);
    } catch (err) {
        console.error(err);
        stopActiveRecordingUI();
        showToast(window.isSecureContext === false
            ? 'Microphone needs a secure (https) connection.'
            : 'Microphone access denied. Allow microphone access and try again.', 'error');
    }
}

let recordLimitTimer;

// Puts the mic buttons back to their idle look (after a stop, a time limit or a denied microphone).
function stopActiveRecordingUI() {
    const inlineBtn = document.getElementById('inline-record-btn');
    if (inlineBtn && currentAudioTarget === 'notes') {
        inlineBtn.querySelector('span').textContent = '🎤';
        const status = document.getElementById('pt-record-status');
        if (status) status.style.display = 'none';
        const parent = document.querySelector('.pt-notes-container');
        if (parent) parent.classList.remove('recording-active');
    }
    const chatBtn = document.getElementById('chat-mic-btn');
    if (chatBtn && currentAudioTarget === 'chat') {
        chatBtn.classList.remove('recording');
        chatBtn.querySelector('span').textContent = '🎤';
        const status = document.getElementById('chat-record-status');
        if (status) status.style.display = 'none';
    }
    const workBtn = document.getElementById('workspace-mic-btn');
    if (workBtn && currentAudioTarget === 'workspace') {
        workBtn.classList.remove('active');
        workBtn.querySelector('.mic-icon').textContent = '🎤';
        const status = document.getElementById('workspace-mic-status');
        if (status) status.textContent = '';
    }
}

async function processAudioTranscription(file, target) {
    // Voice notes belong to the patient and session picked on Assess. (Reading a removed field,
    // tpv-patient-id, crashed here with "Cannot read properties of null" after every recording.)
    const val = id => document.getElementById(id)?.value || '';
    const patientId = target === 'notes'
        ? (val('assessment-patient-id') || val('tp-patient-id'))
        : (val('tpv-patient-id') || val('tp-patient-id') || val('assessment-patient-id'));
    const sessionStr = target === 'notes'
        ? (val('assessment-session-select') || val('tp-session-select'))
        : (val('tp-session-select') || val('assessment-session-select'));
    const sessionNumber = parseInt(sessionStr) || 1;

    if (!patientId) {
        showToast('Patient context lost. Select a patient again.', 'error');
        return;
    }

    showToast('Transcribing audio...', 'info');
    const statusEl = target === 'notes' ? document.getElementById('pt-audio-status') : null;
    if (statusEl) {
        statusEl.style.display = 'flex';
        statusEl.style.background = '#ebf8ff';
        statusEl.innerHTML = '<span class="loading-spinner" style="display:inline-block; animation: spin 1s linear infinite;">⏳</span> Transcribing recording...';
    }
    
    try {
        const snapshot = getAudioSnapshot(file.name, null, 'Voice Command Processing...');
        const result = await API.uploadAudio(file, patientId, sessionNumber, snapshot);
        
        const transcript = result.transcript;

        if (target === 'chat') {
            const input = document.getElementById('tpv-chat-input');
            input.value = transcript;
            sendClinicalChat(); // Auto-send after voice
        } else if (target === 'workspace') {
            const contentArea = document.getElementById('tpv-content');
            // Insert at end or cursor
            const p = document.createElement('p');
            p.innerHTML = `<em>(Dictated: ${new Date().toLocaleTimeString()})</em><br>${transcript}`;
            contentArea.appendChild(p);
            showToast('Voice note added to protocol.', 'success');
        } else {
            // Default to PT panel notes
            const notesEl = document.getElementById('pt-notes');
            notesEl.value = (notesEl.value + "\n\n" + (result.notes_text || transcript)).trim();
            notesEl.scrollTop = notesEl.scrollHeight;
            if (statusEl) {
                statusEl.style.background = '#f0fff4';
                statusEl.innerHTML = '<span>✅</span> Recording transcribed. Review the notes, then save.';
            }
            showToast('Clinical notes ready ✨', 'success');
        }
    } catch (err) {
        showToast('Transcription failed: ' + err.message, 'error');
        if (statusEl) {
            statusEl.style.background = '#fff5f5';
            statusEl.innerHTML = '<span>❌</span> ' + (err.message || 'Transcription failed');
        }
    }
}

/**
 * CHATBOT VOICE HANDLER
 */
function toggleChatMic() {
    const btn = document.getElementById('chat-mic-btn');
    const status = document.getElementById('chat-record-status');
    
    if (mediaRecorder && mediaRecorder.state === 'recording' && currentAudioTarget === 'chat') {
        mediaRecorder.stop();
        btn.classList.remove('recording');
        status.style.display = 'none';
        btn.querySelector('span').textContent = '🎤';
    } else {
        startTranscribableRecording('chat');
        btn.classList.add('recording');
        status.style.display = 'flex';
        btn.querySelector('span').textContent = '⏹️';
    }
}

/**
 * WORKSPACE VOICE HANDLER
 */
function toggleWorkspaceMic() {
    const btn = document.getElementById('workspace-mic-btn');
    const status = document.getElementById('workspace-mic-status');
    
    if (mediaRecorder && mediaRecorder.state === 'recording' && currentAudioTarget === 'workspace') {
        mediaRecorder.stop();
        btn.classList.remove('active');
        status.textContent = '';
        btn.querySelector('.mic-icon').textContent = '🎤';
    } else {
        startTranscribableRecording('workspace');
        btn.classList.add('active');
        btn.querySelector('.mic-icon').textContent = '⏹️';
    }
}

function setupWaveformVisualizer(stream) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioContext.createAnalyser();
    const source = audioContext.createMediaStreamSource(stream);
    source.connect(analyser);

    analyser.fftSize = 256;
    const bufferLength = analyser.frequencyBinCount;
    dataArray = new Uint8Array(bufferLength);

    const canvas = document.getElementById('waveform-canvas');
    if (!canvas) return;
    const canvasCtx = canvas.getContext('2d');

    function draw() {
        animationId = requestAnimationFrame(draw);
        analyser.getByteFrequencyData(dataArray);

        canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
        
        const barWidth = (canvas.width / bufferLength) * 2;
        let barHeight;
        let x = 0;

        for (let i = 0; i < bufferLength; i++) {
            barHeight = (dataArray[i] / 255) * canvas.height;
            
            canvasCtx.fillStyle = '#e53e3e';
            const y = canvas.height - barHeight;
            canvasCtx.fillRect(x, y, barWidth, barHeight);

            x += barWidth + 1;
        }
    }

    draw();
}

async function handlePTAudioUpload(input, isAppend = false) {
    const file = input.files[0];
    const patientId = document.getElementById('assessment-patient-id').value;
    const sessionNumber = parseInt(document.getElementById('assessment-session-select')?.value || 1);
    
    if (!patientId) {
        showToast('Please select a patient first!', 'error');
        return;
    }
    if (!file) return;

    const statusEl = document.getElementById('pt-audio-status');
    const notesEl = document.getElementById('pt-notes');
    const suggestEl = document.getElementById('pt-ai-suggestions');

    if (statusEl) {
        statusEl.style.display = 'flex';
        statusEl.style.background = '#ebf8ff';
        statusEl.innerHTML = '<span class="loading-spinner" style="display:inline-block; animation: spin 1s linear infinite;">⏳</span> Processing...';
    }
    
    // Only show "Processing" text if not appending (to avoid flickering text)
    if (!isAppend) {
        notesEl.value = 'Processing audio... Please wait.';
    }

    try {
        const snapshot = getAudioSnapshot(file.name, null, 'Pending Processing...');
        const result = await API.uploadAudio(file, patientId, sessionNumber, snapshot);
        
        if (statusEl) {
            statusEl.style.background = '#f0fff4';
            statusEl.innerHTML = '<span>✅</span> Analysis Complete';
        }
        
        const transcript = result.notes_text || result.transcript;
        const summary = result.summary;

        // APPEND LOGIC
        if (isAppend) {
            const currentText = notesEl.value.trim();
            if (currentText) {
                notesEl.value = currentText + "\n\n" + transcript;
            } else {
                notesEl.value = transcript;
            }
        } else {
            notesEl.value = transcript;
        }
        
        // Scroll to bottom after appending
        notesEl.scrollTop = notesEl.scrollHeight;
        
        // Update AI Suggestions ONLY if element exists (user requested removal)
        const checkSuggestEl = document.getElementById('pt-ai-suggestions');
        if (checkSuggestEl && summary) {
            const bulletPoints = summary.split('\n').filter(p => p.trim() && p.includes('-'));
            if (bulletPoints.length > 0) {
                checkSuggestEl.innerHTML = bulletPoints.map(p => `
                    <div class="suggestion-card" style="background: white; border:1px solid #eef2f7; border-radius:10px; padding:12px; display:flex; align-items:start; gap:10px;">
                        <div style="background:#fff5f5; color:#e53e3e; padding:8px; border-radius:8px; font-size:14px;">🚩</div>
                        <div style="font-size:11px; color:#4a5568; line-height:1.5;">${p.replace('-', '').trim()}</div>
                    </div>
                `).join('');
            }
        }
        showToast('Clinical analysis complete! ✨');
    } catch (err) {
        showToast('Audio processing failed: ' + (err.message || err), 'error');
        if (statusEl) {
            statusEl.style.background = '#fff5f5';
            statusEl.style.borderColor = '#feb2b2';
            statusEl.style.color = '#c53030';
            statusEl.innerHTML = '<span>❌</span> <span id="pt-audio-name">' + (err.message || 'Error') + '</span>';
        }
        if (!isAppend) notesEl.value = '';
    }
}

async function uploadAudioTranscript() {
    // Deprecated in favor of saveAudioAssessment for richer data handling
    return saveAudioAssessment();
}

/**
 * EXCLUSIVITY MODE LOGIC (Restructured for Explicit Toggle)
 */

let currentAssessmentMode = null; // null, 'scan' (form filled by js/assessment-scan.js), 'manual', or 'audio'

function selectAssessmentMode(mode) {
    const manualBtn = document.getElementById('mode-btn-manual');
    const audioBtn = document.getElementById('mode-btn-audio');
    const dotManual = document.getElementById('dot-manual');
    const dotAudio = document.getElementById('dot-audio');
    
    // Reset buttons
    manualBtn.classList.remove('active');
    audioBtn.classList.remove('active');
    dotManual.classList.remove('green');
    dotAudio.classList.remove('green');
    document.getElementById('mode-btn-scan').classList.toggle('active', mode === 'scan');

    // Set Active
    if (mode === 'manual') {
        manualBtn.classList.add('active');
        dotManual.classList.add('green');
    } else if (mode === 'audio') {
        audioBtn.classList.add('active');
        dotAudio.classList.add('green');
    }

    currentAssessmentMode = mode;
    applyAssessmentModeUI();
}

function applyAssessmentModeUI() {
    console.log("EXEC MASTER: Applying Assessment Mode UI", {mode: currentAssessmentMode});
    
    const masterArea = document.getElementById('as-main-content-area');
    const leftCol = document.getElementById('as-manual-col-left');
    const rightCol = document.getElementById('as-manual-col-right');

    if (!masterArea || !leftCol || !rightCol) return;

    // Reset all states
    masterArea.classList.remove('is-locked');
    leftCol.classList.remove('path-locked');
    rightCol.classList.remove('path-locked');

    if (!currentAssessmentMode) {
        // GLOBAL LOCK (Initial Stage 1 Complete)
        masterArea.classList.add('is-locked');
    } else if (currentAssessmentMode === 'manual' || currentAssessmentMode === 'scan') {
        // MANUAL MODE: Path Isolation
        const ptPanel = document.getElementById('pt-panel');
        if (ptPanel && ptPanel.classList.contains('open')) closePTPanel();
    } else if (currentAssessmentMode === 'audio') {
        // AUDIO MODE: Path Isolation
        leftCol.classList.add('path-locked');
        rightCol.classList.add('path-locked');
        
        openPTPanel();
    }
}

function initAssessmentUI() {
    const assessmentSection = document.getElementById('assessment');
    if (!assessmentSection) return;

    // Click interceptor to guide patient selection
    assessmentSection.onclick = (e) => {
        const patientId = document.getElementById('assessment-patient-id').value;
        const searchInput = document.getElementById('assessment-patient-search');
        
        // If clicking inside the form area but no patient picked
        if (!patientId && (e.target.closest('.assessment-container') || e.target.closest('#as-step-2-container'))) {
            showToast("⚠️ Standard protocol: Please select a patient first!", "warning");
            searchInput.classList.add('pulse-search');
            searchInput.focus();
            setTimeout(() => searchInput.classList.remove('pulse-search'), 3000);
        }
    };
    
    // Coming back to Assess with a patient still selected: keep their session and the
    // "Fill the form / Voice notes" choice ready instead of locking the page until they reselect.
    const step2 = document.getElementById('as-step-2-container');
    if (document.getElementById('assessment-patient-id').value) {
        step2.style.display = 'block';
        // Manual form stays open as it was; voice notes wait for a tap rather than popping up by themselves.
        if (currentAssessmentMode === 'audio') selectAssessmentMode(null); else applyAssessmentModeUI();
    } else {
        step2.style.display = 'none';
    }
}

function resetAssessmentMode() {
    confirmAndResetAssessment();
}

function confirmAndResetAssessment() {
    if (!confirm("This will clear all current assessment data for this patient. Proceed?")) return;
    clearAssessmentForm();
    
    showToast('Assessment data cleared.', 'info');
}

async function saveAudioAssessment(status = 'completed') {
    const patientId = document.getElementById('assessment-patient-id').value;
    const sessionNumber = parseInt(document.getElementById('assessment-session-select').value || 1);
    const transcript = document.getElementById('pt-notes').value.trim();

    if (!patientId) {
        showToast('Please select a patient first!', 'error');
        return;
    }
    
    if (transcript.includes('Processing audio...')) {
        showToast('Please wait for the recording to finish processing.', 'warning');
        return;
    }
    if (!transcript && status !== 'draft') {
        showToast('Record or type the notes first, or save as draft to finish later.', 'warning');
        return;
    }

    try {
        // Create clinical snapshot FROM the transcript/AI notes
        const snapshot = getAudioSnapshot('Consultation Update', null, transcript);
        // Saves the notes as this session's assessment (transcript field), keeping anything already filled in.
        await API.saveAudioTranscript(patientId, transcript, snapshot, sessionNumber, status);

        showToast(status === 'draft'
            ? `Draft saved for session ${sessionNumber}. Finish it any time from Assessment or the patient's profile.`
            : 'Audio assessment saved successfully! ✅', 'success');
        closePTPanel();
        await loadAssessmentForSession();
    } catch (err) {
        showToast('Failed to save audio assessment: ' + err.message, 'error');
        console.error(err);
    }
}

/* =========================================
   ASSESSMENT SUITE LOGIC
   ========================================= */

function toggleAsOther(wrapperId, isShown) {
    const el = document.getElementById(wrapperId);
    if (el) el.style.display = isShown ? 'block' : 'none';
}

function addAsROMRow() {
    const tbody = document.getElementById('as-rom-tbody');
    const tr = document.createElement('tr');
    tr.className = 'rom-custom-row';
    tr.innerHTML = `
        <td style="padding: 10px;">
            <input type="text" class="rom-joint-name" placeholder="Body part..." style="width: 100%; padding: 4px; border: 1px solid #eee; border-radius:4px; font-weight:600;">
        </td>
        <td style="padding: 10px; text-align:center;"><input type="text" class="rom-active" placeholder="°" style="width: 50px; text-align:center; padding: 4px; border: 1px solid #eee; border-radius:4px;"></td>
        <td style="padding: 10px; text-align:center;"><input type="text" class="rom-passive" placeholder="°" style="width: 50px; text-align:center; padding: 4px; border: 1px solid #eee; border-radius:4px;"></td>
        <td style="padding: 10px; text-align:center;">
            <select class="rom-pain" style="font-size: 11px; padding: 4px; border: 1px solid #eee; border-radius:4px;">
                <option>No</option><option>Mild</option><option>Mod</option><option>Severe</option>
            </select>
        </td>
        <td style="padding: 10px; text-align:center;">
            <button type="button" class="rom-delete-btn" onclick="this.closest('tr').remove()">×</button>
        </td>
    `;
    tbody.appendChild(tr);
}

function addAsFunctionalRow() {
    const container = document.getElementById('as-custom-functional-container');
    const div = document.createElement('div');
    div.className = 'custom-functional-item';
    div.style.display = 'flex';
    div.style.gap = '8px';
    div.innerHTML = `
        <input type="text" class="as-custom-functional-val reg-input" placeholder="Custom limitation..." style="font-size:12px; padding:8px; flex:1;">
        <button type="button" class="rom-delete-btn" onclick="this.closest('div').remove()">×</button>
    `;
    container.appendChild(div);
}

/**
 * CLEANUP HELPER: Strips internal "Other: " prefix and handles category logic
 */
function sanitizeClinicalText(text, fallbackElId = null) {
    if (!text) return 'N/A';
    if (Array.isArray(text)) {
        return text.map(v => sanitizeClinicalText(v)).join(', ');
    }
    
    // If the value is literally "Other", try to pull from the descriptive input
    if (text === 'Other' && fallbackElId) {
        const otherVal = document.getElementById(fallbackElId)?.value.trim();
        return otherVal || 'Other (unspecified)';
    }

    // Strip internal prefix
    return text.toString().replace(/^Other:\s*/i, '');
}

/**
 * UNIT HELPER: Prevents duplicate symbols like 70°°
 */
function formatClinicalMeasure(val, unit = '°') {
    if (!val) return '--';
    const sVal = val.toString().trim();
    if (sVal === '' || sVal === '--') return '--';
    
    // Check if unit is already present (e.g., user typed "70°" or "10 flexion")
    if (sVal.toLowerCase().includes(unit.toLowerCase()) || sVal.includes('°')) {
        return sVal;
    }
    return `${sVal}${unit}`;
}

// What the form shows right now, in the shape it is saved in.
function collectAssessmentForm() {
    // Helper to get checked values + "Other" text
    const getValues = (name, otherCheckId, otherValId) => {
        let vals = Array.from(document.querySelectorAll(`input[name="${name}"]:checked`))
                        .map(cb => cb.value)
                        .filter(v => v !== 'Other');
        const otherCheck = document.getElementById(otherCheckId);
        if (otherCheck && otherCheck.checked) {
            const otherText = document.getElementById(otherValId).value.trim();
            if (otherText) vals.push(`Other: ${otherText}`);
        }
        return vals;
    };

    // Onset is Radio
    let onset = document.querySelector('input[name="as-onset"]:checked')?.value || '';
    if (onset === 'Other') {
        const otherText = document.getElementById('as-onset-other-val').value.trim();
        if (otherText) onset = `Other: ${otherText}`;
    }

    // Collect ROM
    const romData = [];
    document.querySelectorAll('#as-rom-tbody tr').forEach(tr => {
        let name = '';
        if (tr.classList.contains('rom-fixed-row')) {
            name = tr.getAttribute('data-joint');
        } else {
            name = tr.querySelector('.rom-joint-name').value.trim() || 'Custom';
        }

        romData.push({
            joint: name,
            active: tr.querySelector('.rom-active').value,
            passive: tr.querySelector('.rom-passive').value,
            pain: tr.querySelector('.rom-pain').value
        });
    });

    // Custom Functional
    const customFunctional = Array.from(document.querySelectorAll('.as-custom-functional-val'))
                                  .map(input => input.value.trim())
                                  .filter(v => v);

    return {
        chief_complaint: document.getElementById('as-complaint').value,
        onset: onset,
        pain_intensity: document.getElementById('as-pain-slider').value,
        pain_types: getValues('as-pain-type', 'as-pain-other-check', 'as-pain-other-val'),
        associated_symptoms: getValues('as-symptoms', 'as-symptoms-other-check', 'as-symptoms-other-val'),
        posture_observation: getValues('as-posture', 'as-posture-other-check', 'as-posture-other-val'),
        rom: romData,
        special_tests: document.getElementById('as-special-tests').value,
        functional_limitations: [...getValues('as-functional', 'as-func-other-check', 'as-func-other-val'), ...customFunctional]
    };
}

async function saveAssessment(status = 'completed') {
    const patientId = document.getElementById('assessment-patient-id').value;
    const sessionNumber = parseInt(document.getElementById('assessment-session-select').value || 1);
    if (!patientId) {
        showToast('Please select a patient first', 'error');
        return;
    }
    if (status !== 'draft' && !document.getElementById('as-complaint').value.trim()) {
        showToast('Add the chief complaint, or save as draft to finish later.', 'warning');
        document.getElementById('as-complaint').focus();
        return;
    }
    if (window.AssessmentScan && !AssessmentScan.readyToSave(status)) return;

    try {
        // 1. Fetch Fresh Patient Profile for the Unified Snapshot
        const profile = await API.getPatientProfile(patientId);
        const registrationData = profile.patient;

        const evaluationData = collectAssessmentForm();

        // Keep voice notes already saved for this session
        const existing = await API.getAssessment(patientId, sessionNumber).catch(() => null);
        const data = {
            patient_id: patientId,
            session_number: sessionNumber,
            ...evaluationData,
            transcript: (existing && existing.transcript) || '',
            status,
            entry_mode: 'manual',
            date: new Date().toISOString()
        };
        // Filled from a scanned sheet: adds its other notes and what the doctor still has to check
        if (window.AssessmentScan) AssessmentScan.beforeSave(data);

        await API.createAssessment(data);
        showToast(status === 'draft'
            ? `Draft saved for session ${sessionNumber}. Finish it any time from Assessment or the patient's profile.`
            : 'Unified assessment saved successfully! ✨');
        await loadAssessmentForSession();
    } catch (err) {
        showToast('Failed to save unified assessment: ' + (err.message || err), 'error');
        console.error(err);
    }
}

async function generateProfessionalPDF() {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const patientId = document.getElementById('assessment-patient-id').value;
    if (!patientId) {
        showToast('Select a patient to generate report', 'error');
        return;
    }

    showToast('Generating clinical report...', 'success');

    try {
        const profile = await API.getPatientProfile(patientId);
        const p = profile.patient;
        const appts = profile.appointments || [];

        // HELPER: Professional Page Footer
        const addFooter = (pageNum, total) => {
            doc.setFontSize(8);
            doc.setTextColor(150);
            doc.text('CONFIDENTIAL MEDICAL RECORD - Dr. Sakhi', 105, 285, { align: 'center' });
            doc.text(`Page ${pageNum} of ${total}`, 195, 285, { align: 'right' });
        };

        // HELPER: Section Header
        const sectionHeader = (title, y) => {
            doc.setFillColor(44, 62, 80);
            doc.rect(15, y, 180, 8, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(10);
            doc.setFont(undefined, 'bold');
            doc.text(title.toUpperCase(), 20, y + 5.5);
            return y + 15;
        };

        /* =========================================
           PAGE 1: DEMOGRAPHICS & APPOINTMENTS
           ========================================= */
        // Branded Header
        doc.setFillColor(44, 62, 80);
        doc.rect(0, 0, 210, 42, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(24);
        doc.setFont(undefined, 'bold');
        doc.text('DR. SAKHI', 15, 25);
        doc.setFontSize(10);
        doc.setFont(undefined, 'normal');
        doc.text('CLINICAL EVALUATION & PROGRESSION REPORT', 15, 34);

        let y = 55;
        y = sectionHeader('Patient Registration Profile', y);
        
        const demoData = [
            ['Full Name:', p.full_name, 'Gender:', p.gender || 'N/A'],
            ['Date of Birth:', p.dob || 'N/A', 'Contact:', p.phone || 'N/A'],
            ['Occupation:', p.occupation || 'N/A', 'ID Number:', p.id_number || 'N/A'],
            ['Address:', p.address || 'N/A', '', '']
        ];

        doc.autoTable({
            startY: y,
            body: demoData,
            theme: 'plain',
            styles: { fontSize: 9, cellPadding: 2, textColor: [44, 62, 80] },
            columnStyles: { 0: { fontStyle: 'bold', width: 30 }, 2: { fontStyle: 'bold', width: 30 } }
        });

        y = doc.lastAutoTable.finalY + 12;
        y = sectionHeader('Recent Appointment History', y);

        const apptRows = appts.slice(0, 5).map(a => [
            new Date(a.date).toLocaleDateString(),
            a.time_slot,
            a.status,
            a.appointment_type || 'Follow-up'
        ]);

        doc.autoTable({
            startY: y,
            head: [['Date', 'Time Slot', 'Status', 'Session Type']],
            body: apptRows.length > 0 ? apptRows : [['No prior appointments recorded', '--', '--', '--']],
            theme: 'striped',
            styles: { fontSize: 8 },
            headStyles: { fillColor: [100, 100, 100] }
        });

        y = doc.lastAutoTable.finalY + 12;
        y = sectionHeader('Clinical History & Context', y);

        const medical = p.medical_history || {};
        const medicalRows = [
            ['Known Conditions:', medical["Known conditions (check all that apply)"]?.join(', ') || 'None reported'],
            ['Medications:', medical["Current medications"] || 'None reported'],
            ['Allergies:', medical["Allergies"] || 'Denies'],
            ['Surgical History:', medical["Previous injuries or surgeries"] || 'None reported']
        ];

        doc.autoTable({
            startY: y,
            body: medicalRows,
            theme: 'grid',
            styles: { fontSize: 9, cellPadding: 4 },
            columnStyles: { 0: { fontStyle: 'bold', width: 40, fillColor: [245, 245, 245] } }
        });

        addFooter(1, 4);

        /* =========================================
           PAGE 2: PHYSICAL EVALUATION
           ========================================= */
        doc.addPage();
        y = 30;
        y = sectionHeader('Primary Evaluation Findings', y);

        doc.setTextColor(44, 62, 80);
        doc.setFontSize(11);
        doc.setFont(undefined, 'bold');
        doc.text('Chief Complaint:', 15, y);
        doc.setFont(undefined, 'normal');
        doc.setFontSize(10);
        const complaint = document.getElementById('as-complaint').value || 'N/A';
        const splitComplaint = doc.splitTextToSize(complaint, 175);
        doc.text(splitComplaint, 20, y + 7);
        
        y += 15 + (splitComplaint.length * 5);
        
        doc.setFont(undefined, 'bold');
        doc.text('Onset of Symptoms:', 15, y);
        doc.setFont(undefined, 'normal');
        const onsetVal = document.querySelector('input[name="as-onset"]:checked')?.value;
        doc.text(sanitizeClinicalText(onsetVal, 'as-onset-other-val'), 60, y);

        y += 12;
        y = sectionHeader('Pain Profile & Secondary Symptoms', y);
        
        doc.setFont(undefined, 'bold');
        doc.text(`Current Pain Intensity: ${document.getElementById('as-pain-slider').value}/10`, 15, y);
        
        y += 10;
        const painTypes = Array.from(document.querySelectorAll('input[name="as-pain-type"]:checked')).map(cb => cb.value);
        doc.text('Quality of Pain:', 15, y);
        doc.setFont(undefined, 'normal');
        doc.text(sanitizeClinicalText(painTypes, 'as-pain-other-val'), 60, y);

        y += 10;
        const symptoms = Array.from(document.querySelectorAll('input[name="as-symptoms"]:checked')).map(cb => cb.value);
        doc.setFont(undefined, 'bold');
        doc.text('Assoc. Symptoms:', 15, y);
        doc.setFont(undefined, 'normal');
        doc.text(sanitizeClinicalText(symptoms, 'as-symptoms-other-val'), 60, y);

        y += 10;
        const posture = Array.from(document.querySelectorAll('input[name="as-posture"]:checked')).map(cb => cb.value);
        doc.setFont(undefined, 'bold');
        doc.text('Posture Findings:', 15, y);
        doc.setFont(undefined, 'normal');
        doc.text(sanitizeClinicalText(posture, 'as-posture-other-val'), 60, y);

        addFooter(2, 4);

        /* =========================================
           PAGE 3: ROM ASSESSMENT
           ========================================= */
        doc.addPage();
        y = 30;
        y = sectionHeader('Range of Motion (ROM) Clinical Data', y);

        const romRows = [];
        document.querySelectorAll('#as-rom-tbody tr').forEach(tr => {
            let name = tr.classList.contains('rom-fixed-row') ? tr.getAttribute('data-joint') : tr.querySelector('.rom-joint-name').value;
            const active = tr.querySelector('.rom-active').value;
            const passive = tr.querySelector('.rom-passive').value;
            const pain = tr.querySelector('.rom-pain').value;
            if (active || passive || (pain && pain !== 'No')) {
                romRows.push([
                    name, 
                    formatClinicalMeasure(active), 
                    formatClinicalMeasure(passive), 
                    pain
                ]);
            }
        });

        doc.autoTable({
            startY: y,
            head: [['Joint / Segment', 'Active ROM', 'Passive ROM', 'Pain Level']],
            body: romRows.length > 0 ? romRows : [['No significant restrictions recorded', '--', '--', '--']],
            theme: 'striped',
            headStyles: { fillColor: [44, 62, 80], halign: 'center' },
            columnStyles: { 0: { fontStyle: 'bold' }, 1: { halign: 'center' }, 2: { halign: 'center' }, 3: { halign: 'center' } }
        });

        addFooter(3, 4);

        /* =========================================
           PAGE 4: FUNCTIONAL STATUS & SPECIAL TESTS
           ========================================= */
        doc.addPage();
        y = 30;
        y = sectionHeader('Functional Status & Special Tests', y);

        doc.setFont(undefined, 'bold');
        doc.text('Advanced Assessment Performance:', 15, y);
        doc.setFont(undefined, 'normal');
        const tests = document.getElementById('as-special-tests').value || 'None documented';
        const splitTests = doc.splitTextToSize(tests, 140);
        doc.text(splitTests, 60, y);

        y += 12 + (splitTests.length * 4);
        const functional = Array.from(document.querySelectorAll('input[name="as-functional"]:checked')).map(cb => cb.value);
        const custom = Array.from(document.querySelectorAll('.as-custom-functional-val')).map(i => i.value).filter(v => v);
        const limitations = [...functional, ...custom];
        
        doc.setFont(undefined, 'bold');
        doc.text('Activity Limitations:', 15, y);
        doc.setFont(undefined, 'normal');
        const splitLimits = doc.splitTextToSize(sanitizeClinicalText(limitations, 'as-func-other-val'), 130);
        doc.text(splitLimits, 60, y);

        y += 20 + (splitLimits.length * 4);
        doc.setFontSize(11);
        doc.setFont(undefined, 'bold');
        doc.text('Signature / Therapist Approval:', 15, y);
        doc.line(15, y + 10, 80, y + 10);
        doc.setFontSize(9);
        doc.setFont(undefined, 'normal');
        doc.text('Authorized Clinical Signature', 15, y + 15);
        doc.text(`Date of Approval: ${new Date().toLocaleDateString()}`, 130, y + 15);

        addFooter(4, 4);

        doc.save(`ClinicalReport_${p.full_name.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`);
        showToast('Hospital report generated successfully! 📑');
    } catch (err) {
        showToast('Error generating hospital report', 'error');
        console.error(err);
    }
}

// INITIALIZE SESSION
checkSession();

/* =========================================
   SCHEDULER MODAL & TOAST LOGIC
   ========================================= */

let pendingBookingPatientId = null;
let pendingBookingPatientName = null;
let pendingBookingApptId = null;  // existing appointment ID for pending patients
let reschedulingApptId = null;
let reschedulingPatientName = null;
let schedCurrentDate = new Date(); 
let schedSelectedDate = null; 
let schedSelectedTime = null; 
let schedSelectedStatus = 'Confirmed';
let schedAllAppointments = [];
const ALL_TIME_SLOTS = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30"];

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `mb-toast ${type}`;
    
    let icon = type === 'success' ? '✅' : '⚠️';
    
    toast.innerHTML = `
        <div class="mb-toast-icon">${icon}</div>
        <div class="mb-toast-text">${message}</div>
    `;
    
    container.appendChild(toast);
    
    requestAnimationFrame(() => toast.classList.add('show'));
    
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 400);
    }, 4000);
}

async function openSchedulerModal() {
    window.scrollTo(0, 0);

    const overlay = document.getElementById('sched-overlay');
    if (!overlay) {
        console.error('sched-overlay not found');
        return;
    }
    if (overlay.parentElement !== document.body) {
        document.body.appendChild(overlay);
    }
    overlay.removeAttribute('style');      // purana inline styles saaf
    overlay.classList.add('open');

    const sName = document.getElementById('s-name');
    const hTitle = document.getElementById('sched-header-title');
    const hSub = document.getElementById('sched-header-sub');

    if (reschedulingApptId) {
        if (sName) sName.textContent = reschedulingPatientName;
        if (hTitle) hTitle.textContent = 'Reschedule Session';
        if (hSub) hSub.textContent = 'Modify time slot for this session.';
        schedSelectedStatus = 'Confirmed';
    } else if (pendingBookingPatientId) {
        if (sName) sName.textContent = pendingBookingPatientName;
        if (hTitle) hTitle.textContent = 'Schedule Pending Appointment';
        if (hSub) hSub.textContent = 'Choose date and time for this patient.';
        schedSelectedStatus = 'Pending';
    } else {
        if (sName) sName.textContent = '--';
        if (hTitle) hTitle.textContent = 'Schedule Patient Appointment';
        if (hSub) hSub.textContent = 'Choose date and available session time.';
        schedSelectedStatus = 'Confirmed';
    }

    try { renderStatusPills(); } catch (e) { console.error(e); }

    const summaryEl = document.getElementById('sched-summary');
    if (summaryEl) summaryEl.style.display = 'block';

    if (!schedSelectedDate) {
        schedSelectedTime = null;
        schedCurrentDate = new Date();
    } else {
        schedCurrentDate = new Date(schedSelectedDate);
    }

    // Pehla calendar dekhaado, pachhi live data load karo
    try { renderCalendar(); } catch (e) { console.error(e); }
    try { renderTimeSlots(); } catch (e) { console.error(e); }
    try { updateSummary(); } catch (e) { console.error(e); }
    try { checkDoneBtn(); } catch (e) { console.error(e); }

    try {
        schedAllAppointments = await API.getAppointments();
    } catch (err) {
        console.error('Failed to fetch live schedule', err);
        schedAllAppointments = [];
    }
    try { renderCalendar(); } catch (e) { console.error(e); }
    try { renderTimeSlots(); } catch (e) { console.error(e); }
}

function closeSchedulerModal() {
    const overlay = document.getElementById('sched-overlay');
    if (overlay) {
        overlay.classList.remove('open');
        overlay.removeAttribute('style');
    }

    pendingBookingPatientId = null;
    pendingBookingPatientName = null;
    pendingBookingApptId = null;
    reschedulingApptId = null;
    reschedulingPatientName = null;
    restoringAppt = null;
    schedSelectedDate = null;
    schedSelectedTime = null;
    schedSelectedStatus = 'Confirmed';
    
    const btn = document.getElementById('sched-done-btn');
    if (btn) {
        btn.disabled = false;
        btn.innerText = "Done";
    }
    
    // Reset session number
    const sessEl = document.getElementById('sched-session-number');
    if (sessEl) sessEl.value = '1';
}

function updateSummary() {
    let dtStr = "--";
    if (schedSelectedDate && schedSelectedTime) {
        let [h, m] = schedSelectedTime.split(':');
        h = parseInt(h);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const h12 = h % 12 || 12;
        dtStr = `${schedSelectedDate} at ${String(h12).padStart(2,'0')}:${m} ${ampm}`;
    } else if (schedSelectedDate) {
        dtStr = schedSelectedDate;
    }
    const dt = document.getElementById('s-datetime');
    const st = document.getElementById('s-status');
    const ss = document.getElementById('s-session');
    if (dt) dt.textContent = dtStr;
    if (st) st.textContent = schedSelectedStatus;

    const sessEl = document.getElementById('sched-session-number');
    const sessVal = sessEl ? sessEl.value : '1';
    if (ss) ss.textContent = sessVal === '1' ? 'Session 1 — Initial Assessment' : `Session ${sessVal}`;
}

function checkDoneBtn() {
    if (schedSelectedStatus === 'Pending' || schedSelectedStatus === 'Cancelled') {
        // For Pending/Cancelled, no date/time needed
        document.getElementById('sched-done-btn').disabled = false;
    } else {
        // For Confirmed, require date + time
        document.getElementById('sched-done-btn').disabled = !(schedSelectedDate && schedSelectedTime);
    }
}

// Status Selection
function selectStatus(status) {
    schedSelectedStatus = status;
    renderStatusPills();
    updateSummary();
    checkDoneBtn();
}

function renderStatusPills() {
    const pills = document.querySelectorAll('#status-pill-row .status-pill');
    pills.forEach(p => p.classList.remove('active'));
    
    pills.forEach(p => {
        if (p.textContent.includes(schedSelectedStatus)) {
            p.classList.add('active');
        }
    });
    
    const hint = document.getElementById('status-hint');
    if (schedSelectedStatus === 'Confirmed') {
        hint.textContent = 'Patient will be allocated the selected time slot.';
    } else if (schedSelectedStatus === 'Pending') {
        hint.textContent = 'Patient will be moved to the pending appointments list.';
    } else if (schedSelectedStatus === 'Cancelled') {
        hint.textContent = 'This appointment will be permanently removed.';
    }
}

// Calendar Logic
function changeMonth(dir) {
    schedCurrentDate.setMonth(schedCurrentDate.getMonth() + dir);
    renderCalendar();
}

function renderCalendar() {
    const monthYr = document.getElementById('cal-month-yr');
    const grid = document.getElementById('cal-grid');
    
    const year = schedCurrentDate.getFullYear();
    const month = schedCurrentDate.getMonth();
    
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    monthYr.textContent = `${monthNames[month]} ${year}`;
    
    const daysName = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    let html = '';
    daysName.forEach(d => html += `<div class="cal-day-name">${d}</div>`);
    
    const firstDayIndex = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    
    const today = new Date();
    today.setHours(0,0,0,0);
    
    for (let i = 0; i < firstDayIndex; i++) {
        html += `<div class="cal-date empty"></div>`;
    }
    
    for (let i = 1; i <= daysInMonth; i++) {
        const d = new Date(year, month, i);
        d.setHours(0,0,0,0);
        
        let classes = 'cal-date';
        let onClick = `onclick="selectDate('${year}', '${month+1}', '${i}')"`;
        
        if (d < today) {
            classes += ' disabled';
            onClick = '';
        } else {
            // Check if date is fully booked
            const mStr = String(month+1).padStart(2,'0');
            const dStr = String(i).padStart(2,'0');
            const isoDate = `${year}-${mStr}-${dStr}`;
            
            const bookedForDay = schedAllAppointments.filter(
                a => String(a.date).substring(0,10) === isoDate && a.status !== 'Cancelled'
            );
            const bookedTimes = bookedForDay.map(a => a.time ? a.time.substring(0,5) : '');
            const availableSlots = ALL_TIME_SLOTS.filter(t => !bookedTimes.includes(t));
            
            if (availableSlots.length === 0 && ALL_TIME_SLOTS.length > 0) {
                classes += ' fully-booked';
            } else if (bookedForDay.length > 0) {
                classes += ' partially-booked';
            } else {
                classes += ' available';
            }
        }
        
        const mStr = String(month+1).padStart(2,'0');
        const dStr = String(i).padStart(2,'0');
        const isoDate = `${year}-${mStr}-${dStr}`;
        
        if (schedSelectedDate === isoDate) {
            classes += ' active';
        }
        
        html += `<div class="${classes}" ${onClick}>${i}</div>`;
    }
    
    grid.innerHTML = html;
}

function selectDate(y, m, d) {
    schedSelectedDate = `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    schedSelectedTime = null; 
    renderCalendar();
    renderTimeSlots();
    updateSummary();
    checkDoneBtn();
}

// Time Slots Logic
function renderTimeSlots() {
    const grid = document.getElementById('time-slot-grid');
    if (!schedSelectedDate) {
        grid.innerHTML = '<div style="grid-column: 1/-1; text-align:center; font-size:12px; color:var(--color-text-secondary); padding:20px;">Please select a date from the calendar.</div>';
        return;
    }
    
    const times = ALL_TIME_SLOTS;
    
    // Filter database appointments for this specific date
    const bookedForDate = schedAllAppointments.filter(
        a => a.date === schedSelectedDate && a.status !== 'Cancelled' && a.id !== reschedulingApptId
    );
    
    let html = '';
    times.forEach((t, i) => {
        // Check if there is an appointment at this exact time
        let matchingAppt = bookedForDate.find(a => a.time && a.time.substring(0,5) === t);
        let isBooked = !!matchingAppt; 
        
        let display12 = t;
        let [h, m] = t.split(':');
        h = parseInt(h);
        let ampm = h >= 12 ? 'PM' : 'AM';
        let h12 = h % 12 || 12;
        display12 = `${String(h12).padStart(2,'0')}:${m} ${ampm}`;
        
        if (isBooked) {
             let pName = matchingAppt.patients?.full_name || 'Unknown Patient';
             let tooltip = `Patient Name: ${pName}\nSelected Date: ${schedSelectedDate}\nSelected Time: ${display12}`;
             html += `<div class="time-pill booked" title="${tooltip}">${display12}</div>`;
        } else {
             let active = (schedSelectedTime === t) ? 'selected' : '';
             html += `<div class="time-pill ${active}" onclick="selectTime('${t}')">${display12}</div>`;
        }
    });
    
    grid.innerHTML = html;
}

function selectTime(time24) {
    schedSelectedTime = time24;
    renderTimeSlots();
    updateSummary();
    checkDoneBtn();
}

// Action Logic
async function handleSchedDone() {
    const btn = document.getElementById('sched-done-btn');
    btn.disabled = true;
    btn.innerText = "Processing...";
    
    const sessionNumber = parseInt(document.getElementById('sched-session-number').value) || 1;
    const sessionType = sessionNumber === 1 ? 'Initial Assessment' : `Session ${sessionNumber}`;
    
    try {
        // === RESTORING FROM THE TRASH INTO A NEW SLOT ===
        if (restoringAppt) {
            await finishRestoreFromScheduler(btn);
            return;
        }

        // === CANCELLED STATUS ===
        if (schedSelectedStatus === 'Cancelled') {
            if (reschedulingApptId) {
                await API.deleteAppointment(reschedulingApptId);
                closeSchedulerModal();
                loadDashboard();
                showToast('Appointment cancelled.', 'success');
            } else if (pendingBookingApptId) {
                await API.deleteAppointment(pendingBookingApptId);
                closeSchedulerModal();
                loadDashboard();
                showToast('Pending appointment cancelled.', 'success');
            } else {
                closeSchedulerModal();
                showToast('Scheduling cancelled.', 'warning');
            }
            return;
        }
        
        // === PENDING STATUS ===
        if (schedSelectedStatus === 'Pending') {
            if (reschedulingApptId) {
                await API.updateAppointment(reschedulingApptId, { 
                    status: 'Pending', 
                    session_number: sessionNumber,
                    clinical_snapshot: getAppointmentSnapshot(reschedulingPatientName) 
                });
                closeSchedulerModal();
                loadDashboard();
                showToast('Appointment set to pending.', 'success');
            } else if (pendingBookingApptId) {
                await API.updateAppointment(pendingBookingApptId, { 
                    session_number: sessionNumber,
                    clinical_snapshot: getAppointmentSnapshot(pendingBookingPatientName) 
                });
                closeSchedulerModal();
                showToast('Patient remains in pending list.', 'warning');
            } else if (pendingBookingPatientId) {
                // Patient saved but not booked yet
                await API.bookAppointment({
                    patient_id: pendingBookingPatientId, session_type: sessionType, session_number: sessionNumber,
                    status: 'Pending', clinical_snapshot: getAppointmentSnapshot(pendingBookingPatientName)
                });
                closeSchedulerModal();
                loadDashboard();
                showToast('Patient added to the pending list.', 'success');
            }
            return;
        }
        
        // === CONFIRMED STATUS (requires date + time) ===
        if (!schedSelectedDate || !schedSelectedTime) {
            showToast('Please select a date and time for Confirmed status.', 'warning');
            btn.disabled = false;
            btn.innerText = "Done";
            return;
        }
        
        if (reschedulingApptId) {
            const payload = {
                status: 'Confirmed',
                session_number: sessionNumber,
                session_type: sessionType,
                clinical_snapshot: getAppointmentSnapshot(reschedulingPatientName)
            };
            if (schedSelectedDate) payload.date = schedSelectedDate.split('T')[0];
            if (schedSelectedTime) payload.time = schedSelectedTime.substring(0, 5);
            
            await API.updateAppointment(reschedulingApptId, payload);
            closeSchedulerModal();
            loadDashboard();
            showToast('Appointment rescheduled successfully.', 'success');

        } else if (pendingBookingPatientId) {
            const snapshot = getAppointmentSnapshot(pendingBookingPatientName);
            if (pendingBookingApptId) {
                // PATCH existing pending appointment
                await API.updateAppointment(pendingBookingApptId, {
                    date: schedSelectedDate,
                    time: schedSelectedTime,
                    status: 'Confirmed',
                    session_number: sessionNumber,
                    session_type: sessionType,
                    clinical_snapshot: snapshot
                });
            } else {
                await API.bookAppointment({
                    patient_id: pendingBookingPatientId,
                    date: schedSelectedDate,
                    time: schedSelectedTime,
                    session_type: sessionType,
                    session_number: sessionNumber,
                    status: 'Confirmed',
                    clinical_snapshot: snapshot
                });
            }
            closeSchedulerModal();
            loadDashboard();
            showToast(`Appointment confirmed for ${pendingBookingPatientName}.`, 'success');
            
        }
        
    } catch (err) {
        showToast('Action Failed: ' + err.message, 'warning');
        btn.disabled = false;
        btn.innerText = "Done";
    }
}

function handleSchedBack() {
    closeSchedulerModal();
    loadDashboard();
    const dashboardBtn = document.querySelectorAll('.nav-btn')[0];
    if (dashboardBtn) show('dashboard', dashboardBtn);
}

/* =========================================
   DASHBOARD BOARD LOGIC
   ========================================= */
let activeBoardFilter = 'today';
let activeBoardPickedDate = null;

function setBoardFilter(filter, btnElement) {
    activeBoardFilter = filter;
    activeBoardPickedDate = null;
    
    // Update active button styling
    const btns = document.querySelectorAll('.b-filter-btn');
    btns.forEach(b => b.classList.remove('active'));
    btnElement.classList.add('active');
    const pickBtn = document.getElementById('bf-pick');
    if (pickBtn) pickBtn.textContent = '\uD83D\uDCC5 Pick Date';
    const picker = document.getElementById('board-date-picker');
    if (picker) picker.value = '';
    
    renderAppointmentsBoard();
}

function setBoardFilterDate(dateStr) {
    if (!dateStr) return;
    activeBoardFilter = 'pickdate';
    activeBoardPickedDate = dateStr;
    
    // Highlight Pick Date button
    const btns = document.querySelectorAll('.b-filter-btn');
    btns.forEach(b => b.classList.remove('active'));
    const pickBtn = document.getElementById('bf-pick');
    if (pickBtn) {
        pickBtn.classList.add('active');
        const d = new Date(dateStr + 'T00:00:00');
        pickBtn.textContent = '\uD83D\uDCC5 ' + (isNaN(d) ? dateStr : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }));
    }
    
    renderAppointmentsBoard();
}

function renderAppointmentsBoard() {
    const listContainer = document.getElementById('appointments-board-list');
    if(!listContainer || !schedAllAppointments) return;
    
    // Determine Date Limits (LOCAL timezone, not UTC)
    const now = new Date();
    const todayStr = now.getFullYear() + '-' +
        String(now.getMonth() + 1).padStart(2, '0') + '-' +
        String(now.getDate()).padStart(2, '0');

    const tom = new Date(now);
    tom.setDate(tom.getDate() + 1);
    const tomStr = tom.getFullYear() + '-' +
        String(tom.getMonth() + 1).padStart(2, '0') + '-' +
        String(tom.getDate()).padStart(2, '0');

    // End of current week (Sunday)
    const endOfWeek = new Date(now);
    const dayOfWeek = now.getDay();
    const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    endOfWeek.setDate(now.getDate() + daysUntilSunday);
    const weekEndStr = endOfWeek.getFullYear() + '-' +
        String(endOfWeek.getMonth() + 1).padStart(2, '0') + '-' +
        String(endOfWeek.getDate()).padStart(2, '0');

    let filteredList = [];

    // Use .substring(0,10) to safely handle any datetime strings from the backend
    if (activeBoardFilter === 'today') {
        filteredList = schedAllAppointments.filter(a => String(a.date).substring(0, 10) === todayStr);
    } else if (activeBoardFilter === 'tomorrow') {
        filteredList = schedAllAppointments.filter(a => String(a.date).substring(0, 10) === tomStr);
    } else if (activeBoardFilter === 'week') {
        filteredList = schedAllAppointments.filter(a => {
            const d = String(a.date).substring(0, 10);
            return d >= todayStr && d <= weekEndStr;
        });
    } else if (activeBoardFilter === 'pickdate' && activeBoardPickedDate) {
        filteredList = schedAllAppointments.filter(a => String(a.date).substring(0, 10) === activeBoardPickedDate);
    }
    
    // Update Mini-stats
    const tTotal = filteredList.length;
    const tConf = filteredList.filter(a => a.status === 'Confirmed').length;
    const tPend = filteredList.filter(a => a.status === 'Pending').length;
    const tComp = filteredList.filter(a => a.status === 'Completed').length;
    
    document.getElementById('ms-total').innerText = tTotal;
    document.getElementById('ms-confirmed').innerText = tConf;
    document.getElementById('ms-pending').innerText = tPend;
    document.getElementById('ms-completed').innerText = tComp;
    
    // Render Rows
    if(tTotal === 0) {
        listContainer.innerHTML = window.DS
            ? DS.empty({ art: 'calendar', title: 'No appointments here', text: 'Nothing is booked for this day or range. Register a patient or pick another date.' })
            : '<div class="b-empty"><p>No appointments scheduled for this selection.</p></div>';
        return;
    }
    
    let html = '';
    // Sort by Date then Time
    filteredList.sort((a,b) => (String(a.date) + a.time).localeCompare(String(b.date) + b.time));
    
    filteredList.forEach(appt => {
        // Format 24h -> 12h
        let display12 = '--';
        const tStr = appt.time ? appt.time.substring(0,5) : '';
        if(tStr) {
            let [h, m] = tStr.split(':');
            h = parseInt(h);
            let ampm = h >= 12 ? 'PM' : 'AM';
            let h12 = h % 12 || 12;
            display12 = `${String(h12).padStart(2,'0')}:${m} ${ampm}`;
        }
        
        // Patient name from nested relation
        let pName = (appt.patients && appt.patients.full_name) ? appt.patients.full_name : 'Unknown Patient';
        let badgeClass = appt.status ? appt.status.toLowerCase().replace(' ', '-') : 'confirmed';
        
        // Show date subtitle on week and pick-date views
        let subLabel = (activeBoardFilter === 'week' || activeBoardFilter === 'pickdate')
            ? `<div class="a-time-lbl">${appt.date}</div>`
            : `<div class="a-time-lbl">${activeBoardFilter === 'tomorrow' ? 'Tomorrow' : 'Today'}</div>`;
        const pInitials = pName.split(' ').map(n => n[0] || '').join('').toUpperCase().slice(0, 2);
        
        html += `
        <div class="a-row ds-arow" data-status="${badgeClass}">
            <div class="a-time">
                <div class="a-time-val">${display12}</div>
                ${subLabel}
            </div>
            <div class="a-details">
                <div class="ds-arow-av" aria-hidden="true">${pInitials}</div>
                <div class="a-name">${pName}</div>
                <div class="a-type">${appt.session_type || 'Regular therapy session'}</div>
            </div>
            <div class="a-status">
                <div class="a-badge ${badgeClass}">${appt.status || 'Confirmed'}</div>
            </div>
            <div class="a-actions">
                <button class="a-btn" onclick="openViewPanel('${appt.patient_id}')">View</button>
                <button class="a-btn" onclick="openEditModal('${appt.id}')">Reschedule</button>
            </div>
        </div>
        `;
    });
    
    listContainer.innerHTML = html;
}

/* =========================================
   PATIENT VIEW PANEL LOGIC
   ========================================= */
let currentViewPatientId = null;
let currentPatientData = null; // Global to store profile for editing


async function openViewPanel(patientId) {
    console.log("Opening View Panel for Patient:", patientId);
    if(!patientId) return;
    
    currentViewPatientId = patientId;
    togglePatientEdit(false); // Reset to view mode
    
    document.getElementById('view-overlay').classList.add('open');
    
    // Show Loading in panel
    document.getElementById('vp-name').textContent = "Loading...";
    document.getElementById('vp-history-list').innerHTML = '<div style="font-size:12px;color:var(--color-text-secondary);">Fetching records...</div>';
    
    try {
        const data = await API.getPatientProfile(patientId);
        renderPatientView(data);
    } catch(err) {
        showToast("Failed to load patient: " + err.message, "warning");
        closeViewPanel();
    }
}

function renderPatientView(data) {
    const p = data.patient;
    const history = data.appointments;
    currentPatientData = p; // Store for Edit mode

    
    // Header
    const initials = p.full_name.split(' ').map(n => n[0]).join('').toUpperCase();
    document.getElementById('vp-avatar').textContent = initials;
    document.getElementById('vp-name').textContent = p.full_name;
    document.getElementById('vp-meta').textContent = [p.gender, `Registered ${new Date(p.created_at).toLocaleDateString()}`].filter(Boolean).join(' | ');
    
    // Grid Details
    document.getElementById('vp-dob').textContent = p.dob || '--';
    document.getElementById('vp-age').textContent = patientAge(p) === '' ? '--' : patientAge(p);
    document.getElementById('vp-gender').textContent = p.gender || '--';
    document.getElementById('vp-occ').textContent = p.occupation || '--';
    document.getElementById('vp-problem').textContent = p.problem || '--';
    document.getElementById('vp-phone').textContent = p.phone || '--';
    document.getElementById('vp-email').textContent = p.email || '--';
    document.getElementById('vp-address').textContent = p.address || '--';
    
    // Medical History Rendering (Safe)
    let mh = p.medical_history;
    if (typeof mh === 'string' && mh.trim().startsWith('{')) {
        try { mh = JSON.parse(mh); } catch(e) { mh = {}; }
    }
    mh = (mh && typeof mh === 'object') ? mh : {};

    const rawConds = mh["Known conditions (check all that apply)"];
    const condList = Array.isArray(rawConds) ? rawConds : [];
    const meds = mh["Current medications"] || '--';
    const allergies = mh["Allergies"] || '--';
    const injuries = mh["Previous injuries or surgeries"] || '--';
    
    // Fallback if medical_history is just a string (legacy)
    if (typeof p.medical_history === 'string' && !p.medical_history.trim().startsWith('{')) {
        document.getElementById('vp-history-conditions').textContent = p.medical_history || '--';
    } else {
        const condHtml = condList.length > 0 
            ? condList.map(c => `<span class="cond-badge" style="background:rgba(27, 58, 92, 0.05); padding:3px 10px; border-radius:12px; font-size:11px; margin-right:6px; display:inline-block; margin-bottom:6px; border:1px solid rgba(27, 58, 92, 0.1);">${c}</span>`).join('') 
            : '--';
        document.getElementById('vp-history-conditions').innerHTML = condHtml;
    }
    
    document.getElementById('vp-history-meds').textContent = meds;
    document.getElementById('vp-history-allergies').textContent = allergies;
    document.getElementById('vp-history-injuries').textContent = injuries;
    
    renderPatientAssessments(p.id);

    // Session History
    const list = document.getElementById('vp-history-list');
    if(!history || history.length === 0) {
        list.innerHTML = '<div style="font-size:12px;color:var(--color-text-secondary);padding:10px;text-align:center;">No past appointments.</div>';
    } else {
        list.innerHTML = history.map(h => `
            <div class="vp-history-item">
                <div class="vp-h-info">
                    <div>${h.session_type || 'Physiotherapy Session'}</div>
                    <div>${h.date ? h.date + (h.time ? " at " + h.time.substring(0,5) : "") : "Date not set yet"}</div>
                </div>
                <div class="vp-h-status badge-${h.status ? h.status.toLowerCase() : 'confirmed'}" 
                     style="color: var(--mb-navy); opacity: 0.8;">
                    ${h.status || 'Confirmed'}
                </div>
            </div>
        `).join('');
    }
}

// Patient panel: every saved assessment with its full details, editable right here.
let vpAssessments = [];

function asList(v) {
    if (Array.isArray(v)) return v.filter(x => x !== null && x !== undefined && String(x).trim() !== '').map(String);
    if (v === null || v === undefined || v === '') return [];
    return String(v).split(/,\s*/).filter(Boolean);
}

function asRows(a) {
    return (Array.isArray(a.rom) ? a.rom : []).filter(r => r && (r.active || r.passive || (r.pain && r.pain !== 'No')));
}

async function renderPatientAssessments(patientId) {
    const box = document.getElementById('vp-assessment-list');
    if (!box) return;
    box.innerHTML = '<div style="font-size:12px;color:var(--color-text-secondary);">Loading assessments...</div>';
    let rows = [];
    try { rows = await API.listAssessments(patientId); } catch (e) { rows = []; }
    if (patientId !== currentViewPatientId) return;
    vpAssessments = rows;
    if (!rows.length) {
        box.innerHTML = '<div style="font-size:12px;color:var(--color-text-secondary);padding:10px;text-align:center;">No assessment yet. Tap "Add assessment" to scan a sheet, fill the form or use voice.</div>';
        return;
    }
    box.innerHTML = rows.slice().reverse().map(a => vpAssessmentCard(a)).join('');
}

function vpAssessmentCard(a, open = false) {
    const draft = assessmentStatus(a) === 'draft';
    const when = a.updated_at ? new Date(a.updated_at).toLocaleDateString() : '';
    const how = { voice: '🎙️ Audio', scan: '📄 Scanned' }[a.entry_mode] || '✏️ Manual';
    const complaint = a.chief_complaint || a.complaint || (draft ? 'Not finished yet' : '--');
    const pain = a.pain_intensity ?? a.pain_score;
    const field = (label, value) => `<div class="vp-as-row"><div class="vp-field-lbl">${label}</div><div class="vp-field-val">${value ? escapeHtml(value) : '--'}</div></div>`;
    const rom = asRows(a);
    const romHtml = rom.length
        ? `<table class="vp-as-rom"><tr><th>Joint</th><th>Active</th><th>Passive</th><th>Pain</th></tr>${rom.map(r =>
            `<tr><td>${escapeHtml(r.joint)}</td><td>${escapeHtml(r.active || '-')}</td><td>${escapeHtml(r.passive || '-')}</td><td>${escapeHtml(r.pain || '-')}</td></tr>`).join('')}</table>`
        : '--';
    return `
        <div class="vp-as-card" id="vp-as-${a.session_number}">
            <div class="vp-as-head" onclick="toggleVpAssessment(${a.session_number})">
                <div class="vp-h-info">
                    <div>Session ${a.session_number} · ${escapeHtml(complaint).slice(0, 80)}</div>
                    <div>${how} · ${escapeHtml(when)}</div>
                </div>
                <span class="as-chip ${draft ? 'draft' : 'done'}">${draft ? 'Draft' : 'Done'}</span>
                <span class="vp-as-caret">${open ? '▴' : '▾'}</span>
            </div>
            <div class="vp-as-body" style="display:${open ? 'block' : 'none'};">
                ${field('Chief complaint', a.chief_complaint || a.complaint)}
                ${field('Onset', a.onset)}
                ${field('Pain intensity', (pain !== undefined && pain !== null && pain !== '') ? pain + '/10' : '')}
                ${field('Pain type', asList(a.pain_types).join(', '))}
                ${field('Associated symptoms', asList(a.associated_symptoms ?? a.symptoms).join(', '))}
                ${field('Posture', asList(a.posture_observation).join(', '))}
                <div class="vp-as-row"><div class="vp-field-lbl">Range of motion</div><div class="vp-field-val">${romHtml}</div></div>
                ${field('Special tests', a.special_tests)}
                ${field('Functional limitations', asList(a.functional_limitations).join(', '))}
                ${a.transcript ? `<div class="vp-as-row"><div class="vp-field-lbl">${a.entry_mode === 'scan' ? 'Other notes' : 'Voice notes'}</div><div class="vp-field-val vp-as-notes">${escapeHtml(a.transcript)}</div></div>` : ''}
                <div class="vp-as-actions">
                    <button class="a-btn" onclick="editVpAssessment(${a.session_number})">✏️ Edit here</button>
                    <button class="a-btn" onclick="addAssessmentFor('${a.patient_id}', ${a.session_number})">Open full form</button>
                    ${a.entry_mode === 'scan' ? `<button class="a-btn" onclick="AssessmentScan.viewSaved('${a.patient_id}', ${a.session_number})">📄 Scanned pages</button>` : ''}
                    ${draft ? '' : `<button class="a-btn txp-gen-btn" onclick="openTreatmentPlanFromAssessment('${a.patient_id}', ${a.session_number})">✨ Generate Treatment Plan</button>`}
                </div>
            </div>
        </div>`;
}

function toggleVpAssessment(sessionNumber) {
    const card = document.getElementById('vp-as-' + sessionNumber);
    if (!card) return;
    const body = card.querySelector('.vp-as-body');
    if (!body || card.classList.contains('editing')) return;
    const open = body.style.display === 'none';
    body.style.display = open ? 'block' : 'none';
    card.querySelector('.vp-as-caret').textContent = open ? '▴' : '▾';
}

function editVpAssessment(sessionNumber) {
    const a = vpAssessments.find(x => x.session_number === sessionNumber);
    const card = document.getElementById('vp-as-' + sessionNumber);
    if (!a || !card) return;
    card.classList.add('editing');
    const v = x => escapeHtml(x ?? '');
    const pain = a.pain_intensity ?? a.pain_score ?? '';
    const rom = asRows(a);
    const romRow = r => `<tr class="vp-ed-rom-row">
            <td><input class="reg-input vp-ed-joint" value="${v(r.joint)}" placeholder="Joint"></td>
            <td><input class="reg-input vp-ed-active" value="${v(r.active)}" placeholder="°"></td>
            <td><input class="reg-input vp-ed-passive" value="${v(r.passive)}" placeholder="°"></td>
            <td><select class="reg-input vp-ed-pain">${['No', 'Mild', 'Mod', 'Severe'].concat(r.pain === 'Not noted' ? ['Not noted'] : []).map(o => `<option ${o === (r.pain || 'No') ? 'selected' : ''}>${o}</option>`).join('')}</select></td>
            <td><button type="button" class="rom-delete-btn" onclick="this.closest('tr').remove()">×</button></td></tr>`;
    const input = (id, label, value, ph = '') =>
        `<label class="vp-ed-lbl">${label}<input id="${id}" class="reg-input" value="${v(value)}" placeholder="${ph}"></label>`;
    card.querySelector('.vp-as-body').style.display = 'block';
    card.querySelector('.vp-as-body').innerHTML = `
        <div class="vp-as-edit">
            ${input('vp-ed-complaint', 'Chief complaint *', a.chief_complaint || a.complaint)}
            ${input('vp-ed-onset', 'Onset', a.onset, 'Sudden, Gradual, Post-trauma...')}
            <label class="vp-ed-lbl">Pain intensity (0-10)<input id="vp-ed-pain" class="reg-input" type="number" min="0" max="10" value="${v(pain)}"></label>
            ${input('vp-ed-pain-types', 'Pain type (comma separated)', asList(a.pain_types).join(', '), 'Sharp, Dull...')}
            ${input('vp-ed-symptoms', 'Associated symptoms (comma separated)', asList(a.associated_symptoms ?? a.symptoms).join(', '))}
            ${input('vp-ed-posture', 'Posture (comma separated)', asList(a.posture_observation).join(', '))}
            <div class="vp-ed-lbl">Range of motion
                <table class="vp-as-rom vp-ed-rom"><tbody id="vp-ed-rom-${sessionNumber}">${(rom.length ? rom : [{}]).map(romRow).join('')}</tbody></table>
                <button type="button" class="a-btn" onclick="document.getElementById('vp-ed-rom-${sessionNumber}').insertAdjacentHTML('beforeend', vpRomRowHtml())">+ Add joint</button>
            </div>
            ${input('vp-ed-tests', 'Special tests', a.special_tests)}
            ${input('vp-ed-functional', 'Functional limitations (comma separated)', asList(a.functional_limitations).join(', '))}
            <label class="vp-ed-lbl">Voice / clinical notes<textarea id="vp-ed-notes" class="reg-input" rows="5">${v(a.transcript)}</textarea></label>
            <label class="vp-ed-lbl">Status
                <select id="vp-ed-status" class="reg-input">
                    <option value="completed" ${assessmentStatus(a) === 'completed' ? 'selected' : ''}>Completed</option>
                    <option value="draft" ${assessmentStatus(a) === 'draft' ? 'selected' : ''}>Draft (finish later)</option>
                </select>
            </label>
            <div class="vp-as-actions">
                <button class="btn btn-primary" id="vp-ed-save" onclick="saveVpAssessment(${sessionNumber})">Save changes</button>
                <button class="a-btn" onclick="cancelVpAssessmentEdit(${sessionNumber})">Cancel</button>
            </div>
        </div>`;
    window.vpRomRowHtml = () => romRow({});
}

function cancelVpAssessmentEdit(sessionNumber) {
    const a = vpAssessments.find(x => x.session_number === sessionNumber);
    const card = document.getElementById('vp-as-' + sessionNumber);
    if (a && card) card.outerHTML = vpAssessmentCard(a, true);
}

async function saveVpAssessment(sessionNumber) {
    const a = vpAssessments.find(x => x.session_number === sessionNumber);
    if (!a) return;
    const val = id => (document.getElementById(id)?.value || '').trim();
    const status = val('vp-ed-status') === 'draft' ? 'draft' : 'completed';
    if (status === 'completed' && !val('vp-ed-complaint')) {
        showToast('Add the chief complaint, or set the status to Draft.', 'warning');
        document.getElementById('vp-ed-complaint').focus();
        return;
    }
    const painRaw = val('vp-ed-pain');
    const pain = painRaw === '' ? '' : Math.min(10, Math.max(0, parseInt(painRaw, 10) || 0));
    const split = id => val(id).split(/,\s*/).map(x => x.trim()).filter(Boolean);
    const rom = Array.from(document.querySelectorAll(`#vp-ed-rom-${sessionNumber} tr`)).map(tr => ({
        joint: tr.querySelector('.vp-ed-joint').value.trim(),
        active: tr.querySelector('.vp-ed-active').value.trim(),
        passive: tr.querySelector('.vp-ed-passive').value.trim(),
        pain: tr.querySelector('.vp-ed-pain').value,
    })).filter(r => r.joint && (r.active || r.passive || r.pain !== 'No'));

    // Keep everything already saved (extra fields from the full form), change only what was edited here
    const data = { ...a };
    ['id', 'created_at', 'updated_at', 'updated_by', 'created_by', 'extra'].forEach(k => delete data[k]);
    Object.assign(data, {
        chief_complaint: val('vp-ed-complaint'), complaint: val('vp-ed-complaint'),
        onset: val('vp-ed-onset'),
        pain_intensity: pain, pain_score: pain === '' ? 0 : pain,
        pain_types: split('vp-ed-pain-types'),
        associated_symptoms: split('vp-ed-symptoms'),
        posture_observation: split('vp-ed-posture'),
        rom,
        special_tests: val('vp-ed-tests'),
        functional_limitations: split('vp-ed-functional'),
        transcript: document.getElementById('vp-ed-notes').value.trim(),
        needs_check: pain === '' ? a.needs_check : undefined,
        status,
        entry_mode: a.entry_mode || 'manual',
    });
    const btn = document.getElementById('vp-ed-save');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
    try {
        const saved = await API.createAssessment(data);
        const i = vpAssessments.findIndex(x => x.session_number === sessionNumber);
        vpAssessments[i] = saved;
        document.getElementById('vp-as-' + sessionNumber).outerHTML = vpAssessmentCard(saved, true);
        showToast(`Session ${sessionNumber} assessment updated ✅`, 'success');
        // If the Assessment screen shows this patient and session, show the new values there too
        if (document.getElementById('assessment-patient-id')?.value === a.patient_id) loadAssessmentForSession();
    } catch (err) {
        showToast('Could not save: ' + (err.message || err), 'error');
        if (btn) { btn.disabled = false; btn.textContent = 'Save changes'; }
    }
}

function closeViewPanel(e) {
    // If e exists, make sure it clicked the overlay background, not the panel
    if(e && e.target !== document.getElementById('view-overlay')) return;
    
    document.getElementById('view-overlay').classList.remove('open');
    currentViewPatientId = null;
}

function togglePatientEdit(enable) {
    const vals = document.querySelectorAll('.vp-field-val');
    const inputs = [
        document.getElementById('vp-edit-dob'),
        document.getElementById('vp-edit-age'),
        document.getElementById('vp-edit-problem'),
        document.getElementById('vp-edit-gender'),
        document.getElementById('vp-edit-phone'),
        document.getElementById('vp-edit-email'),
        document.getElementById('vp-edit-occ'),
        document.getElementById('vp-edit-address')
    ];
    
    const editBtn = document.getElementById('vp-edit-btn');
    const actionRow = document.getElementById('vp-edit-actions');
    document.getElementById('vp-edit-name-row').style.display = enable ? 'block' : 'none';
    
    if (enable) {
        // Switch to Edit Mode
        vals.forEach(v => v.style.display = 'none');
        inputs.forEach(i => i.style.display = 'block');
        
        // Match input values to current text
        document.getElementById('vp-edit-dob').value = currentPatientData?.dob || '';
        const dobEdit = document.getElementById('vp-edit-dob'), ageEdit = document.getElementById('vp-edit-age');
        const syncAge = () => {
            const known = dobEdit.value && !dobProblem(dobEdit);
            if (known) ageEdit.value = yearsSince(dobEdit.value);
            ageEdit.readOnly = !!known;
        };
        ageEdit.value = patientAge(currentPatientData || {});
        dobEdit.max = localToday();
        dobEdit.oninput = syncAge;
        syncAge();
        document.getElementById('vp-edit-problem').value = currentPatientData?.problem || '';
        document.getElementById('vp-edit-name').value = currentPatientData?.full_name || '';
        document.getElementById('vp-edit-gender').value = currentPatientData?.gender || '';
        document.getElementById('vp-edit-phone').value = currentPatientData?.phone || '';
        document.getElementById('vp-edit-email').value = currentPatientData?.email || '';
        document.getElementById('vp-edit-occ').value = currentPatientData?.occupation || '';
        document.getElementById('vp-edit-address').value = currentPatientData?.address || '';
        
        editBtn.style.display = 'none';
        actionRow.style.display = 'flex';
        document.getElementById('vp-medical-view').style.display = 'none';
        document.getElementById('vp-medical-edit').style.display = 'block';

        // Toggle logic for Other in Edit mode (Safely)
        const otherCheck = document.getElementById('vp-edit-cond-other-check');
        const otherWrapper = document.getElementById('vp-edit-cond-other-wrapper');
        
        if (otherCheck && otherWrapper) {
            if (!otherCheck.hasAttribute('data-listener')) {
                otherCheck.addEventListener('change', (e) => {
                    otherWrapper.style.display = e.target.checked ? 'block' : 'none';
                    if (!e.target.checked) document.getElementById('vp-edit-cond-other-val').value = '';
                });
                otherCheck.setAttribute('data-listener', 'true');
            }
        }

        // Set Medical History Edit Values (Safe)
        let mh = currentPatientData?.medical_history;
        if (typeof mh === 'string' && mh.trim().startsWith('{')) {
            try { mh = JSON.parse(mh); } catch(e) { mh = {}; }
        }
        mh = (mh && typeof mh === 'object') ? mh : {};
        
        const rawConds = mh["Known conditions (check all that apply)"];
        const condList = Array.isArray(rawConds) ? rawConds : [];
        
        // Reset all checkboxes first
        const checks = document.querySelectorAll('input[name="edit-condition"]');
        checks.forEach(cb => {
            cb.checked = false;
            // Match condition name
            if (condList.includes(cb.value)) cb.checked = true;
            
            // Special handling for Other
            if (cb.value === 'Other' && condList.some(c => c.startsWith('Other:'))) {
                cb.checked = true;
                const otherVal = condList.find(c => c.startsWith('Other:')).replace('Other: ', '');
                document.getElementById('vp-edit-cond-other-val').value = otherVal;
                document.getElementById('vp-edit-cond-other-wrapper').style.display = 'block';
            }
        });

        // Hide Other wrapper if not checked
        if (!document.getElementById('vp-edit-cond-other-check').checked) {
            document.getElementById('vp-edit-cond-other-wrapper').style.display = 'none';
        }

        document.getElementById('vp-edit-meds').value = mh["Current medications"] || '';
        document.getElementById('vp-edit-allergies').value = mh["Allergies"] || '';
        document.getElementById('vp-edit-injuries').value = mh["Previous injuries or surgeries"] || '';

    } else {
        // Switch to View Mode
        vals.forEach(v => v.style.display = 'block');
        inputs.forEach(i => i.style.display = 'none');
        
        editBtn.style.display = 'block';
        actionRow.style.display = 'none';
        document.getElementById('vp-medical-view').style.display = 'block';
        document.getElementById('vp-medical-edit').style.display = 'none';
    }
}

async function savePatientProfile() {
    if (!currentViewPatientId) return;
    const val = id => document.getElementById(id).value.trim();
    const name = val('vp-edit-name'), email = val('vp-edit-email'), dob = val('vp-edit-dob'), age = val('vp-edit-age');
    // A number saved before the ten-digit rule may stay as it is; a changed one must follow it
    const phoneKept = val('vp-edit-phone') !== '' && val('vp-edit-phone') === (currentPatientData?.phone || '').trim();
    const phone = phoneKept ? currentPatientData.phone : tenDigits(val('vp-edit-phone'));
    // The same rules as on Register
    const problems = [
        ['vp-edit-name', REG_CHECKS['reg-name'](name)],
        ['vp-edit-dob', dobProblem(document.getElementById('vp-edit-dob'))],
        ['vp-edit-age', ageProblem(age)],
        ['vp-edit-gender', REG_CHECKS['reg-gender'](val('vp-edit-gender'))],
        ['vp-edit-phone', phoneKept ? '' : REG_CHECKS['reg-phone'](phone)],
        ['vp-edit-email', email && !V1.EMAIL.test(email) ? 'Please enter a valid email address, or leave it empty.' : '']
    ].filter(([, problem]) => problem);
    if (problems.length) {
        showToast(problems[0][1], 'warning');
        document.getElementById(problems[0][0]).focus();
        return;
    }
    
    const saveBtn = document.querySelector('#vp-edit-actions .done-btn');
    const originalText = saveBtn.innerText;
    
    try {
        saveBtn.innerText = "Saving...";
        saveBtn.disabled = true;
        
        // Collect Edit Mode Conditions
        const selectedConditions = [];
        document.querySelectorAll('input[name="edit-condition"]:checked').forEach(cb => {
            if (cb.value === 'Other') {
                const otherVal = document.getElementById('vp-edit-cond-other-val').value.trim();
                if (otherVal) selectedConditions.push(`Other: ${otherVal}`);
            } else {
                selectedConditions.push(cb.value);
            }
        });

        const medicalHistory = {
            "Known conditions (check all that apply)": selectedConditions,
            "Current medications": document.getElementById('vp-edit-meds').value.trim(),
            "Allergies": document.getElementById('vp-edit-allergies').value.trim(),
            "Previous injuries or surgeries": document.getElementById('vp-edit-injuries').value.trim()
        };

        const updateData = {
            // With a date of birth the age is worked out from it; otherwise keep the typed age and when it was typed
            full_name: name, dob, date_of_birth: dob, age: dob ? null : Number(age), age_on: dob ? null : localToday(),
            problem: document.getElementById('vp-edit-problem').value.trim(),
            gender: document.getElementById('vp-edit-gender').value,
            phone: phoneKept ? phone : `+91 ${phone}`, contact_number: phoneKept ? phone : `+91 ${phone}`,
            email: email,
            occupation: document.getElementById('vp-edit-occ').value,
            address: document.getElementById('vp-edit-address').value,
            medical_history: medicalHistory
        };
        
        await API.updatePatientProfile(currentViewPatientId, updateData);
        
        showToast("Patient profile updated successfully", "success");
        
        // Refresh panel and dashboard
        await openViewPanel(currentViewPatientId); 
        loadDashboard(); 
        
    } catch (err) {
        showToast("Update failed: " + err.message, "warning");
    } finally {
        saveBtn.innerText = originalText;
        saveBtn.disabled = false;
    }
}

/* =========================================
   CLEAN RE-IMPLEMENTATION: RESCHEDULE FLOW
   ========================================= */
function openEditModal(apptId) {
    console.log("Starting Reschedule Flow for ID:", apptId);
    
    // 1. Locate the appointment
    const target = (schedAllAppointments || []).find(a => a.id === apptId);
    if (!target) {
        showToast("Session not found. Refreshing...", "warning");
        loadDashboard();
        return;
    }

    // 2. Set strict isolated state
    reschedulingApptId = apptId;
    reschedulingPatientName = (target.patients && target.patients.full_name) ? target.patients.full_name : 'Patient';
    
    // Force date to YYYY-MM-DD
    schedSelectedDate = target.date ? target.date.split('T')[0] : null;
    
    // Force time to HH:MM
    schedSelectedTime = target.time ? target.time.substring(0, 5) : null;

    // 3. Reset other flows
    pendingBookingPatientId = null;
    pendingBookingApptId = null;

    // 4. Pre-fill session number
    const sessEl = document.getElementById('sched-session-number');
    if (sessEl && target.session_number) {
        sessEl.value = String(target.session_number);
    }

    // 5. Open the modal
    openSchedulerModal();
}

/* =========================================
   TRASH BIN / UNDO LOGIC
   ========================================= */
function toggleTrashDrawer() {
    document.getElementById('trash-overlay').classList.add('open');
}

function closeTrashDrawer(e) {
    if (e && e.target !== document.getElementById('trash-overlay') && !e.target.classList.contains('view-close-btn')) return;
    document.getElementById('trash-overlay').classList.remove('open');
}

let lastTrashList = [];
let restoringAppt = null;  // a trash item being restored into a new slot (its old one is taken or past)

function renderTrashList(cancelled) {
    lastTrashList = cancelled || [];
    const container = document.getElementById('trash-list-container');
    const fab = document.getElementById('trash-fab');
    const badge = document.getElementById('trash-badge');
    
    if (!container || !fab) return;

    // The bin button belongs to the Dashboard only (also right after sign-in, before any tab is tapped)
    const onDashboard = document.getElementById('dashboard')?.classList.contains('active');
    fab.style.display = onDashboard ? 'flex' : 'none';

    // Update badge and check visibility
    badge.textContent = cancelled.length;
    badge.style.display = cancelled.length > 0 ? 'flex' : 'none';

    if (cancelled.length === 0) {
        container.innerHTML = window.DS
            ? DS.empty({ icon: 'trash-2', title: 'Trash is empty', text: 'Cancelled sessions and registrations stay here for 7 days so you can restore them.' })
            : '<div style="text-align:center;padding:40px 10px;font-size:13px;">Trash is empty.</div>';
        return;
    }

    let html = '';
    cancelled.forEach(item => {
        // Fallback for null timestamps
        const cancelledAt = item.cancelled_at ? new Date(item.cancelled_at) : new Date();
        const timeAgo = (cancelledAt.toString() === 'Invalid Date') ? 'just now' : getTimeAgo(cancelledAt);
        const secondsLeft = item.expires_at ? item.expires_at - Date.now() / 1000 : null;
        const left = secondsLeft === null ? '' : secondsLeft > 86400
            ? ` · Deleted in ${Math.ceil(secondsLeft / 86400)} days`
            : ` · Deleted in ${Math.max(1, Math.ceil(secondsLeft / 3600))} h`;
        const when = item.date ? ` · ${item.date}${item.time ? ' ' + item.time : ''}` : '';

        html += `
            <div class="trash-list-item">
                <div class="trash-item-info">
                    <div class="item-name">${escapeHtml(item.patient_name)}</div>
                    <div class="item-meta">Session ${item.session_number}${when} · Cancelled ${timeAgo}${left}</div>
                </div>
                <button class="trash-undo-btn" onclick="undoCancellation('${item.id}', this)">
                    <span>Restore</span>
                </button>
            </div>
        `;
    });
    container.innerHTML = html;
}

async function undoCancellation(apptId, btn = null) {
    if (btn) {
        btn.innerHTML = 'Restoring...';
        btn.disabled = true;
    }
    try {
        // Restores the appointment (back to Pending) and the patient's profile if it was in the trash too
        await API.restoreAppointment(apptId);
        showToast("Restored. The patient is back in Pending.", "success");
        await loadDashboard(); // Refresh all stats and lists
    } catch (err) {
        if (btn) {
            btn.innerHTML = '<span>Restore</span>';
            btn.disabled = false;
        }
        if (err.status === 409 && String(err.code).startsWith('restore_')) {
            // Old time is taken or already past: pick a new one (only free slots are offered)
            openRestoreScheduler(apptId, err.message);
        } else if (err.code === 'restore_gone') {
            showToast(err.message, "warning");
            await loadDashboard();
        } else {
            showToast("Restoration failed: " + err.message, "warning");
        }
    }
}

// Opens the scheduler to restore a trash item into a new date and time, or as Pending (no time).
async function openRestoreScheduler(apptId, reason) {
    const item = lastTrashList.find(a => a.id === apptId);
    if (!item) { await loadDashboard(); return; }
    document.getElementById('trash-overlay').classList.remove('open');
    restoringAppt = item;
    reschedulingApptId = apptId;
    reschedulingPatientName = item.patient_name || 'Patient';
    pendingBookingPatientId = null;
    pendingBookingApptId = null;
    schedSelectedDate = null;
    schedSelectedTime = null;
    const sessEl = document.getElementById('sched-session-number');
    if (sessEl && item.session_number) sessEl.value = String(item.session_number);
    await openSchedulerModal();
    const hTitle = document.getElementById('sched-header-title');
    const hSub = document.getElementById('sched-header-sub');
    if (hTitle) hTitle.textContent = 'Restore: pick a new time';
    if (hSub) hSub.textContent = (reason || 'The old time is not available.') + ' Or choose Pending to restore without a time.';
    showToast(reason || 'The old time is not available. Pick a new one.', 'warning');
}

async function finishRestoreFromScheduler(btn) {
    const id = restoringAppt.id;
    const name = restoringAppt.patient_name || 'Patient';
    if (schedSelectedStatus === 'Cancelled') {
        closeSchedulerModal();
        showToast('Left in the trash bin.', 'info');
        return;
    }
    if (schedSelectedStatus === 'Pending') {
        await API.restoreAppointment(id, { unschedule: true });
        closeSchedulerModal();
        await loadDashboard();
        showToast(`${name} restored to Pending. Schedule a time any time.`, 'success');
        return;
    }
    if (!schedSelectedDate || !schedSelectedTime) {
        showToast('Pick a free date and time, or choose Pending.', 'warning');
        btn.disabled = false;
        btn.innerText = "Done";
        return;
    }
    await API.restoreAppointment(id, { date: schedSelectedDate.split('T')[0], time: schedSelectedTime.substring(0, 5), status: 'Confirmed' });
    closeSchedulerModal();
    await loadDashboard();
    showToast(`${name} restored and booked for ${schedSelectedDate} ${schedSelectedTime}.`, 'success');
}

/* =========================================
   TREATMENT PLAN BUILDER
   ========================================= */

/* =========================================
   SESSION DESIGN & TREATMENT VIEWER
   ========================================= */

/**
 * Helper: Extract clean conditions from a patient.
 */
function extractPatientConditions(patient) {
    if (!patient) return [];
    let conditions = [];

    try {
        // 1. Try Clinical Snapshot (Modern flow)
        const snapshot = (typeof patient.clinical_snapshot === 'string') 
            ? JSON.parse(patient.clinical_snapshot) 
            : patient.clinical_snapshot;
            
        if (snapshot) {
            const medHistory = snapshot['Medical History'] || snapshot.medical_history || snapshot['Medical Conditions'] || snapshot.medical_conditions;
            if (medHistory) {
                conditions = medHistory['Known Conditions'] || medHistory.known_conditions || medHistory['Conditions'] || medHistory.conditions || medHistory;
            }
        }

        // 2. Try Medical History column directly
        if (!conditions || (Array.isArray(conditions) && conditions.length === 0)) {
            const rawMed = patient.medical_history;
            if (rawMed) {
                try {
                    // Try parsing as JSON first
                    const parsed = JSON.parse(rawMed);
                    if (Array.isArray(parsed)) {
                        conditions = parsed;
                    } else if (typeof parsed === 'object') {
                        conditions = parsed['Known Conditions'] || 
                                     parsed.known_conditions || 
                                     parsed['Conditions'] || 
                                     parsed.conditions || 
                                     parsed['Known conditions (check all that apply)'] ||
                                     parsed.diagnoses || 
                                     parsed['Diagnoses'];
                    } else {
                        conditions = [parsed.toString()];
                    }
                } catch (jsonErr) {
                    // If not JSON, treat as a semi-colon or comma separated string (Legacy/Manual)
                    conditions = rawMed.split(/[;,]/).map(s => s.trim()).filter(Boolean);
                    if (conditions.length === 0) conditions = [rawMed.trim()];
                }
            }
        }
        
        // 3. Last ditch: check if there's a top-level property
        if (!conditions || (Array.isArray(conditions) && conditions.length === 0)) {
            const lastDitch = patient.known_conditions || patient.conditions || patient.medical_conditions || patient.diagnoses;
            if (lastDitch) {
                conditions = Array.isArray(lastDitch) ? lastDitch : [lastDitch.toString()];
            }
        }
    } catch (e) {
        console.warn("Error parsing patient history:", e);
    }

    if (!Array.isArray(conditions)) return [];

    return conditions
        .map(c => {
            if (typeof c === 'string' && c.startsWith('Other: ')) return c.replace('Other: ', '').trim();
            if (c === 'Other') return null;
            return c;
        })
        .filter(Boolean);
}

/**
 * Sets up Search for Session Design Page.
 */
function setupSessionDesignSearch() {
    const searchInput = document.getElementById('tp-patient-search');
    const resultsList = document.getElementById('tp-search-results');
    const hiddenId    = document.getElementById('tp-patient-id');
    const hiddenCond  = document.getElementById('tp-patient-condition');

    if (!searchInput || !resultsList) return;
    if (searchInput.hasAttribute('data-has-listener')) return;
    searchInput.setAttribute('data-has-listener', 'true');

    searchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();
        resultsList.innerHTML = '';
        if (!query) { resultsList.classList.remove('active'); return; }
        if (!allPatients) return;

        const filtered = allPatients.filter(p => {
            const name = (p.full_name || "").toLowerCase();
            const phone = (p.phone || p.contact_number || "").toLowerCase();
            return name.includes(query) || phone.includes(query);
        });

        if (filtered.length > 0) {
            resultsList.classList.add('active');
            filtered.forEach(p => {
                const phone = p.phone || p.contact_number || '--';
                
                const li = document.createElement('li');
                li.className = 'search-result-item';
                li.style.padding = '12px 16px';
                li.innerHTML = `
                    <div style="font-weight:600; color:#2d3748;">${p.full_name} <span style="font-weight:400; color:#718096; font-size:12px; margin-left:8px;">(${phone})</span></div>
                    <div style="color:#a0aec0; font-size:11px; margin-top:2px;">Patient Clinical Profile</div>
                `;
                
                    li.onclick = () => {
                        searchInput.value = p.full_name;
                        hiddenId.value = p.id;
                        hiddenCond.value = conditions.join(', ');
                        resultsList.classList.remove('active');
                        showToast(`Designing session for: ${p.full_name}`);
                        
                        // NEW: Aggregate sessions for ALL IDs matching this name + phone
                        loadAggregatedSessions({ name: p.full_name, phone: p.phone || p.contact_number }, 'tp-sessions-list', 'tp-session-select');
                    };
                resultsList.appendChild(li);
            });
        }
    });

    document.addEventListener('click', (e) => {
        if (!searchInput.contains(e.target) && !resultsList.contains(e.target)) resultsList.classList.remove('active');
    });
}

/**
 * Sets up Search for Treatment Plan Viewer Page.
 */
function setupTreatmentViewerSearch() {
    const nameSearch  = document.getElementById('tpv-patient-search');
    const phoneSearch = document.getElementById('tpv-phone-search');
    const resultsList = document.getElementById('tpv-search-results');
    const hiddenId    = document.getElementById('tpv-patient-id');

    if (!nameSearch || !phoneSearch || !resultsList) return;
    if (nameSearch.hasAttribute('data-has-listener')) return;
    nameSearch.setAttribute('data-has-listener', 'true');

    const handleSearch = () => {
        const nameQuery = nameSearch.value.toLowerCase().trim();
        const phoneQuery = phoneSearch.value.toLowerCase().trim();
        
        resultsList.innerHTML = '';
        if (!nameQuery && !phoneQuery) { resultsList.classList.remove('active'); return; }
        if (!allPatients) return;

        const filtered = allPatients.filter(p => {
            const name = (p.full_name || "").toLowerCase();
            const phone = (p.phone || p.contact_number || "").toLowerCase();
            
            const nameMatch = nameQuery ? name.includes(nameQuery) : true;
            const phoneMatch = phoneQuery ? phone.includes(phoneQuery) : true;
            return nameMatch && phoneMatch;
        });

        if (filtered.length > 0) {
            resultsList.classList.add('active');
            filtered.forEach(p => {
                const phoneStr = p.phone || p.contact_number || '--';
                
                const li = document.createElement('li');
                li.className = 'search-result-item';
                li.style.padding = '12px 16px';
                li.innerHTML = `
                    <div style="font-weight:600; color:#2d3748;">${p.full_name} <span style="font-weight:400; color:#718096; font-size:12px; margin-left:8px;">(${phoneStr})</span></div>
                    <div style="color:#a0aec0; font-size:11px; margin-top:2px;">Patient Identity Confirmed</div>
                `;
                
                li.onclick = () => {
                    nameSearch.value = p.full_name;
                    phoneSearch.value = phoneStr;
                    hiddenId.value = p.id;
                    resultsList.classList.remove('active');
                    
                    // Clear previous session badge if any
                    const chatBadge = document.getElementById('chat-session-badge');
                    if (chatBadge) {
                        chatBadge.style.display = 'none';
                        chatBadge.textContent = '';
                    }

                    loadAggregatedSessions({ name: p.full_name, phone: phoneStr }, 'tpv-session-list', null, 'viewer');

                    const sessionSelector = document.getElementById('tpv-session-selector');
                    const prepContainer = document.getElementById('tpv-prep-container');
                    const emptyState = document.getElementById('tpv-empty-state');
                    const displayArea = document.getElementById('tpv-display-area');
                    
                    if (sessionSelector) sessionSelector.style.display = 'block';
                    if (prepContainer) prepContainer.style.display = 'none'; 
                    
                    if (emptyState) {
                         emptyState.innerHTML = `
                            <div style="text-align:center; padding: 40px 20px;">
                                <span style="font-size: 40px; margin-bottom: 20px; display:block;">📅</span>
                                <h3 style="color:#2c3e50; margin-bottom:10px;">Select a Session Button</h3>
                                <p style="color:#64748b; max-width:400px; margin:0 auto;">Choose one of the session buttons in the sidebar to load specific data and start analysis.</p>
                            </div>
                         `;
                         emptyState.style.display = 'flex';
                    }
                    if (displayArea) displayArea.style.display = 'none';
                };
                resultsList.appendChild(li);
            });
        }
    };

    nameSearch.addEventListener('input', handleSearch);
    phoneSearch.addEventListener('input', handleSearch);
}

/**
 * Toggle visibility of custom modality input.
 */
function toggleModalityOther(cb) {
    const container = document.getElementById('tp-modality-other-container');
    if (container) container.style.display = cb.checked ? 'block' : 'none';
}

/**
 * Save Session Design.
 * Switches to Treatment Plan page on success.
 */
async function saveTreatmentPlan(status = 'active') {
    const patientId = document.getElementById('tp-patient-id').value;
    if (!patientId) { showToast('Select a patient first.', 'warning'); return; }

    let modalities = Array.from(document.querySelectorAll('input[name="tp-modality"]:checked')).map(cb => cb.value);
    
    // Handle "Other" custom text
    const otherCheck = document.getElementById('tp-modality-other-check');
    const otherText = document.getElementById('tp-modality-other-text').value.trim();
    if (otherCheck && otherCheck.checked && otherText) {
        // Remove generic "Other" and add specific custom text
        modalities = modalities.filter(m => m !== 'Other');
        modalities.push(`Other: ${otherText}`);
    }

    const patientName = document.getElementById('tp-patient-search').value;
    const condition = document.getElementById('tp-patient-condition').value;

    const snapshot = {
        "Session Design": {
            "Patient": patientName,
            "Condition": condition,
            "Short-term Goals": document.getElementById('tp-short-goals').value,
            "Long-term Goals": document.getElementById('tp-long-goals').value,
            "Frequency": document.getElementById('tp-frequency').value,
            "Duration": document.getElementById('tp-duration').value,
            "Modalities": modalities,
            "Notes": document.getElementById('tp-therapist-notes').value
        }
    };

    const sessionNum = parseInt(document.getElementById('tp-session-select').value || 1);
    
    const payload = {
        patient_id: patientId,
        session_number: sessionNum,
        short_term_goals: document.getElementById('tp-short-goals').value,
        long_term_goals: document.getElementById('tp-long-goals').value,
        frequency: document.getElementById('tp-frequency').value,
        duration_weeks: document.getElementById('tp-duration').value,
        modalities: modalities,
        therapist_notes: document.getElementById('tp-therapist-notes').value,
        status: status,
        clinical_snapshot: snapshot
    };

    try {
        await API.saveSessionPlan(payload);
        showToast(status === 'draft' ? 'Draft saved!' : 'Session plan created! ✅', 'success');
        
        if (status === 'active') {
            // Auto-select patient in viewer and switch
            const viewerSearch = document.getElementById('tpv-patient-search');
            const viewerId = document.getElementById('tpv-patient-id');
            if (viewerSearch) viewerSearch.value = patientName;
            if (viewerId) viewerId.value = patientId;
            
            show('treatment-plan', document.querySelector('[onclick*="treatment-plan"]'));
            // Trigger the premium streaming generation
            generateStreamingTreatmentPlan(patientId);
        }
    } catch (err) {
        showToast('Save failed: ' + err.message, 'error');
    }
}

/**
 * Load Active Plan into Viewer.
 */
async function loadActivePlan(patientId) {
    const displayArea = document.getElementById('tpv-display-area');
    const emptyState  = document.getElementById('tpv-empty-state');
    const content     = document.getElementById('tpv-content');
    const historyList = document.getElementById('tpv-history-list');

    if (!displayArea || !content) return;

    displayArea.style.display = 'none';
    emptyState.style.display = 'flex';
    content.innerHTML = 'Loading plan data...';

    try {
        const plan = await API.getSessionPlan(patientId);
        if (!plan) {
            content.innerHTML = '<p style="padding:40px; text-align:center; color:#999;">No active session design found for this patient.</p>';
            displayArea.style.display = 'block';
            emptyState.style.display = 'none';
            return;
        }

        const mods = Array.isArray(plan.modalities) ? plan.modalities.map(m => `<span class="tpv-modality-pill">${m}</span>`).join('') : 'None';
        const date = new Date(plan.created_at).toLocaleDateString();

        content.innerHTML = `
            <div class="tpv-section">
                <div class="tpv-section-label">Active Treatment Strategy</div>
                <div class="tpv-section-meta">Last updated: ${date} • Status: <span class="tp-status-badge tp-status-${plan.status}">${plan.status}</span></div>
            </div>

            <div class="tpv-section">
                <div class="tpv-section-label">Medical Condition & Diagnosis</div>
                <div class="tpv-section-content">${plan.condition || 'Not specified'}</div>
            </div>

            <div class="tpv-section">
                <div class="tpv-section-label">General Frequency & Duration</div>
                <div class="tpv-section-content">
                    <span class="premium-badge">${plan.frequency || 'N/A'}</span>
                    <span class="premium-badge">${plan.duration_weeks || 'N/A'}</span>
                </div>
            </div>

            <div class="tpv-section">
                <div class="tpv-section-label">Short-Term Goals</div>
                <div class="tpv-section-content">${plan.short_term_goals || 'No goals specified.'}</div>
            </div>

            <div class="tpv-section">
                <div class="tpv-section-label">Treatments & Modalities</div>
                <div style="margin-top:10px;">${mods}</div>
            </div>

            <div class="tpv-section">
                <div class="tpv-section-label">Therapist Notes & Precautions</div>
                <div class="tpv-section-content" style="white-space: pre-wrap;">${plan.therapist_notes || 'No special notes provided.'}</div>
            </div>
        `;

        displayArea.style.display = 'flex'; // Changed to flex for the column layout
        emptyState.style.display = 'none';
        document.getElementById('tpv-history-section').style.display = 'block';
        document.getElementById('tpv-section-index').style.display = 'none'; // Hide section index for raw view
        document.getElementById('tpv-section-toggles').style.display = 'none'; // Hide toggles for raw view
        document.getElementById('tpv-save-container').style.display = 'none'; // No save button for existing plans
        
        // Also update history list
        loadViewerHistory(patientId);

        // Update Metadata Title
        const appts = await API.getAppointments();
        const pAppt = appts.filter(a => a.patient_id === patientId).sort((a,b) => new Date(b.date) - new Date(a.date))[0];
        if (pAppt) {
            updatePlanMetadata(pAppt.session_number, pAppt.date);
        }

    } catch (err) {
        content.innerHTML = `<p style="color:red; padding:20px;">Error loading plan: ${err.message}</p>`;
        displayArea.style.display = 'flex';
        emptyState.style.display = 'none';
    }
}

/**
 * Update the Treatment Plan Metadata UI (Session & Date)
 */
function updatePlanMetadata(sessionNum, dateStr) {
    const parentHeader = document.querySelector('.viewer-sidebar h4');
    if (parentHeader) {
        const date = new Date(dateStr).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const badgeClass = sessionNum === 1 ? 'session-badge' : 'session-badge historical';
        const badgeText = sessionNum === 1 ? 'INITIAL PLAN' : 'PREVIOUS RECORD';
        
        parentHeader.innerHTML = `📋 SESSION ${sessionNum || 1} &bull; ${date} <span class="${badgeClass}">${badgeText}</span>`;
        parentHeader.style.color = 'var(--mb-navy)';
        parentHeader.style.fontSize = '12px';
        parentHeader.style.letterSpacing = '1px';
    }
}

/**
 * Load History for Viewer.
 */
async function loadViewerHistory(patientId) {
    const list = document.getElementById('tpv-history-list');
    if (!list) return;
    try {
        const plans = await API.getSessionPlan(patientId); // Backend returns latest, ideally returns list
        const planArr = Array.isArray(plans) ? plans : [plans];
        list.innerHTML = planArr.filter(Boolean).map(p => {
            const date = new Date(p.created_at).toLocaleDateString();
            return `
                <div class="tp-history-card" onclick="loadActivePlan('${p.patient_id}')">
                    <div>
                        <div class="tp-hc-title">${p.frequency} Plan</div>
                        <div class="tp-hc-meta">Modified: ${date}</div>
                    </div>
                </div>
            `;
        }).join('');
    } catch (err) { console.error(err); }
}

/**
 * Floating Chat Toggle.
 */
function toggleFloatingChat() {
    const box = document.getElementById('floating-chat-box');
    const label = document.getElementById('floating-chat-label');
    if (!box) return;
    box.classList.toggle('active');
    label.textContent = box.classList.contains('active') ? 'Close Chat' : 'Clinical Assistant';

    // When opening, update welcome card with current patient info
    if (box.classList.contains('active')) {
        const patientName = document.getElementById('tpv-patient-search')?.value;
        const welcomeText = document.getElementById('chat-welcome-text');
        if (welcomeText && patientName) {
            welcomeText.textContent = `Patient "${patientName}" loaded. I have access to all their assessments, transcripts, and plans.`;
        }
    }
}

/**
 * SECTION-BASED PARSING ENGINE
 * Splits the AI markdown into logical blocks for the accordion view.
 */
function parseTreatmentPlanToSections(md) {
    if (!md) return [];
    
    // STRICT LEVEL PARSING:
    // We only create buttons for Top Level (#) and Second Level (##) headers.
    // Sub-headers (### like "1. Goals") stay inside the section content.
    const blocks = md.split(/^#{1,2}\s+/gm);
    const sections = [];
    
    blocks.forEach(block => {
        if (!block.trim()) return;
        
        const lines = block.split('\n');
        let title = lines[0].trim();
        let content = lines.slice(1).join('\n').trim();
        
        // Skip splash header
        if (title.toUpperCase().includes('DETAILED TREATMENT PLAN')) {
            if (content.length < 50) return;
        }

        // Clean up title
        title = title.replace(/[#*:-]+$/, '').replace(/^[#*:-]+/, '').trim();

        if (title && content) {
            sections.push({
                id: 'section-' + Math.random().toString(36).substr(2, 9),
                title: title,
                content: content
            });
        }
    });

    if (sections.length === 0) {
        sections.push({ id: 'main-plan', title: 'Full Protocol', content: md });
    }

    return sections;
}

/**
 * STREAMING AI TREATMENT GENERATION (Integrated with Chatbot)
 */
async function generateStreamingTreatmentPlan(patientId) {
    const displayArea = document.getElementById('tpv-display-area');
    const emptyState = document.getElementById('tpv-empty-state');
    const loadingState = document.getElementById('tpv-loading-state');
    const indexContainer = document.getElementById('tpv-section-index');
    const loaderStatus = document.getElementById('tpv-loader-status');
    const loaderProgress = document.getElementById('tpv-loader-progress');

    if (!displayArea || !loadingState) return;

    // UI Setup
    displayArea.style.display = 'none';
    emptyState.style.display = 'none';
    indexContainer.style.display = 'none';
    loadingState.style.display = 'flex';
    
    loaderStatus.textContent = 'Initiating clinical analysis...';
    loaderProgress.style.width = '10%';

    // 1. Prepare Chatbot for streaming
    const chatHistory = getSessionChatHistory(); // Get conversation from current UI/memory
    
    const chatBox = document.getElementById('floating-chat-box');
    if (chatBox && !chatBox.classList.contains('active')) {
        toggleFloatingChat();
    }
    
    const chatContainer = document.getElementById('tpv-chat-messages');
    const welcome = document.getElementById('chat-welcome-card');
    if (welcome) welcome.style.display = 'none';

    // Create a special streaming bubble
    const streamBubbleId = 'stream-' + Date.now();
    const msgDiv = document.createElement('div');
    msgDiv.className = 'chat-msg ai';
    msgDiv.innerHTML = `
        <div class="chat-bubble chat-streaming-bubble">
            <div class="chat-sender">Dr. Sakhi AI · Writing...</div>
            <div id="${streamBubbleId}" class="chat-text"></div>
        </div>
    `;
    chatContainer.appendChild(msgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    
    const streamTarget = document.getElementById(streamBubbleId);

    try {
        const token = await API.getAccessToken();
        const payload = {
            appointment_id: currentAppointmentId,
            chat_history: chatHistory
        };
        
        const response = await fetch(`${API_BASE_URL}/ai/treatment/generate-plan/${patientId}`, {
            method: 'POST',
            headers: { 
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        });

        if (!response.ok) throw new Error('Generation failed');
        
        // Hide preparation UI if plan generation starts
        const prepContainer = document.getElementById('tpv-prep-container');
        if (prepContainer) prepContainer.style.display = 'none';

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let markdownBuffer = '';
        
        loaderStatus.textContent = 'Synthesizing evidence-informed protocol...';
        loaderProgress.style.width = '30%';

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;

            const chunk = decoder.decode(value, { stream: true });
            const lines = chunk.split('\n');

            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const dataStr = line.replace('data: ', '').trim();
                    if (dataStr === '[DONE]') continue;
                    
                    try {
                        const parsed = JSON.parse(dataStr);
                        if (parsed.text) {
                            markdownBuffer += parsed.text;
                            // Real-time update in chatbot
                            streamTarget.innerHTML = formatMarkdown(markdownBuffer);
                            chatContainer.scrollTop = chatContainer.scrollHeight;
                            
                            // Visual Progress Simulation
                            if (markdownBuffer.length > 500) loaderProgress.style.width = '60%';
                            if (markdownBuffer.length > 2000) loaderProgress.style.width = '90%';
                        }
                    } catch (e) {}
                }
            }
        }

        // 2. Generation Complete - Parse and Show UI
        loaderStatus.textContent = 'Formatting clinical document...';
        loaderProgress.style.width = '100%';
        
        const sections = parseTreatmentPlanToSections(markdownBuffer);
        window.currentActivePlan = sections; // Global store for switching
        window.activeSectionIds = new Set(); // Multi-toggle state

        // Fetch latest session metadata to show correct labels
        try {
            const appts = await API.getAppointments();
            const pAppts = appts.filter(a => a.patient_id === patientId).sort((a,b) => new Date(b.date) - new Date(a.date));
            const latest = pAppts[0];
            updatePlanMetadata(latest?.session_number || 1, latest?.date || new Date().toISOString());
            
            // Initialize Personalized Greeting for Dr. Kajal
            const patientName = document.getElementById('tpv-patient-search').value;
            const welcomeCard = document.getElementById('chat-welcome-card');
            const welcomeText = document.getElementById('chat-welcome-text');
            if (welcomeCard && welcomeText) {
                welcomeCard.style.display = 'block';
                welcomeText.innerHTML = `How can I assist you, <strong>Dr. Kajal J. Patel</strong>, with patient <strong>${patientName || 'this patient'}</strong>? I have analyzed all assessments and session transcripts.`;
                // Clear old messages when patient changes
                document.querySelectorAll('.chat-msg').forEach(m => m.remove());
            }
        } catch (e) {
            updatePlanMetadata(1, new Date().toISOString());
        }

        renderPlanSectionIndex(sections);
        
        setTimeout(() => {
            loadingState.style.display = 'none';
            displayArea.style.display = 'flex';
            indexContainer.style.display = 'block';
            document.getElementById('tpv-section-toggles').style.display = 'flex';
            document.getElementById('tpv-save-container').style.display = 'flex';
            
            // Show only first section by default (as per user request)
            if (sections.length > 0) {
                togglePlanSection(0, true); 
            }
            
            showToast('Treatment plan generated. Review and confirm to save.', 'success');
        }, 800);

    } catch (err) {
        showToast('AI Generation failed: ' + err.message, 'error');
        loadingState.style.display = 'none';
        emptyState.style.display = 'flex';
    }
}

function renderPlanSectionIndex(sections) {
    const list = document.getElementById('tpv-section-list');
    const toggles = document.getElementById('tpv-section-toggles');
    if (!list || !toggles) return;
    
    // Sidebar list (simple vertical link)
    list.innerHTML = sections.map((s, idx) => `
        <div class="section-chip" data-idx="${idx}" onclick="togglePlanSection(${idx})">
            <span class="chip-icon">📄</span>
            <span class="chip-title">${s.title}</span>
        </div>
    `).join('');

    // Top horizontal toggles (Premium chips)
    toggles.innerHTML = sections.map((s, idx) => `
        <div id="tog-${idx}" class="toggle-chip" onclick="togglePlanSection(${idx})">
            <i class="fas fa-plus-circle"></i>
            <span>${s.title}</span>
        </div>
    `).join('');
}

/**
 * MULTI-TOGGLE SECTION LOGIC
 */
function togglePlanSection(index, forceOn = false) {
    if (!window.currentActivePlan || !window.currentActivePlan[index]) return;
    
    const section = window.currentActivePlan[index];
    const chip = document.getElementById(`tog-${index}`);
    
    if (window.activeSectionIds.has(index) && !forceOn) {
        window.activeSectionIds.delete(index);
        if (chip) chip.classList.remove('active');
        if (chip) chip.querySelector('i').className = 'fas fa-plus-circle';
    } else {
        window.activeSectionIds.add(index);
        if (chip) chip.classList.add('active');
        if (chip) chip.querySelector('i').className = 'fas fa-check-circle';
    }

    renderActiveSections();
}

function renderActiveSections() {
    const contentArea = document.getElementById('tpv-content');
    if (!contentArea) return;

    if (window.activeSectionIds.size === 0) {
        contentArea.innerHTML = `
            <div style="text-align:center; padding: 60px; color: #94a3b8;">
                <i class="fas fa-layer-group" style="font-size:32px; margin-bottom:15px;"></i>
                <p>Select sections from the top bar to view your protocol.</p>
            </div>
        `;
        return;
    }

    // Sort by original index to maintain logical clinical flow
    const sortedIndices = Array.from(window.activeSectionIds).sort((a, b) => a - b);
    
    let combinedHtml = '';
    sortedIndices.forEach(idx => {
        const section = window.currentActivePlan[idx];
        combinedHtml += `
            <div class="clinical-content" data-section-idx="${idx}">
                <h2>${section.title}</h2>
                <div class="section-editable-body">
                    ${formatMarkdown(section.content)}
                </div>
            </div>
        `;
    });

    contentArea.innerHTML = combinedHtml;
}

/**
 * SAVE FINALIZED TREATMENT PLAN
 */
async function confirmAndSaveTreatmentPlan() {
    const patientId = document.getElementById('tpv-patient-id').value;
    const contentArea = document.getElementById('tpv-content');
    
    if (!patientId || !contentArea) return;

    const finalizedContent = contentArea.innerHTML;
    // Extract plain text for simple summaries if needed
    const plainText = contentArea.innerText;

    try {
        showToast('Saving protocol to clinical records...', 'info');
        
        await API.finalizeTreatmentPlan({
            patient_id: patientId,
            finalized_content: finalizedContent,
            status: 'finalized'
        });

        showToast('Treatment Plan Finalized & Saved!', 'success');
        
        // Disable save button or show saved state
        const saveContainer = document.getElementById('tpv-save-container');
        if (saveContainer) saveContainer.style.display = 'none';
        
        // Refresh history
        loadViewerHistory(patientId);
        
    } catch (err) {
        showToast('Failed to save protocol: ' + err.message, 'error');
    }
}

/**
 * Premium Markdown to HTML converter
 */
function formatMarkdown(md) {
    if (!md) return '';
    
    let html = md;
    
    // Detect Red Flags
    if (html.includes('⚠️') || html.toLowerCase().includes('red flag')) {
        // Simple wrap for red flags if they appear in text
        html = html.replace(/(⚠️.*$)/gim, '<div class="clinical-warning"><div class="warning-title">⚠️ Clinical Alert</div>$1</div>');
    }

    return html
        .replace(/^# (.*$)/gim, '<h2>$1</h2>')
        .replace(/^## (.*$)/gim, '<h3>$1</h3>')
        .replace(/^### (.*$)/gim, '<h4>$1</h4>')
        .replace(/\*\*(.*)\*\*/gim, '<strong>$1</strong>')
        .replace(/\*(.*)\*/gim, '<em>$1</em>')
        .replace(/^\- (.*$)/gim, '<li>$1</li>')
        .replace(/\n\n/g, '</p><p>')
        .replace(/\n/g, '<br>');
}

/**
 * UPGRADED PATIENT-AWARE CLINICAL CHAT
 */
async function sendClinicalChat() {
    const patientId = document.getElementById('tpv-patient-id').value;
    const input = document.getElementById('tpv-chat-input');
    const msg = input.value.trim();
    if (!msg) return;

    const sessionBadge = document.getElementById('chat-session-badge');
    const sessionNumber = sessionBadge ? parseInt(sessionBadge.textContent.replace('Session ', '')) : null;

    if (!patientId) {
        showToast('Select a patient first to use the clinical assistant.', 'warning');
        return;
    }

    // UI State
    const chatContainer = document.getElementById('tpv-chat-messages');
    const welcome = document.getElementById('chat-welcome-card');
    if (welcome) welcome.style.display = 'none';

    displayClinicalChatMessage('user', msg);
    input.value = '';

    // INTENT DETECTION: Check if user wants to start the actual plan generation
    const triggerPhrase = "OK THEN LETS START TO CREATE TREATMENT PLAN";
    if (msg.toUpperCase().includes(triggerPhrase)) {
        generateStreamingTreatmentPlan(patientId);
        return;
    }
    
    // Create AI response bubble for streaming
    const streamId = 'chat-stream-' + Date.now();
    const aiMsgDiv = document.createElement('div');
    aiMsgDiv.className = 'chat-msg ai';
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    aiMsgDiv.innerHTML = `
        <div class="chat-bubble">
            <div class="chat-sender">Dr. Sakhi AI</div>
            <div id="${streamId}" class="chat-text">...</div>
            <div class="chat-time">${time}</div>
        </div>
    `;
    chatContainer.appendChild(aiMsgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;

    const streamTarget = document.getElementById(streamId);
    const typing = document.getElementById('chat-typing');
    if (typing) typing.style.display = 'block';

    const history = getSessionChatHistory();

    try {
        const token = await API.getAccessToken();
        const response = await fetch(`${API_BASE_URL}/ai/chatbot/stream/${patientId}`, {
            method: 'POST',
            headers: { 
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ 
                message: msg,
                session_number: sessionNumber,
                chat_history: history
            })
        });

        if (!response.ok) throw new Error('Chat generation failed');

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let fullResponse = '';
        
        if (typing) typing.style.display = 'none';

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;

            const chunk = decoder.decode(value, { stream: true });
            const lines = chunk.split('\n');

            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const dataStr = line.replace('data: ', '').trim();
                    if (dataStr === '[DONE]') continue;
                    
                    try {
                        const parsed = JSON.parse(dataStr);
                        if (parsed.text) {
                            fullResponse += parsed.text;
                            // Real-time update with markdown support
                            streamTarget.innerHTML = typeof marked !== 'undefined' ? marked.parse(fullResponse) : fullResponse.replace(/\n/g, '<br>');
                            chatContainer.scrollTop = chatContainer.scrollHeight;
                        } else if (parsed.error) {
                            throw new Error(parsed.error);
                        }
                    } catch (e) {
                        // Fallback: If it's not JSON, maybe it's raw text
                        if (dataStr && !dataStr.startsWith('{')) {
                            fullResponse += dataStr;
                            streamTarget.innerHTML = typeof marked !== 'undefined' ? marked.parse(fullResponse) : fullResponse.replace(/\n/g, '<br>');
                        }
                    }
                }
            }
        }
        
        // Final render with full markdown support once stream is done
        const hasProtocol = fullResponse.includes('PHASE 1') || fullResponse.includes('TREATMENT PLAN');
        
        streamTarget.innerHTML = formatMarkdown(fullResponse);

        if (hasProtocol) {
            const applyBtn = document.createElement('button');
            applyBtn.className = 'apply-plan-btn';
            applyBtn.innerHTML = `<span>📋</span> Apply this Plan to Workspace`;
            applyBtn.onclick = () => applyChatPlanToWorkspace(fullResponse);
            streamTarget.appendChild(applyBtn);
        }

        // SAVE history for persistence
        saveSessionConsultation();

    } catch (err) {
        if (typing) typing.style.display = 'none';
        streamTarget.textContent = 'Clinical Assistant Error: ' + err.message;
        streamTarget.style.color = 'var(--color-danger)';
    }
}

/**
 * CONSULTATIVE ANALYSIS HANDLERS
 */

/**
 * SESSION-BASED CONSULTATION LOGIC
 */
let currentAppointmentId = null;

async function loadSessionsForTreatment(patientId) {
    const list = document.getElementById('tpv-session-list');
    if (!list) return;
    list.innerHTML = '<div style="font-size:12px; color:#94a3b8;">Loading sessions...</div>';
    
    try {
        const data = await API.getPatientProfile(patientId);
        const appts = data.appointments || [];
        
        if (appts.length === 0) {
            list.innerHTML = '<div style="font-size:12px; color:#94a3b8; padding:10px;">No appointments found.</div>';
            return;
        }

        list.innerHTML = appts.map(a => {
            const date = new Date(a.date).toLocaleDateString();
            const time = a.time ? a.time.substring(0,5) : '';
            return `
                <div class="session-select-card" id="session-card-${a.id}" onclick="selectSessionForTreatment('${a.id}', '${date}')">
                    <div style="font-weight:600; font-size:13px; color:#1e293b;">Session ${a.session_number}</div>
                    <div style="font-size:11px; color:#64748b;">${date} • ${time}</div>
                </div>
            `;
        }).join('');

    } catch (err) {
        list.innerHTML = `<div style="font-size:12px; color:#ef4444;">Error: ${err.message}</div>`;
    }
}

function animateButtonText(btn, newText) {
    if (!btn) return;
    btn.style.opacity = '0';
    setTimeout(() => {
        btn.innerHTML = newText;
        btn.style.opacity = '1';
    }, 200);
}

async function selectSessionForTreatment(apptId, dateStr, patientIdForThisSession) {
    currentAppointmentId = apptId;
    
    // IMPORTANT: Swap patient context to the specific record this session belongs to
    if (patientIdForThisSession) {
        document.getElementById('tpv-patient-id').value = patientIdForThisSession;
    }
    
    // Highlight UI
    document.querySelectorAll('.session-select-card').forEach(c => c.classList.remove('active'));
    const card = document.getElementById(`session-card-${apptId}`);
    if (card) card.classList.add('active');
    
    // Show prep button
    document.getElementById('tpv-prep-container').style.display = 'block';
    
    // Update view state and active session button prompt
    const emptyState = document.getElementById('tpv-empty-state');
    const analyzeBtn = document.getElementById('tpv-analyze-btn');
    
    emptyState.innerHTML = `
        <div style="text-align:center; padding: 40px 20px;">
            <span style="font-size: 48px; margin-bottom: 24px; display:block;">⚙️</span>
            <h3 style="color:#2c3e50; margin-bottom:12px;">Session ${apptId ? 'Ready' : ''}</h3>
            <p style="color:#64748b; max-width:400px; margin:0 auto; line-height:1.6;">
                You are now context-locked into <strong>Session from ${dateStr}</strong>. 
                <br><br>
                This means AI will audit specific database records for this visit only. Click the button below to generate high-fidelity rehab protocol.
            </p>
        </div>
    `;
    
    if (analyzeBtn) {
        animateButtonText(analyzeBtn, `🧠 Analyze & Prep Session ${apptId ? 'Context' : ''}`);
    }

    // Attempt to RECOVER previous consultation and plan
    recoverSessionHistory(apptId);
    
    // UPDATE Chatbot Header with Session Info
    const chatBadge = document.getElementById('chat-session-badge');
    const data = await API.getPatientProfile(patientIdForThisSession || document.getElementById('tpv-patient-id').value);
    const appt = (data.appointments || []).find(a => a.id === apptId);
    
    if (chatBadge && appt) {
        chatBadge.textContent = `Session ${appt.session_number}`;
        chatBadge.style.display = 'inline-block';
        chatBadge.style.background = 'rgba(255,255,255,0.2)';
    }
    
    // SYNC the session-select input at the top if it exists
    const topSessionInput = document.getElementById('tp-session-select');
    if (topSessionInput) {
        // Since we already have the patient context, we can fetch
        const data = await API.getPatientProfile(patientIdForThisSession || document.getElementById('tpv-patient-id').value);
        const appt = (data.appointments || []).find(a => a.id === apptId);
        if (appt) topSessionInput.value = appt.session_number;
    }
}

async function initiateCaseAnalysis() {
    const patientId = document.getElementById('tpv-patient-id').value;
    if (!patientId) {
        showToast('Select a patient first.', 'warning');
        return;
    }

    const chatContainer = document.getElementById('tpv-chat-messages');
    const welcome = document.getElementById('chat-welcome-card');
    if (welcome) welcome.style.display = 'none';

    // Clear old chat messages for a fresh analysis
    chatContainer.innerHTML = '';

    const streamId = 'analysis-' + Date.now();
    const aiMsgDiv = document.createElement('div');
    aiMsgDiv.className = 'chat-msg ai';
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    aiMsgDiv.innerHTML = `
        <div class="chat-bubble">
            <div class="chat-sender">Dr. Sakhi AI · Case Audit</div>
            <div id="${streamId}" class="chat-text">...</div>
            <div class="chat-time">${time}</div>
        </div>
    `;
    chatContainer.appendChild(aiMsgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;

    const streamTarget = document.getElementById(streamId);

    try {
        const token = await API.getAccessToken();
        let url = `${API_BASE_URL}/ai/treatment/analyze-case/${patientId}`;
        
        // Pass the locked appointment ID for specific session analysis
        if (currentAppointmentId) {
            url += `?appointment_id=${currentAppointmentId}`;
        }

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) throw new Error('Analysis failed');

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let fullAnalysis = '';

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;

            const chunk = decoder.decode(value, { stream: true });
            const lines = chunk.split('\n');

            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const dataStr = line.replace('data: ', '').trim();
                    if (dataStr === '[DONE]') continue;
                    
                    try {
                        const parsed = JSON.parse(dataStr);
                        if (parsed.text) {
                            fullAnalysis += parsed.text;
                            streamTarget.innerHTML = typeof marked !== 'undefined' ? marked.parse(fullAnalysis) : fullAnalysis.replace(/\n/g, '<br>');
                            chatContainer.scrollTop = chatContainer.scrollHeight;
                        } else if (parsed.error) {
                            throw new Error(parsed.error);
                        }
                    } catch (e) {
                         // Fallback for raw text
                        if (dataStr && !dataStr.startsWith('{')) {
                            fullAnalysis += dataStr;
                            streamTarget.innerHTML = typeof marked !== 'undefined' ? marked.parse(fullAnalysis) : fullAnalysis.replace(/\n/g, '<br>');
                        }
                    }
                }
            }
        }
        
        // Final render with markdown
        streamTarget.innerHTML = typeof marked !== 'undefined' ? marked.parse(fullAnalysis) : fullAnalysis.replace(/\n/g, '<br>');

        // SAVE the analysis to session history
        saveSessionConsultation();

    } catch (err) {
        streamTarget.textContent = 'Analysis Error: ' + err.message;
        streamTarget.style.color = 'var(--color-danger)';
    }
}

async function recoverSessionHistory(apptId) {
    const patientId = document.getElementById('tpv-patient-id').value;
    const chatContainer = document.getElementById('tpv-chat-messages');
    const welcome = document.getElementById('chat-welcome-card');
    
    try {
        // 1. Fetch Plan for this session
        const plan = await API.getFinalizedTreatmentPlan(patientId, apptId);
        
        if (plan) {
            // If plan exists, show it in the workspace
            renderTreatmentPlanFromSnapshot(plan.finalized_content);
            
            // Populate chat from saved history
            if (plan.chat_history && plan.chat_history.length > 0) {
                if (welcome) welcome.style.display = 'none';
                chatContainer.innerHTML = '';
                plan.chat_history.forEach(msg => {
                    displayClinicalChatMessage(msg.role, msg.content);
                });
            } else {
                if (welcome) welcome.style.display = 'block';
                chatContainer.innerHTML = '';
            }
        } else {
            // Reset chat for clean analysis if no previous consultation
            if (welcome) welcome.style.display = 'block';
            chatContainer.innerHTML = '';
            
            // Hide display area if no plan for this session
            document.getElementById('tpv-display-area').style.display = 'none';
            document.getElementById('tpv-empty-state').style.display = 'flex';
        }

    } catch (err) {
        console.error("Session recovery failed:", err);
    }
}

function getSessionChatHistory() {
    const chatContainer = document.getElementById('tpv-chat-messages');
    const messages = [];
    chatContainer.querySelectorAll('.chat-msg').forEach(msgDiv => {
        const role = msgDiv.classList.contains('user') ? 'user' : 'assistant';
        const content = msgDiv.querySelector('.chat-text').innerText;
        messages.push({ role, content });
    });
    return messages;
}

async function saveSessionConsultation() {
    const patientId = document.getElementById('tpv-patient-id').value;
    const history = getSessionChatHistory();
    
    const sessionBadge = document.getElementById('chat-session-badge');
    const sessionNumber = sessionBadge ? parseInt(sessionBadge.textContent.replace('Session ', '')) : 1;
    
    if (!currentAppointmentId || !patientId) return;

    try {
        await API.finalizeTreatmentPlan({
            patient_id: patientId,
            session_number: sessionNumber,
            appointment_id: currentAppointmentId,
            chat_history: history,
            status: 'consultation'
        });
    } catch (err) {
        console.error("Failed to save consultation history:", err);
    }
}

function renderTreatmentPlanFromSnapshot(htmlContent) {
    const displayArea = document.getElementById('tpv-display-area');
    const emptyState = document.getElementById('tpv-empty-state');
    const content = document.getElementById('tpv-content');
    const saveContainer = document.getElementById('tpv-save-container');

    displayArea.style.display = 'flex';
    emptyState.style.display = 'none';
    content.innerHTML = htmlContent;
    
    if (saveContainer) saveContainer.style.display = 'block';
}

function displayClinicalChatMessage(role, text) {
    if (!text) return;
    const chatContainer = document.getElementById('tpv-chat-messages');
    const msgDiv = document.createElement('div');
    msgDiv.className = `chat-msg ${role}`;
    
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    
    // Choose between marked and simple formatting
    const formattedText = typeof marked !== 'undefined' ? marked.parse(text) : text.replace(/\n/g, '<br>');
    
    msgDiv.innerHTML = `
        <div class="chat-bubble">
            <div class="chat-sender">${role === 'user' ? 'Dr. Kajal' : 'Dr. Sakhi AI'}</div>
            <div class="chat-text">${formattedText}</div>
            <div class="chat-time">${time}</div>
        </div>
    `;
    
    chatContainer.appendChild(msgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

function handleQuickPrompt(action) {
    const input = document.getElementById('tpv-chat-input');
    let query = "";
    if (action === 'Summarize Case') query = "Please summarize this patient's clinical case, focusing on the chief complaint and latest assessment findings.";
    if (action === 'Identify Risks') query = "Identify any potential risks or clinical red flags based on the patient's medical history and current assessment.";
    if (action === 'Home Exercises') query = "Suggest 3 evidence-based home exercises suitable for this patient's current condition.";
    if (action === 'Red Flags') query = "Based on the records, are there any clinical red flags I should be aware of?";
    
    if (query) {
        input.value = query;
        sendClinicalChat();
    }
}

/**
 * PROTOCOL SWAPPING LOGIC
 */
async function applyChatPlanToWorkspace(markdown) {
    if (!markdown) return;
    
    const patientId = document.getElementById('tpv-patient-id').value;
    if (!patientId) return;

    try {
        // 1. Process markdown into structured sections
        const sections = parseTreatmentPlanToSections(markdown);
        if (sections.length === 0) {
            showToast('Could not identify sections in the chat response.', 'warning');
            return;
        }

        // 2. Update state and UI
        window.currentActivePlan = sections;
        window.activeSectionIds = new Set(); // Reset visibility
        
        renderPlanSectionIndex(sections);
        
        // 3. Auto-open first section
        togglePlanSection(0, true);
        
        // 4. Highlight current workspace
        const contentArea = document.getElementById('tpv-content');
        contentArea.classList.add('highlight-new');
        setTimeout(() => contentArea.classList.remove('highlight-new'), 2000);
        
        showToast('New treatment plan applied to workspace!', 'success');
        
        // 5. Scroll main view into view if needed
        document.getElementById('tpv-display-area').scrollIntoView({ behavior: 'smooth' });

    } catch (err) {
        showToast('Failed to apply plan: ' + err.message, 'error');
    }
}

async function populateSessionDropdown(patientId, selectElementId) {
    const select = document.getElementById(selectElementId);
    if(!select) return;
    
    // Default fallback state
    select.innerHTML = '<option value=\"1\">Session 1</option>';
    
    try {
        const profile = await API.getPatientProfile(patientId);
        const appts = profile.appointments || [];
        
        if (appts.length > 0) {
            // Find all unique session numbers, sort descending
            const sessions = [...new Set(appts.map(a => Number(a.session_number) || 1))].sort((a,b) => b - a);
            
            // Generate options
            select.innerHTML = '';
            sessions.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s;
                opt.textContent = 'Session ' + s;
                select.appendChild(opt);
            });
        }
    } catch(err) {
        console.error('Failed to load session numbers for dropdown', err);
    }
}


/* NEW: Session Retrieval Helper for Dropdowns */
async function loadSessionsForDropdown(patientId, selectId) {
    const inputEl = document.getElementById(selectId);
    if (!inputEl) return;
    
    // Find the associated datalist
    const listId = inputEl.getAttribute('list');
    const datalistEl = document.getElementById(listId);
    
    try {
        const profile = await API.getPatientProfile(patientId);
        const appts = profile.appointments || [];
        
        if (datalistEl) datalistEl.innerHTML = ''; // Clear options
        
        if (appts.length === 0) {
            inputEl.value = "1";
            if (datalistEl) datalistEl.innerHTML = '<option value="1">Session 1 (New)</option>';
            return;
        }
        
        // Extract distinct session numbers
        let maxSession = 1;
        const sessions = new Set();
        appts.forEach(a => {
            const sNum = parseInt(a.session_number || 1);
            sessions.add(sNum);
            if (sNum > maxSession) maxSession = sNum;
        });
        
        // Populate Datalist
        const sortedSessions = Array.from(sessions).sort((a,b) => a-b);
        if (datalistEl) {
            sortedSessions.forEach(sNum => {
                const opt = document.createElement('option');
                opt.value = sNum;
                opt.textContent = `Session ${sNum}`;
                datalistEl.appendChild(opt);
            });
            // Also suggest the NEXT new session
            const nextSession = maxSession + 1;
            const nextOpt = document.createElement('option');
            nextOpt.value = nextSession;
            nextOpt.textContent = `Session ${nextSession} (New)`;
            datalistEl.appendChild(nextOpt);
        }

        // DEFAULT BEHAVIOR: Default to the HIGHEST existing session number
        inputEl.value = maxSession.toString();
        inputEl.setAttribute('data-max-existing', maxSession);
        
        // Add change listener to validate if session exists (only for specific pages)
        inputEl.onchange = (e) => {
            const val = parseInt(e.target.value);
            if (val > maxSession + 1) {
                showToast(`Warning: Session ${val} is far beyond current history (Max: ${maxSession}).`, "warning");
            }
        };
        
    } catch (e) {
        console.error('Failed to load sessions:', e);
        inputEl.value = "1";
    }
}


/**
 * AGGREGATED SESSION LOADER
 * Fetches all appointments for ALL patients matching a given Name + Phone.
 * Used to unify history across duplicate registration records.
 */
async function loadAggregatedSessions(identityInfo, listId, inputId, mode = 'dropdown') {
    const { name, phone } = identityInfo;
    const datalist = document.getElementById(listId);
    if (!datalist && mode !== 'viewer') return;

    try {
        // 1. Find all matching Patient IDs
        const matchingIds = allPatientsRaw
            .filter(p => {
                const pName = (p.full_name || "").toLowerCase();
                const pPhone = (p.phone || p.contact_number || "").toLowerCase();
                return pName === name.toLowerCase() && pPhone === (phone || "").toLowerCase();
            })
            .map(p => p.id);

        if (matchingIds.length === 0) return;

        // 2. Fetch all appointments in parallel
        const allApptPromises = matchingIds.map(id => API.getPatientProfile(id));
        const profiles = await Promise.all(allApptPromises);
        
        // 3. Flatten and sort all appointments by date (descending)
        const allAppts = profiles.flatMap(prof => prof.appointments || []);
        allAppts.sort((a,b) => new Date(b.date) - new Date(a.date));

        if (mode === 'viewer') {
            const list = document.getElementById('tpv-session-list');
            if (!list) return;
            
            if (allAppts.length === 0) {
                list.innerHTML = '<div style="font-size:12px; color:#94a3b8; padding:10px;">No recorded sessions found.</div>';
                return;
            }

            list.innerHTML = allAppts.map(a => {
                const date = new Date(a.date).toLocaleDateString();
                const time = a.time ? a.time.substring(0,5) : '--:--';
                return `
                    <div class="session-select-card" id="session-card-${a.id}" onclick="selectSessionForTreatment('${a.id}', '${date}', '${a.patient_id}')">
                        <div class="tpv-sc-badge">S${a.session_number}</div>
                        <div class="tpv-sc-info">
                            <div class="tpv-sc-title">Session ${a.session_number}</div>
                            <div class="tpv-sc-meta">${date} • ${time}</div>
                        </div>
                    </div>
                `;
            }).join('');
            
            // Auto-select latest session
            const latest = allAppts[0];
            const latestDate = new Date(latest.date).toLocaleDateString();
            selectSessionForTreatment(latest.id, latestDate, latest.patient_id);
            
        } else {
            // DROPDOWN / DATALIST MODE (Assessment & Session Design)
            if (datalist) datalist.innerHTML = '';
            
            let maxSession = 0;
            allAppts.forEach(a => {
                const sNum = parseInt(a.session_number || 1);
                if (sNum > maxSession) maxSession = sNum;
                
                if (datalist) {
                    const opt = document.createElement('option');
                    opt.value = sNum;
                    opt.textContent = `Session ${sNum} (${new Date(a.date).toLocaleDateString()})`;
                    datalist.appendChild(opt);
                }
            });

            // Suggest next session
            if (datalist) {
                const nextOpt = document.createElement('option');
                nextOpt.value = maxSession + 1;
                nextOpt.textContent = `Session ${maxSession + 1} (New)`;
                datalist.appendChild(nextOpt);
            }

            // Default input to latest
            const input = document.getElementById(inputId);
            if (input) {
                input.value = maxSession || 1;
                input.setAttribute('data-max-existing', maxSession);
            }
        }

    } catch (err) {
        console.error("Aggregation failed:", err);
        showToast("Failed to load historical sessions.", "warning");
    }
}
