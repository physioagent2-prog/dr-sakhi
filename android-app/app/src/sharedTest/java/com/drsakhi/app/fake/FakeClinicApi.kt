package com.drsakhi.app.fake

import com.drsakhi.app.AppDeps
import com.drsakhi.app.data.ApiException
import com.drsakhi.app.data.Appointment
import com.drsakhi.app.data.AppointmentInput
import com.drsakhi.app.data.AppointmentStatus
import com.drsakhi.app.data.AppointmentUpdate
import com.drsakhi.app.data.Assessment
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.DashboardStats
import com.drsakhi.app.data.Health
import com.drsakhi.app.data.InMemorySessionStorage
import com.drsakhi.app.data.Patient
import com.drsakhi.app.data.PatientInput
import com.drsakhi.app.data.PatientProfile
import com.drsakhi.app.data.ProfileUpdate
import com.drsakhi.app.data.SessionManager
import com.drsakhi.app.data.SessionPlan
import com.drsakhi.app.data.SignupRequest
import com.drsakhi.app.data.TokenResponse
import com.drsakhi.app.data.TreatmentPlan
import com.drsakhi.app.data.User
import java.time.LocalDate

/** An in-memory backend for tests, seeded with a demo user, two patients and some appointments. */
class FakeClinicApi : ClinicApi {
    val today: String = LocalDate.now().toString()
    val tomorrow: String = LocalDate.now().plusDays(1).toString()

    var user = User("u1", "demo@example.com", "Asha Demo", "", "Therapist", "2026-01-01T00:00:00Z")
    var password = "Demo1234"
    val patients = mutableListOf(
        Patient("p1", "Ravi Kumar", "1990-05-01", "Male", "9876543210", null, "", "Engineer", "", "u1", "2026-01-01", "2026-01-01"),
        Patient("p2", "Meera Shah", null, "Female", "9123456780", "meera@example.com", "", "", "Knee pain", "u1", "2026-01-02", "2026-01-02"),
    )
    val appointments = mutableListOf(
        Appointment("a1", "p1", "Ravi Kumar", today, "09:30", "Initial Assessment", 1, AppointmentStatus.CONFIRMED),
        Appointment("a2", "p2", "Meera Shah", tomorrow, "11:00", "Follow-up", 2, AppointmentStatus.PENDING),
    )
    val assessments = mutableMapOf<Pair<String, Int>, Assessment>()
    val sessionPlans = mutableMapOf<Pair<String, Int>, SessionPlan>()
    val treatmentPlans = mutableMapOf<Pair<String, Int>, TreatmentPlan>()
    var chatReply: String? = "Try isometric quad sets."
    private var nextId = 100

    private fun id(prefix: String) = "$prefix${nextId++}"
    private fun now() = "${today}T10:00:00Z"

    override suspend fun health() = Health("ok", "1.0.0", "test", "memory", false)

    override suspend fun login(email: String, password: String): TokenResponse {
        if (email != user.email || password != this.password) throw ApiException(401, "Wrong email or password")
        return TokenResponse("token-1", user = user)
    }

    override suspend fun signup(body: SignupRequest): TokenResponse {
        if (body.email == user.email) throw ApiException(409, "An account with this email already exists")
        user = User("u2", body.email, body.fullName, body.phone, "Therapist", now())
        password = body.password
        return TokenResponse("token-2", user = user)
    }

    override suspend fun me() = user
    override suspend fun updateMe(body: ProfileUpdate): User {
        user = user.copy(fullName = body.fullName ?: user.fullName, phone = body.phone ?: user.phone)
        return user
    }

    override suspend fun changePassword(current: String, new: String) {
        if (current != password) throw ApiException(400, "Current password is wrong")
        password = new
    }

    override suspend fun dashboard(): DashboardStats {
        val live = appointments.filter { it.status != AppointmentStatus.CANCELLED }
        val todaySchedule = live.filter { it.date == today && it.status in listOf(AppointmentStatus.CONFIRMED, AppointmentStatus.COMPLETED) }
        val pending = live.filter { it.status == AppointmentStatus.PENDING }
        return DashboardStats(
            totalPatients = patients.size,
            activePatients = live.filter { it.status in listOf(AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED) }.map { it.patientId }.toSet().size,
            todayAppointments = todaySchedule.count { it.status == AppointmentStatus.CONFIRMED },
            pendingAppointments = pending.size,
            sessionsThisWeek = todaySchedule.size,
            todaySchedule = todaySchedule,
            pending = pending,
        )
    }

