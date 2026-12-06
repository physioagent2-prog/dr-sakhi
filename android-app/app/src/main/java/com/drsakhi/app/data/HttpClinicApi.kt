package com.drsakhi.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder

/**
 * Talks to the FastAPI backend over HTTPS with a JWT bearer token.
 * [baseUrl] and [token] are read on every call so a server change or sign-out applies at once.
 */
class HttpClinicApi(
    private val client: OkHttpClient,
    private val baseUrl: () -> String,
    private val token: () -> String?,
    private val onUnauthorized: () -> Unit,
) : ClinicApi {

    override suspend fun health(): Health = get("/health")

    override suspend fun login(email: String, password: String): TokenResponse =
        send("POST", "/auth/login", AppJson.encodeToString(LoginRequest(email.trim(), password)))

    override suspend fun signup(body: SignupRequest): TokenResponse =
        send("POST", "/auth/signup", AppJson.encodeToString(body))

    override suspend fun me(): User = get("/auth/me")

    override suspend fun updateMe(body: ProfileUpdate): User =
        send("PATCH", "/auth/me", AppJson.encodeToString(body))

    override suspend fun changePassword(current: String, new: String) {
        raw("POST", "/auth/change-password", AppJson.encodeToString(PasswordChange(current, new)))
    }

    override suspend fun dashboard(): DashboardStats = get("/dashboard/stats")

    override suspend fun patients(): List<Patient> = get("/patients")
    override suspend fun patient(id: String): Patient = get("/patients/${enc(id)}")
    override suspend fun patientProfile(id: String): PatientProfile = get("/patients/${enc(id)}/profile")
    override suspend fun createPatient(body: PatientInput): Patient =
        send("POST", "/patients", AppJson.encodeToString(body))
    override suspend fun updatePatient(id: String, body: PatientInput): Patient =
        send("PATCH", "/patients/${enc(id)}", AppJson.encodeToString(body))

    override suspend fun appointments(): List<Appointment> = get("/appointments")
    override suspend fun appointment(id: String): Appointment = get("/appointments/${enc(id)}")
    override suspend fun trash(): List<Appointment> = get("/appointments/trash")
    override suspend fun bookAppointment(body: AppointmentInput): Appointment =
        send("POST", "/appointments", AppJson.encodeToString(body))
    override suspend fun updateAppointment(id: String, body: AppointmentUpdate): Appointment =
        send("PATCH", "/appointments/${enc(id)}", AppJson.encodeToString(body))
    override suspend fun cancelAppointment(id: String): Appointment = send("DELETE", "/appointments/${enc(id)}", null)
    override suspend fun restoreAppointment(id: String): Appointment =
        send("POST", "/appointments/${enc(id)}/restore", null)

    override suspend fun latestAssessment(patientId: String, session: Int): Assessment? =
        getOrNull("/patients/${enc(patientId)}/assessments/latest?session_number=$session")
    override suspend fun saveAssessment(patientId: String, body: Assessment): Assessment =
        send("PUT", "/patients/${enc(patientId)}/assessments", AppJson.encodeToString(body))
    override suspend fun latestSessionPlan(patientId: String, session: Int): SessionPlan? =
        getOrNull("/patients/${enc(patientId)}/session-plans/latest?session_number=$session")
    override suspend fun saveSessionPlan(patientId: String, body: SessionPlan): SessionPlan =
        send("PUT", "/patients/${enc(patientId)}/session-plans", AppJson.encodeToString(body))
    override suspend fun latestTreatmentPlan(patientId: String, session: Int): TreatmentPlan? =
        getOrNull("/patients/${enc(patientId)}/treatment-plans/latest?session_number=$session")
    override suspend fun saveTreatmentPlan(patientId: String, body: TreatmentPlan): TreatmentPlan =
        send("PUT", "/patients/${enc(patientId)}/treatment-plans", AppJson.encodeToString(body))

    override suspend fun chat(message: String, patientId: String?): String =
        send<ChatResponse>("POST", "/ai/chat", AppJson.encodeToString(ChatRequest(message, patientId))).reply

    // ---------- plumbing ----------

    private suspend inline fun <reified T> get(path: String): T = decode(raw("GET", path, null))

    private suspend inline fun <reified T> getOrNull(path: String): T? {
        val text = raw("GET", path, null)
        return if (text.isNullOrBlank() || text.trim() == "null") null else AppJson.decodeFromString<T>(text)
    }

    private suspend inline fun <reified T> send(method: String, path: String, body: String?): T =
        decode(raw(method, path, body))

    private inline fun <reified T> decode(text: String?): T {
        if (text == null) throw ApiException(500, "The server sent an empty answer")
        return try {
            AppJson.decodeFromString<T>(text)
        } catch (e: IllegalArgumentException) {
            throw ApiException(500, "The server sent an answer the app does not understand")
        }
    }

    /** Returns the response body, or null for 204 No Content. Throws [ApiException] on failure. */
    private suspend fun raw(method: String, path: String, body: String?): String? = withContext(Dispatchers.IO) {
        val bearer = token()
        val requestBody = when {
            body != null -> body.toRequestBody(JSON)
            method == "POST" || method == "PUT" || method == "PATCH" -> ByteArray(0).toRequestBody(null)
            else -> null
        }
        val request = Request.Builder()
            .url(baseUrl().trimEnd('/') + "/api" + path)
            .method(method, requestBody)
            .header("Accept", "application/json")
            .apply { if (bearer != null) header("Authorization", "Bearer $bearer") }
            .build()

        val response = try {
            client.newCall(request).execute()
        } catch (e: IOException) {
            throw ApiException(0, "Cannot reach the server. Check your internet connection and try again.")
        } catch (e: IllegalArgumentException) {
            throw ApiException(0, "The server address is not valid")
        }

        response.use { r ->
            val text = r.body?.string().orEmpty()
            if (r.code == 204) return@withContext null
            if (!r.isSuccessful) {
                if (r.code == 401 && bearer != null) onUnauthorized()
                throw ApiException(r.code, errorMessage(text, r.code))
            }
            text
        }
    }

    private fun enc(segment: String): String = URLEncoder.encode(segment, "UTF-8").replace("+", "%20")

    companion object {
        private val JSON = "application/json; charset=utf-8".toMediaType()

        /** Reads FastAPI's {"detail": ...} error body, the same way the web app does. */
        fun errorMessage(body: String, status: Int): String {
            val fallback = when {
                status >= 500 -> "Server error. Please try again."
                status == 401 -> "Please sign in again"
                else -> "Request failed ($status)"
            }
            val detail = runCatching { AppJson.parseToJsonElement(body).jsonObject["detail"] }.getOrNull()
                ?: return fallback
            return when (detail) {
                is JsonPrimitive -> detail.contentOrNull ?: fallback
                is JsonArray -> detail.mapNotNull { item ->
                    val obj = item as? JsonObject ?: return@mapNotNull null
                    val msg = obj["msg"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                    val field = runCatching {
                        obj["loc"]?.jsonArray
                            ?.map { it.jsonPrimitive.content }
                            ?.filter { it != "body" }
                            ?.joinToString(".")
                    }.getOrNull()
                    if (field.isNullOrBlank()) msg else "${field.replace('_', ' ')}: $msg"
                }.joinToString("; ").ifBlank { fallback }
                else -> fallback
            }
        }
    }
}
