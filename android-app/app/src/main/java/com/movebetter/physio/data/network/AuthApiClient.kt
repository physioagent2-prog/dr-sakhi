package com.movebetter.physio.data.network

import com.movebetter.physio.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object ApiConfig {
    // Dr. Sakhi v1 backend. Set at build time (DRSAKHI_API_URL); defaults to the AWS test server.
    val SERVER_URL: String = BuildConfig.SERVER_URL.trimEnd('/')
    val BASE_URL: String = "$SERVER_URL/api"
    // The app's screens (the original mobile web app), served by the same backend.
    val CLINIC_APP_URL: String = "$SERVER_URL/app/"
}

// ─── Data models ────────────────────────────────────────────────────────────

data class UserDto(
    val id: String,
    val email: String,
    val fullName: String,
    val phone: String = "",
    val clinicName: String = "",
    val role: String = "Therapist"
)

data class LoginResponse(
    val accessToken: String,
    val expiresIn: Int,
    val user: UserDto,
    /** Rotating sign-in token; handed to the WebView's cookie jar (see WebSession). */
    val refreshToken: String = ""
)

/** What the server said about a sign in or sign up. */
sealed class AuthOutcome {
    data class SignedIn(val response: LoginResponse) : AuthOutcome()
    /** The emailed link must be clicked first. [pendingToken] lets the app poll until it is (empty after login). */
    data class VerifyEmail(val email: String, val message: String, val pendingToken: String = "") : AuthOutcome()
}

class ApiException(val status: Int, message: String, val code: String = "") : Exception(message)

// ─── HTTP helper ─────────────────────────────────────────────────────────────

internal fun httpRequest(
    method: String,
    endpoint: String,
    payload: JSONObject? = null,
    token: String? = null
): Pair<Int, JSONObject?> {
    val url = URL("${ApiConfig.BASE_URL}/$endpoint")
    val conn = (url.openConnection() as HttpURLConnection).apply {
        requestMethod = method
        setRequestProperty("Accept", "application/json")
        // Tells the server to return the refresh token in the body instead of a browser cookie.
        setRequestProperty("X-Client", "android")
        if (token != null) setRequestProperty("Authorization", "Bearer $token")
        connectTimeout = 20_000
        readTimeout = 30_000
        if (payload != null) {
            setRequestProperty("Content-Type", "application/json")
            doOutput = true
        }
    }
    try {
        if (payload != null) {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).readText() }.orEmpty()
        val body = try {
            if (text.isBlank() || text == "null") null else JSONObject(text)
        } catch (_: Exception) {
            null
        }
        return Pair(code, body)
    } finally {
        conn.disconnect()
    }
}

/** FastAPI puts the reason in `detail`: a string, or {code, message}, or a list of field errors. */
internal fun extractDetail(json: JSONObject?, status: Int): Pair<String, String> {
    val fallback = if (status >= 500) "Server error. Please try again." else "Request failed ($status)"
    val detail = json?.opt("detail") ?: return Pair("", fallback)
    return when (detail) {
        is String -> Pair("", detail)
        is JSONObject -> Pair(detail.optString("code"), detail.optString("message", fallback))
        is org.json.JSONArray -> {
            val parts = (0 until detail.length()).mapNotNull { detail.optJSONObject(it)?.optString("msg") }
            Pair("", parts.joinToString("; ").ifBlank { fallback })
        }
        else -> Pair("", fallback)
    }
}

internal fun call(
    method: String,
    endpoint: String,
    payload: JSONObject? = null,
    token: String? = null
): JSONObject? {
    val (status, json) = try {
        httpRequest(method, endpoint, payload, token)
    } catch (e: java.io.IOException) {
        throw ApiException(0, "Something went wrong. Please check your connection and try again.", "network")
    }
    if (status !in 200..299) {
        val (code, message) = extractDetail(json, status)
        throw ApiException(status, message, code)
    }
    return json
}

private fun parseUser(o: JSONObject) = UserDto(
    id = o.optString("id"),
    email = o.optString("email"),
    fullName = o.optString("full_name", "Doctor"),
    phone = o.optString("phone"),
    clinicName = o.optString("clinic_name"),
    role = o.optString("role", "Therapist")
)

private fun parseOutcome(json: JSONObject?, email: String): AuthOutcome {
    if (json != null && json.has("access_token")) {
        return AuthOutcome.SignedIn(
            LoginResponse(
                accessToken = json.getString("access_token"),
                expiresIn = json.optInt("expires_in", 900),
                user = parseUser(json.getJSONObject("user")),
                refreshToken = json.optString("refresh_token")
            )
        )
    }
    return AuthOutcome.VerifyEmail(
        email = json?.optString("email")?.ifBlank { email } ?: email,
        message = json?.optString("message")?.ifBlank { null }
            ?: "Check your inbox and click the verify link.",
        pendingToken = json?.optString("pending_token").orEmpty()
    )
}

// ─── Auth API Client ─────────────────────────────────────────────────────────

class AuthApiClient {

    suspend fun login(email: String, password: String): Result<AuthOutcome> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject().put("email", email.trim()).put("password", password)
            try {
                parseOutcome(call("POST", "auth/login", payload), email.trim())
            } catch (e: ApiException) {
                if (e.code == "email_not_verified") {
                    AuthOutcome.VerifyEmail(email.trim(), "Please verify your email first")
                } else {
                    throw e
                }
            }
        }
    }

    suspend fun signup(
        email: String,
        password: String,
        fullName: String,
        phone: String,
        clinicName: String
    ): Result<AuthOutcome> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject()
                .put("email", email.trim())
                .put("password", password)
                .put("full_name", fullName.trim())
                .put("phone", phone.trim())
                .put("clinic_name", clinicName.trim())
            parseOutcome(call("POST", "auth/signup", payload), email.trim())
        }
    }

    suspend fun resendVerification(email: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val json = call("POST", "auth/resend-verification", JSONObject().put("email", email.trim()))
            json?.optString("message")?.ifBlank { null } ?: "Verification link resent to ${email.trim()}."
        }
    }

    suspend fun forgotPassword(email: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val json = call("POST", "auth/forgot-password", JSONObject().put("email", email.trim()))
            json?.optString("message")?.ifBlank { null } ?: "Password reset link sent to ${email.trim()}."
        }
    }

    /** True once the link from the sign-up email was clicked. */
    suspend fun verificationStatus(pendingToken: String): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            call("POST", "auth/verification-status", JSONObject().put("pending_token", pendingToken))
                ?.optBoolean("verified") ?: false
        }
    }

    suspend fun me(accessToken: String): Result<UserDto> = withContext(Dispatchers.IO) {
        runCatching { parseUser(call("GET", "auth/me", token = accessToken) ?: JSONObject()) }
    }

    /** Ends this device's session on the server (best effort; the token is forgotten locally anyway). */
    suspend fun logout(refreshToken: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching { call("POST", "auth/logout", JSONObject().put("refresh_token", refreshToken)); Unit }
    }
}