    override suspend fun patients() = patients.toList()
    override suspend fun patient(id: String) = patients.find { it.id == id } ?: throw ApiException(404, "Patient not found")
    override suspend fun patientProfile(id: String) =
        PatientProfile(patient(id), appointments.filter { it.patientId == id && it.status != AppointmentStatus.CANCELLED })

    override suspend fun createPatient(body: PatientInput): Patient {
        val p = Patient(id("p"), body.fullName, body.dateOfBirth, body.gender, body.phone, body.email, body.address, body.occupation, body.medicalHistory, user.id, now(), now())
        patients += p
        return p
    }

    override suspend fun updatePatient(id: String, body: PatientInput): Patient {
        val old = patient(id)
        val p = old.copy(
            fullName = body.fullName, dateOfBirth = body.dateOfBirth, gender = body.gender, phone = body.phone,
            email = body.email, address = body.address, occupation = body.occupation, medicalHistory = body.medicalHistory,
        )
        patients[patients.indexOf(old)] = p
        return p
    }

    override suspend fun appointments() = appointments.filter { it.status != AppointmentStatus.CANCELLED }
    override suspend fun appointment(id: String) = appointments.find { it.id == id } ?: throw ApiException(404, "Appointment not found")
    override suspend fun trash() = appointments.filter { it.status == AppointmentStatus.CANCELLED }

    override suspend fun bookAppointment(body: AppointmentInput): Appointment {
        val clash = appointments.find { it.date == body.date && it.time == body.time && it.status != AppointmentStatus.CANCELLED }
        if (clash != null) throw ApiException(409, "${body.time} on ${body.date} is already booked for ${clash.patientName}")
        val a = Appointment(id("a"), body.patientId, patient(body.patientId).fullName, body.date, body.time, body.sessionType, body.sessionNumber, body.status, body.notes)
        appointments += a
        return a
    }

    override suspend fun updateAppointment(id: String, body: AppointmentUpdate): Appointment {
        val old = appointment(id)
        val a = old.copy(
            date = body.date ?: old.date, time = body.time ?: old.time, sessionType = body.sessionType ?: old.sessionType,
            sessionNumber = body.sessionNumber ?: old.sessionNumber, status = body.status ?: old.status, notes = body.notes ?: old.notes,
        )
        appointments[appointments.indexOf(old)] = a
        return a
    }

    override suspend fun cancelAppointment(id: String) = updateAppointment(id, AppointmentUpdate(status = AppointmentStatus.CANCELLED))
    override suspend fun restoreAppointment(id: String) = updateAppointment(id, AppointmentUpdate(status = AppointmentStatus.PENDING))

    override suspend fun latestAssessment(patientId: String, session: Int) = assessments[patientId to session]
    override suspend fun saveAssessment(patientId: String, body: Assessment): Assessment {
        val saved = body.copy(id = "as-$patientId-${body.sessionNumber}", updatedAt = now())
        assessments[patientId to body.sessionNumber] = saved
        return saved
    }

    override suspend fun latestSessionPlan(patientId: String, session: Int) = sessionPlans[patientId to session]
    override suspend fun saveSessionPlan(patientId: String, body: SessionPlan): SessionPlan {
        val saved = body.copy(id = "sp-$patientId-${body.sessionNumber}", updatedAt = now())
        sessionPlans[patientId to body.sessionNumber] = saved
        return saved
    }

    override suspend fun latestTreatmentPlan(patientId: String, session: Int) = treatmentPlans[patientId to session]
    override suspend fun saveTreatmentPlan(patientId: String, body: TreatmentPlan): TreatmentPlan {
        val saved = body.copy(id = "tp-$patientId-${body.sessionNumber}", updatedAt = now())
        treatmentPlans[patientId to body.sessionNumber] = saved
        return saved
    }

    override suspend fun chat(message: String, patientId: String?): String =
        chatReply ?: throw ApiException(503, "The AI assistant is turned off")

    companion object {
        /** App dependencies backed by this fake. Pass [signedIn] to start on the dashboard. */
        fun deps(api: FakeClinicApi = FakeClinicApi(), signedIn: Boolean = false): AppDeps {
            val session = SessionManager(InMemorySessionStorage(), "https://example.test")
            if (signedIn) session.signIn(TokenResponse("token-1", user = api.user))
            return AppDeps(api, session)
        }
    }
}
