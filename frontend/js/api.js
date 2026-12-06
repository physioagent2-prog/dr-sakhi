/**
 * API Service for the Dr. Sakhi clinic app (old Move Better frontend).
 *
 * Talks to the Dr. Sakhi v1 backend (FastAPI, /api/docs) and converts between the
 * shapes this frontend was written for and the v1 API, so app.js keeps working unchanged.
 * Anything v1 has no field for is kept in the record's `extra` object and handed back as-is.
 */

const API_BASE_URL = (window.location.protocol === 'file:')
    ? 'http://localhost:8000/api'
    : `${window.location.origin}/api`;

/* ---------- shape converters (old frontend <-> v1 API) ---------- */

const V1 = {
    EMAIL: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
    TIME: /^([01]\d|2[0-3]):[0-5]\d$/,

    str(v) {
        if (v === null || v === undefined) return '';
        if (typeof v === 'string') return v;
        if (Array.isArray(v)) return v.filter(x => x !== null && x !== undefined && x !== '').join(', ');
        return JSON.stringify(v);
    },

    list(v) {
        if (Array.isArray(v)) return v.map(x => (typeof x === 'string' ? x : JSON.stringify(x)));
        if (v === null || v === undefined || v === '') return [];
        return [String(v)];
    },

    time(t) {
        if (!t) return null;
        const s = String(t).trim();
        if (V1.TIME.test(s)) return s;
        const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?$/);
        if (!m) return null;
        let h = parseInt(m[1], 10);
        if (m[3]) {
            const pm = m[3].toLowerCase() === 'pm';
            if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12;
        }
        return `${String(h).padStart(2, '0')}:${m[2]}`;
    },

    date(d) {
        if (!d) return null;
        const s = String(d);
        return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
    },

    gender(g) {
        const s = String(g || '').trim().toLowerCase();
        if (!s) return '';
        if (s.startsWith('m')) return 'Male';
        if (s.startsWith('f')) return 'Female';
        return 'Other';
    },

    planStatus(s) {
        const v = String(s || '').toLowerCase();
        if (v === 'draft') return 'Draft';
        if (v === 'completed' || v === 'finalized' || v === 'done') return 'Completed';
        return 'Active';
    },

    // Patients
    patientOut(p) {
        const extra = { ...p };
        ['full_name', 'dob', 'date_of_birth', 'gender', 'phone', 'contact_number', 'email',
         'address', 'occupation', 'doctor_uid', 'id'].forEach(k => delete extra[k]);
        const history = p.medical_history;
        const body = {
            full_name: String(p.full_name || '').trim(),
            date_of_birth: V1.date(p.date_of_birth || p.dob),
            gender: V1.gender(p.gender),
            phone: V1.str(p.contact_number || p.phone).slice(0, 30),
            email: V1.EMAIL.test(String(p.email || '').trim()) ? String(p.email).trim() : null,
            address: V1.str(p.address).slice(0, 300),
            occupation: V1.str(p.occupation).slice(0, 120),
            medical_history: V1.str(history).slice(0, 5000),
            extra,
        };
        return body;
    },

    patientIn(p) {
        if (!p) return p;
        const extra = p.extra || {};
        return {
            ...extra,
            ...p,
            dob: p.date_of_birth,
            contact_number: p.phone,
            medical_history: extra.medical_history !== undefined ? extra.medical_history : p.medical_history,
            clinical_snapshot: extra.clinical_snapshot,
        };
    },

    // Appointments
    apptIn(a) {
        if (!a) return a;
        const extra = a.extra || {};
        return {
            ...extra,
            ...a,
            date: a.date || null,
            time: a.time || null,
            clinical_snapshot: extra.clinical_snapshot,
            patients: { full_name: a.patient_name },
        };
    },

    apptExtra(a) {
        const extra = { ...a };
        ['patient_id', 'date', 'time', 'session_type', 'session_number', 'status', 'notes', 'doctor_uid', 'id']
            .forEach(k => delete extra[k]);
        return extra;
    },

    // Clinical records: keep the frontend's whole payload in `extra`, return it as it was sent.
    recordIn(r) {
        if (!r) return null;
        const extra = r.extra || {};
        return { ...r, ...extra, id: r.id, patient_id: r.patient_id, session_number: r.session_number,
                 created_at: r.created_at, updated_at: r.updated_at };
    },
};

