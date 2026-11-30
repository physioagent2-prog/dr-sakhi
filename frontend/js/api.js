/**
 * API Service for Move Better Physiotherapy Clinic
 * Per-doctor data isolation enabled via Firebase UID ownership tracking.
 */

const API_BASE_URL = (window.location.protocol === 'file:')
    ? 'http://localhost:8000/api'
    : `${window.location.origin}/api`;

const API = {
    // AUTHENTICATION
    async login(email, password) {
        return this._fetch('/auth/login', 'POST', { email, password });
    },

    async signup(email, password, role = 'Therapist') {
        return this._fetch('/auth/signup', 'POST', { email, password, role });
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

    // PATIENTS (Filtered per doctor UID)
    async getPatients() {
        const uid = this._getUid();
        const raw = await this._fetch('/patients', 'GET');
        const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.patients) ? raw.patients : []);
        if (!uid) return [];

        const ownedPatients = await this._getOwnedIds(uid, 'patients');
        const filtered = list.filter(p => {
            const pid = String(p.id ?? p.patient_id ?? '');
            return (p.doctor_uid && String(p.doctor_uid) === uid) || ownedPatients.has(pid);
        });

        return Array.isArray(raw) ? filtered : { ...raw, patients: filtered };
    },

    async registerPatient(patientData) {
        const uid = this._getUid();
        const payload = uid ? { ...patientData, doctor_uid: uid } : patientData;
        const created = await this._fetch('/patients', 'POST', payload);
        const newId = created && (created.id ?? created.patient_id ?? (created.patient && created.patient.id));
        if (uid && newId != null) {
            await this._addOwnedId(uid, 'patients', String(newId));
        }
        return created;
    },

    async getPatientProfile(patientId) {
        return this._fetch(`/patients/${patientId}/profile`, 'GET');
    },

    async updatePatientProfile(patientId, updateData) {
        return this._fetch(`/patients/${patientId}`, 'PATCH', updateData);
    },

    // APPOINTMENTS (Filtered per doctor UID)
    async getAppointments() {
        const uid = this._getUid();
        const raw = await this._fetch('/appointments', 'GET');
        const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.appointments) ? raw.appointments : []);
        if (!uid) return [];

        const ownedAppts = await this._getOwnedIds(uid, 'appointments');
        const ownedPatients = await this._getOwnedIds(uid, 'patients');
        const filtered = list.filter(a => {
            const aid = String(a.id ?? a.appointment_id ?? '');
            const pid = String(a.patient_id ?? '');
            return (a.doctor_uid && String(a.doctor_uid) === uid) || ownedAppts.has(aid) || ownedPatients.has(pid);
        });

        return Array.isArray(raw) ? filtered : { ...raw, appointments: filtered };
    },

    async bookAppointment(apptData) {
        const uid = this._getUid();
        const payload = uid ? { ...apptData, doctor_uid: uid } : apptData;
        const created = await this._fetch('/appointments', 'POST', payload);
        const newId = created && (created.id ?? created.appointment_id ?? (created.appointment && created.appointment.id));
        if (uid && newId != null) {
            await this._addOwnedId(uid, 'appointments', String(newId));
        }
        return created;
    },

    async updateAppointment(apptId, updateData) {
        return this._fetch(`/appointments/${apptId}`, 'PATCH', updateData);
    },

    async deleteAppointment(apptId) {
        return this._fetch(`/appointments/${apptId}`, 'DELETE');
    },

    // AUDIO UPLOADS
    async uploadAudio(file, patientId, sessionNumber = 1, clinicalSnapshot = null) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('patient_id', patientId);
        formData.append('session_number', sessionNumber);
        if (clinicalSnapshot) {
            formData.append('clinical_snapshot', JSON.stringify(clinicalSnapshot));
        }

        const headers = {
            'Authorization': `Bearer ${this._getToken()}`
        };
        const uid = this._getUid();
        if (uid) headers['X-Doctor-UID'] = uid;

        const response = await fetch(`${API_BASE_URL}/audio/upload`, {
            method: 'POST',
            headers,
            body: formData
        });

        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.detail || 'Audio upload failed');
        }

        if (!result || !result.transcription) {
            throw new Error("No transcription received from server");
        }

        const parts = result.transcription.split('FULL TRANSCRIPT:');
        const summary = (parts[0].includes('SUMMARY:') ? parts[0].replace('SUMMARY:', '') : '').trim();
        const transcript = (parts[1] || parts[0].replace('SUMMARY:', '')).trim();

        return { ...result, summary, transcript };
    },

    // CHATBOT
    async chat(message, patientId = null, sessionNumber = null) {
        return this._fetch('/chat', 'POST', {
            message,
            patient_id: patientId,
            session_number: sessionNumber,
            doctor_uid: this._getUid()
        });
    },

    // ASSESSMENTS
    async createAssessment(data) {
        const uid = this._getUid();
        return this._fetch('/assessments/assessments', 'POST', uid ? { ...data, doctor_uid: uid } : data);
    },

    async getAssessment(patientId, sessionNumber = null) {
        let url = `/assessments/assessments/${patientId}`;
        if (sessionNumber) url += `?session_number=${sessionNumber}`;
        return this._fetch(url, 'GET');
    },

    async saveAudioTranscript(patientId, transcript, snapshot = null, sessionNumber = 1) {
        const body = { transcript, session_number: sessionNumber };
        if (snapshot) body.clinical_snapshot = snapshot;
        return this._fetch(`/assessments/assessments/${patientId}/transcript`, 'PATCH', body);
    },

    // SESSION DESIGN & TREATMENT
    async generateTreatmentDraft(patientId) {
        return this._fetch(`/treatment/generate/${patientId}`, 'POST');
    },

    async saveSessionPlan(data) {
        return this._fetch('/treatment/session-plans', 'POST', data);
    },

    async getSessionPlan(patientId, sessionNumber = null) {
        let url = `/treatment/session-plans/${patientId}`;
        if (sessionNumber) url += `?session_number=${sessionNumber}`;
        return this._fetch(url, 'GET');
    },

    async finalizeTreatmentPlan(data) {
        return this._fetch('/treatment/treatment-plans', 'POST', data);
    },

    async getFinalizedTreatmentPlan(patientId, appointmentId = null, sessionNumber = null) {
        let url = `/treatment/treatment-plans/${patientId}?`;
        if (appointmentId) url += `appointment_id=${appointmentId}&`;
        if (sessionNumber) url += `session_number=${sessionNumber}&`;
        return this._fetch(url.replace(/[?&]$/, ''), 'GET');
    },

    // DASHBOARD (Computed strictly from current doctor's patients & appointments)
    async getDashboardStats() {
        let baseStats = {};
        try {
            baseStats = await this._fetch('/dashboard/stats', 'GET');
        } catch (_) {}

        const patientsRes = await this.getPatients();
        const apptsRes = await this.getAppointments();
        const patients = Array.isArray(patientsRes) ? patientsRes : (patientsRes.patients || []);
        const appts = Array.isArray(apptsRes) ? apptsRes : (apptsRes.appointments || []);

        const todayStr = new Date().toISOString().slice(0, 10);
        const pendingCount = appts.filter(a => String(a.status || '').toLowerCase() === 'pending').length;
        const todayCount = appts.filter(a => String(a.date || a.appointment_date || '').startsWith(todayStr)).length;
        const activeSessions = appts.filter(a => String(a.status || '').toLowerCase() !== 'cancelled').length;

        return {
            ...baseStats,
            total_patients: patients.length,
            active_patients: patients.length,
            patients_count: patients.length,
            pending_appointments: pendingCount,
            todays_appointments: todayCount,
            today_appointments: todayCount,
            sessions_week: activeSessions,
            week_sessions: activeSessions
        };
    },

    // PER-DOCTOR OWNERSHIP HELPERS (Firestore + LocalStorage)
    _getUid() {
        try {
            const rawUser = localStorage.getItem('mb_user');
            if (rawUser) {
                const u = JSON.parse(rawUser);
                const id = u.id || u.uid || '';
                if (id && id !== 'firebase-user') return String(id);
            }
            const tok = localStorage.getItem('mb_token') || '';
            if (tok.startsWith('firebase:')) {
                const parts = tok.split(':');
                if (parts[1] && parts[1] !== 'firebase-user') return String(parts[1]);
            }
        } catch (_) {}
        return '';
    },

    async _getOwnedIds(uid, type) {
        const storageKey = `mb_owned_${uid}_${type}`;
        let localIds = [];
        try {
            localIds = JSON.parse(localStorage.getItem(storageKey) || '[]');
        } catch (_) {}

        try {
            if (window.firebase && firebase.apps && firebase.apps.length && firebase.firestore) {
                const doc = await firebase.firestore().collection('doctor_ownership').doc(uid).get();
                if (doc.exists) {
                    const data = doc.data() || {};
                    const remoteIds = Array.isArray(data[type]) ? data[type].map(String) : [];
                    const merged = Array.from(new Set([...localIds.map(String), ...remoteIds]));
                    localStorage.setItem(storageKey, JSON.stringify(merged));
                    return new Set(merged);
                }
            }
        } catch (_) {}

        return new Set(localIds.map(String));
    },

    async _addOwnedId(uid, type, id) {
        const storageKey = `mb_owned_${uid}_${type}`;
        let localIds = [];
        try {
            localIds = JSON.parse(localStorage.getItem(storageKey) || '[]').map(String);
        } catch (_) {}

        if (!localIds.includes(String(id))) {
            localIds.push(String(id));
            localStorage.setItem(storageKey, JSON.stringify(localIds));
        }

        try {
            if (window.firebase && firebase.apps && firebase.apps.length && firebase.firestore) {
                await firebase.firestore().collection('doctor_ownership').doc(uid).set({
                    [type]: firebase.firestore.FieldValue.arrayUnion(String(id)),
                    updated_at: Date.now()
                }, { merge: true });
            }
        } catch (_) {}
    },

    // HELPERS
    _getToken() {
        return localStorage.getItem('mb_token');
    },

    async _fetch(endpoint, method = 'GET', body = null) {
        const headers = {
            'Content-Type': 'application/json',
        };

        const token = this._getToken();
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        const uid = this._getUid();
        if (uid) {
            headers['X-Doctor-UID'] = uid;
        }

        const config = {
            method,
            headers
        };

        if (body && method !== 'GET') {
            config.body = JSON.stringify(body);
        }

        try {
            const response = await fetch(`${API_BASE_URL}${endpoint}`, config);
            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.detail || 'API Request failed');
            }
            return data;
        } catch (error) {
            console.error(`API Error [${endpoint}]:`, error);
            throw error;
        }
    }
};