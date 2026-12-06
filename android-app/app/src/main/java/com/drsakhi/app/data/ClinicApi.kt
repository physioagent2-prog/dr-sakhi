package com.drsakhi.app.data

/** Everything the app asks of the Dr. Sakhi backend. See /api/docs on the server. */
interface ClinicApi {
    suspend fun health(): Health

    suspend fun login(email: String, password: String): TokenResponse
    suspend fun signup(body: SignupRequest): TokenResponse
    suspend fun me(): User
    suspend fun updateMe(body: ProfileUpdate): User
    suspend fun changePassword(current: String, new: String)

    suspend fun dashboard(): DashboardStats

    suspend fun patients(): List<Patient>
    suspend fun patient(id: String): Patient
    suspend fun patientProfile(id: String): PatientProfile
    suspend fun createPatient(body: PatientInput): Patient
    suspend fun updatePatient(id: String, body: PatientInput): Patient

    suspend fun appointments(): List<Appointment>
    suspend fun appointment(id: String): Appointment
    suspend fun trash(): List<Appointment>
    suspend fun bookAppointment(body: AppointmentInput): Appointment
    suspend fun updateAppointment(id: String, body: AppointmentUpdate): Appointment
    suspend fun cancelAppointment(id: String): Appointment
    suspend fun restoreAppointment(id: String): Appointment

    suspend fun latestAssessment(patientId: String, session: Int): Assessment?
    suspend fun saveAssessment(patientId: String, body: Assessment): Assessment
    suspend fun latestSessionPlan(patientId: String, session: Int): SessionPlan?
    suspend fun saveSessionPlan(patientId: String, body: SessionPlan): SessionPlan
    suspend fun latestTreatmentPlan(patientId: String, session: Int): TreatmentPlan?
    suspend fun saveTreatmentPlan(patientId: String, body: TreatmentPlan): TreatmentPlan

    suspend fun chat(message: String, patientId: String? = null): String
}

/** An error the user can read. [status] is 0 when the server could not be reached. */
class ApiException(val status: Int, message: String) : Exception(message)

/** Turns any failure into a sentence for the screen. */
fun Throwable.userMessage(): String = when (this) {
    is ApiException -> message ?: "Something went wrong"
    else -> message?.takeIf { it.isNotBlank() } ?: "Something went wrong"
}