const API = {
    // AUTHENTICATION
    async login(email, password) {
        return this._fetch('/auth/login', 'POST', { email, password });
    },

    async signup(email, password, fullName = '', phone = '', clinicName = '') {
        return this._fetch('/auth/signup', 'POST', {
            email, password, full_name: fullName || email.split('@')[0], phone, clinic_name: clinicName,
        });
    },

    async resendVerification(email) {
        return this._fetch('/auth/resend-verification', 'POST', { email });
    },

    async forgotPassword(email) {
        return this._fetch('/auth/forgot-password', 'POST', { email });
    },

    async checkEmail(email) {
        return this._fetch('/auth/check-email', 'POST', { email });
    },

    async verificationStatus(pendingToken) {
        return this._fetch('/auth/verification-status', 'POST', { pending_token: pendingToken });
    },

    async resetLinkCheck(token) {
        return this._fetch('/auth/reset-link-check', 'POST', { token });
    },

    async confirmResetPassword(token, code, newPassword) {
        return this._fetch('/auth/confirm-reset-password', 'POST', { token, code, new_password: newPassword });
    },

    async me() {
        return this._fetch('/auth/me', 'GET');
    },

    async logout() {
        localStorage.removeItem('mb_clinic_profile');
        if (window.AuthModule && typeof window.AuthModule.doLogout === 'function') {
            await window.AuthModule.doLogout();
            return;
        }
        localStorage.removeItem('mb_token');
        localStorage.removeItem('mb_user');
        if (window.AndroidBridge && typeof window.AndroidBridge.logout === 'function') {
            window.AndroidBridge.logout();
        } else {
            window.location.reload();
        }
    },

    // PATIENTS (the whole clinic's patients)
    async getPatients() {
        const list = await this._fetch('/patients', 'GET');
        return (list || []).map(V1.patientIn);
    },

    async registerPatient(patientData) {
        const created = await this._fetch('/patients', 'POST', V1.patientOut(patientData));
        return V1.patientIn(created);
    },

    async getPatientProfile(patientId) {
        const data = await this._fetch(`/patients/${patientId}/profile`, 'GET');
        return {
            patient: V1.patientIn(data.patient),
            appointments: (data.appointments || []).map(V1.apptIn),
        };
    },

    async updatePatientProfile(patientId, updateData) {
        const current = await this._fetch(`/patients/${patientId}`, 'GET');
        const merged = V1.patientOut({ ...V1.patientIn(current), ...updateData });
        merged.extra = { ...(current.extra || {}), ...merged.extra };
        return V1.patientIn(await this._fetch(`/patients/${patientId}`, 'PATCH', merged));
    },

    // APPOINTMENTS
    async getAppointments() {
        const list = await this._fetch('/appointments', 'GET');
        return (list || []).map(V1.apptIn);
    },

    async bookAppointment(apptData) {
        const date = V1.date(apptData.date);
        const time = V1.time(apptData.time);
        const scheduled = Boolean(date && time);
        const wantsConfirmed = String(apptData.status || '').toLowerCase() === 'confirmed';
        const body = {
            patient_id: String(apptData.patient_id),
            date: scheduled ? date : null,
            time: scheduled ? time : null,
            session_type: V1.str(apptData.session_type || 'Initial Assessment').slice(0, 80),
            session_number: parseInt(apptData.session_number || 1, 10) || 1,
            status: scheduled && wantsConfirmed ? 'Confirmed' : 'Pending',
            notes: V1.str(apptData.notes).slice(0, 2000),
            extra: V1.apptExtra(apptData),
        };
        return V1.apptIn(await this._fetch('/appointments', 'POST', body));
    },

    async updateAppointment(apptId, updateData) {
        const body = {};
        if ('date' in updateData) body.date = V1.date(updateData.date);
        if ('time' in updateData) body.time = V1.time(updateData.time);
        if (updateData.session_type) body.session_type = V1.str(updateData.session_type).slice(0, 80);
        if (updateData.session_number) body.session_number = parseInt(updateData.session_number, 10) || 1;
        if (updateData.status) {
            const s = String(updateData.status).toLowerCase();
            body.status = { pending: 'Pending', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' }[s] || 'Pending';
        }
        if ('notes' in updateData) body.notes = V1.str(updateData.notes).slice(0, 2000);
        const extra = V1.apptExtra(updateData);
        if (Object.keys(extra).length) {
            const current = await this._fetch(`/appointments/${apptId}`, 'GET');
            body.extra = { ...(current.extra || {}), ...extra };
        }
        if (!Object.keys(body).length) return V1.apptIn(await this._fetch(`/appointments/${apptId}`, 'GET'));
        return V1.apptIn(await this._fetch(`/appointments/${apptId}`, 'PATCH', body));
    },

    async deleteAppointment(apptId) {
        // Moves it to the trash; it can be restored for 7 days, then it is deleted for good.
        return V1.apptIn(await this._fetch(`/appointments/${apptId}`, 'DELETE'));
    },

    async getTrash() {
        return ((await this._fetch('/appointments/trash', 'GET')) || []).map(V1.apptIn);
    },

    // body: none = old slot; { date, time } = new slot; { unschedule: true } = back to pending with no time.
    async restoreAppointment(apptId, body = null) {
        return V1.apptIn(await this._fetch(`/appointments/${apptId}/restore`, 'POST', body));
    },

    // AUDIO UPLOADS
    // Sends the recording to the server, which transcribes it (Whisper) and writes clinical notes.
    // Each recording is saved in DynamoDB under the patient and session (GET /patients/{id}/voice-notes).
    async uploadAudio(file, patientId, sessionNumber = 1, clinicalSnapshot = null) {
        const MAX_MB = 4;
        if (!file || !file.size) throw new Error('The recording is empty. Please record again.');
        if (file.size > MAX_MB * 1024 * 1024) {
            throw new Error(`This recording is too large (limit ${MAX_MB} MB, about 15 minutes). Please record in shorter parts.`);
        }
        const session = parseInt(sessionNumber, 10) || 1;
        const headers = { 'Accept': 'application/json', 'Content-Type': file.type || 'application/octet-stream' };
        const token = this._getToken();
        if (token) headers['Authorization'] = `Bearer ${token}`;
        const q = `session_number=${session}&file_name=${encodeURIComponent((file.name || '').slice(0, 200))}`;

        let response;
        try {
            response = await fetch(`${API_BASE_URL}/patients/${patientId}/voice-notes?${q}`, { method: 'POST', headers, body: file });
        } catch (error) {
            throw new Error('Something went wrong. Please check your connection and try again.');
        }
        const result = await response.json().catch(() => null);
        if (!response.ok) {
            if (response.status === 401 && token && window.AuthModule && window.AuthModule.doLogout) {
                window.AuthModule.doLogout('session_expired');
            }
            const err = new Error(this._message(result, response.status));
            err.status = response.status;
            throw err;
        }
        const transcript = (result.transcript || '').trim();
        const summary = (result.clinical_notes || '').trim();
        // Text for the notes box: AI clinical notes first, then the full transcript (as the old server stored it).
        const notes_text = summary ? `CLINICAL NOTES:\n${summary}\n\nFULL TRANSCRIPT:\n${transcript}` : transcript;
        return { ...result, transcript, summary, notes_text, transcription: notes_text };
    },

    async listVoiceNotes(patientId, sessionNumber = null) {
        const q = sessionNumber ? `?session_number=${sessionNumber}` : '';
        return this._fetch(`/patients/${patientId}/voice-notes${q}`, 'GET');
    },

    // CHATBOT
    async chat(message, patientId = null) {
        const res = await this._fetch('/ai/chat', 'POST', { message, patient_id: patientId || null });
        return { ai_response: res.reply, timestamp: new Date().toISOString() };
    },

    // ASSESSMENTS
    async createAssessment(data) {
        const pid = data.patient_id;
        const session = parseInt(data.session_number || 1, 10) || 1;
        const pain = parseInt(data.pain_intensity ?? data.pain_score ?? 0, 10);
        const body = {
            session_number: session,
            chief_complaint: V1.str(data.chief_complaint || data.complaint).slice(0, 2000),
            pain_score: Math.min(10, Math.max(0, isNaN(pain) ? 0 : pain)),
            onset: V1.str(data.onset).slice(0, 500),
            pain_types: V1.list(data.pain_types),
            symptoms: V1.str(data.associated_symptoms || data.symptoms).slice(0, 2000),
            posture_observation: V1.str(data.posture_observation).slice(0, 2000),
            range_of_motion: V1.str(data.rom).slice(0, 2000),
            special_tests: V1.str(data.special_tests).slice(0, 2000),
            functional_limitations: V1.str(data.functional_limitations).slice(0, 2000),
            transcript: V1.str(data.transcript).slice(0, 20000),
            status: data.status === 'draft' ? 'draft' : 'completed',
            entry_mode: data.entry_mode === 'voice' ? 'voice' : 'manual',
            extra: data,
        };
        return V1.recordIn(await this._fetch(`/patients/${pid}/assessments`, 'PUT', body));
    },

    // Every saved assessment of a patient (one per session), oldest session first.
    async listAssessments(patientId) {
        const rows = (await this._fetch(`/patients/${patientId}/assessments`, 'GET')) || [];
        return rows.map(V1.recordIn).sort((a, b) => a.session_number - b.session_number);
    },

    async getAssessment(patientId, sessionNumber = null) {
        const q = sessionNumber ? `?session_number=${sessionNumber}` : '';
        return V1.recordIn(await this._fetch(`/patients/${patientId}/assessments/latest${q}`, 'GET'));
    },

    async saveAudioTranscript(patientId, transcript, snapshot = null, sessionNumber = 1, status = 'completed') {
        const existing = await this.getAssessment(patientId, sessionNumber);
        const data = { ...(existing || {}), patient_id: patientId, session_number: sessionNumber, transcript, entry_mode: 'voice', status };
        if (!data.chief_complaint && !data.complaint) {
            // Use the AI notes' Chief Complaint line when there is one, so lists and plans show something useful.
            const m = transcript.match(/Chief Complaint:?\s*\n?\s*-?\s*([^\n]+)/i);
            data.chief_complaint = (m && !/not mentioned/i.test(m[1])) ? m[1].trim() : 'Voice assessment (see notes)';
        }
        if (snapshot) data.clinical_snapshot = snapshot;
        ['id', 'created_at', 'updated_at', 'created_by', 'extra'].forEach(k => delete data[k]);
        await this.createAssessment(data);
        return { message: 'Transcription saved' };
    },

    // SESSION DESIGN & TREATMENT
    async generateTreatmentDraft() {
        throw new Error('AI treatment drafts are not available on the new server yet.');
    },

    async saveSessionPlan(data) {
        const pid = data.patient_id;
        const weeks = parseInt(data.duration_weeks, 10);
        const body = {
            session_number: parseInt(data.session_number || 1, 10) || 1,
            short_term_goals: V1.str(data.short_term_goals).slice(0, 2000),
            long_term_goals: V1.str(data.long_term_goals).slice(0, 2000),
            frequency: V1.str(data.frequency).slice(0, 120),
            duration_weeks: isNaN(weeks) ? null : Math.min(104, Math.max(1, weeks)),
            modalities: V1.list(data.modalities),
            therapist_notes: V1.str(data.therapist_notes).slice(0, 5000),
            status: V1.planStatus(data.status),
            extra: data,
        };
        return V1.recordIn(await this._fetch(`/patients/${pid}/session-plans`, 'PUT', body));
    },

    async getSessionPlan(patientId, sessionNumber = null) {
        const q = sessionNumber ? `?session_number=${sessionNumber}` : '';
        return V1.recordIn(await this._fetch(`/patients/${patientId}/session-plans/latest${q}`, 'GET'));
    },

    async finalizeTreatmentPlan(data) {
        const pid = data.patient_id;
        const content = data.finalized_content;
        const body = {
            session_number: parseInt(data.session_number || 1, 10) || 1,
            appointment_id: data.appointment_id ? String(data.appointment_id) : null,
            content: V1.str(content).slice(0, 20000),
            exercises: Array.isArray(data.exercises) ? data.exercises.filter(x => x && typeof x === 'object') : [],
            status: V1.planStatus(data.status),
            extra: data,
        };
        return V1.recordIn(await this._fetch(`/patients/${pid}/treatment-plans`, 'PUT', body));
    },

    async getFinalizedTreatmentPlan(patientId, appointmentId = null, sessionNumber = null) {
        const all = (await this._fetch(`/patients/${patientId}/treatment-plans`, 'GET')) || [];
        const match = all
            .map(V1.recordIn)
            .filter(r => !appointmentId || String(r.appointment_id || '') === String(appointmentId))
            .filter(r => !sessionNumber || Number(r.session_number) === Number(sessionNumber))
            .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
        return match[0] || null;
    },

    // DASHBOARD
    async getDashboardStats() {
        const [s, trash] = await Promise.all([
            this._fetch('/dashboard/stats', 'GET'),
            this.getTrash().catch(() => null),
        ]);
        const pending = (s.pending || []).map(V1.apptIn);
        return {
            ...s,
            // Registrations waiting for a date/time (Dashboard "pending" list) and the trash bin
            pending_patients: pending.map(a => ({
                id: a.patient_id, full_name: a.patient_name || 'Patient', phone: a.phone || a.contact_number || '',
                created_at: a.created_at, appointment_id: a.id,
            })),
            cancelled_list: trash,
            patients_count: s.total_patients,
            todays_appointments: s.today_appointments,
            sessions_week: s.sessions_this_week,
            week_sessions: s.sessions_this_week,
        };
    },

    // HELPERS
    _getUid() {
        try {
            const u = JSON.parse(localStorage.getItem('mb_user') || 'null');
            return u && u.id ? String(u.id) : '';
        } catch (_) {
            return '';
        }
    },

    _getToken() {
        return localStorage.getItem('mb_token');
    },

    _message(data, status) {
        const detail = data && data.detail;
        if (typeof detail === 'string') return detail;
        if (detail && typeof detail === 'object' && detail.message) return detail.message;
        if (Array.isArray(detail)) {
            return detail.map(d => {
                const field = (d.loc || []).filter(p => p !== 'body').join('.');
                return field ? `${field.replace(/_/g, ' ')}: ${d.msg}` : d.msg;
            }).join('; ');
        }
        return status >= 500 ? 'Server error. Please try again.' : `Request failed (${status})`;
    },

    async _fetch(endpoint, method = 'GET', body = null) {
        const headers = { 'Accept': 'application/json' };
        const token = this._getToken();
        if (token) headers['Authorization'] = `Bearer ${token}`;
        const config = { method, headers };
        if (body !== null && method !== 'GET') {
            headers['Content-Type'] = 'application/json';
            config.body = JSON.stringify(body);
        }

        let response;
        try {
            response = await fetch(`${API_BASE_URL}${endpoint}`, config);
        } catch (error) {
            console.error(`API Error [${endpoint}]:`, error);
            const netErr = new Error('Something went wrong. Please check your connection and try again.');
            netErr.status = 0;
            netErr.code = 'network';
            throw netErr;
        }
        if (response.status === 204) return null;
        const data = await response.json().catch(() => null);
        if (!response.ok) {
            if (response.status === 401 && token && !endpoint.startsWith('/auth/') && window.AuthModule && window.AuthModule.doLogout) {
                window.AuthModule.doLogout('session_expired');
            }
            const err = new Error(this._message(data, response.status));
            err.status = response.status;
            err.code = (data && data.detail && data.detail.code) || '';
            err.detail = data && data.detail;
            console.error(`API Error [${endpoint}]:`, err.message);
            throw err;
        }
        return data;
    }
};
