package com.movebetter.physio.data.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object ApiConfig {
    // AWS API Gateway HTTP API v2 (Production — Cognito-backed)
    var BASE_URL = "https://vsj7akvjq4.execute-api.ap-southeast-2.amazonaws.com/api"
}

// ─── Data models ────────────────────────────────────────────────────────────

data class LoginResponse(
    val accessToken: String,
    val idToken: String,
    val refreshToken: String,
    val expiresIn: Int,
    val tokenType: String,
    val user: UserDto
)

data class SignupResponse(
    val userSub: String,
    val email: String,
    val confirmed: Boolean,
    val verificationDestination: String,
    val nextStep: String,  // "verify-email"
    val message: String
)

data class UserDto(
    val sub: String,
    val email: String,
    val fullName: String,
    val role: String,
    val emailVerified: Boolean = false,
    val phoneNumber: String = "",
    val phoneVerified: Boolean = false
)

data class TokenRefreshResponse(
    val accessToken: String,
    val idToken: String,
    val expiresIn: Int
)

// ─── HTTP helper ─────────────────────────────────────────────────────────────

private fun httpPost(endpoint: String, payload: JSONObject, token: String? = null): Pair<Int, JSONObject?> {
    val url = URL("${ApiConfig.BASE_URL}/$endpoint")
    val conn = (url.openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        setRequestProperty("Content-Type", "application/json")
        setRequestProperty("Accept", "application/json")
        if (token != null) setRequestProperty("Authorization", "Bearer $token")
        connectTimeout = 20_000
        readTimeout = 20_000
        doOutput = true
    }
    OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
    val code = conn.responseCode
    val stream = if (code in 200..299) conn.inputStream else conn.errorStream
    val body = try {
        JSONObject(BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).readText())
    } catch (_: Exception) { null }
    return Pair(code, body)
}

private fun httpGet(endpoint: String, token: String): Pair<Int, JSONObject?> {
    val url = URL("${ApiConfig.BASE_URL}/$endpoint")
    val conn = (url.openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("Accept", "application/json")
        connectTimeout = 15_000
        readTimeout = 15_000
    }
    val code = conn.responseCode
    val stream = if (code in 200..299) conn.inputStream else conn.errorStream
    val body = try {
        JSONObject(BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).readText())
    } catch (_: Exception) { null }
    return Pair(code, body)
}

private fun extractDetail(json: JSONObject?): String =
    json?.optString("detail") ?: json?.optString("message") ?: "Request failed"

// ─── Auth API Client ─────────────────────────────────────────────────────────

class AuthApiClient {

    /**
     * Login with email + password via Cognito.
     * Returns access_token (for API calls), id_token, refresh_token.
     */
    suspend fun login(email: String, password: String): Result<LoginResponse> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().put("email", email.trim()).put("password", password)
            val (code, json) = httpPost("auth/login", payload)
            if (code in 200..299 && json != null) {
                val userObj = json.getJSONObject("user")
                Result.success(
                    LoginResponse(
                        accessToken = json.getString("access_token"),
                        idToken = json.optString("id_token", ""),
                        refreshToken = json.optString("refresh_token", ""),
                        expiresIn = json.optInt("expires_in", 3600),
                        tokenType = json.optString("token_type", "Bearer"),
                        user = UserDto(
                            sub = userObj.optString("sub", ""),
                            email = userObj.optString("email", email),
                            fullName = userObj.optString("full_name", "Doctor"),
                            role = userObj.optString("role", "Admin"),
                            emailVerified = userObj.optBoolean("email_verified", false),
                            phoneNumber = userObj.optString("phone_number", ""),
                            phoneVerified = userObj.optBoolean("phone_verified", false)
                        )
                    )
                )
            } else {
                Result.failure(Exception(extractDetail(json)))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Cannot reach server: ${e.localizedMessage}"))
        }
    }

    /**
     * Register a new user. Returns signup response with next_step = "verify-email".
     */
    suspend fun signup(
        fullName: String,
        email: String,
        password: String,
        phone: String = ""
    ): Result<SignupResponse> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply {
                put("full_name", fullName.trim())
                put("email", email.trim())
                put("password", password)
                put("consent_given", true)
                if (phone.isNotBlank()) put("phone", phone.trim())
            }
            val (code, json) = httpPost("auth/signup", payload)
            if (code in 200..299 && json != null) {
                Result.success(
                    SignupResponse(
                        userSub = json.optString("user_sub", ""),
                        email = json.optString("email", email),
                        confirmed = json.optBoolean("confirmed", false),
                        verificationDestination = json.optString("verification_destination", email),
                        nextStep = json.optString("next_step", "verify-email"),
                        message = json.optString("message", "Account created!")
                    )
                )
            } else {
                Result.failure(Exception(extractDetail(json)))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Cannot reach server: ${e.localizedMessage}"))
        }
    }

    /**
     * Confirm signup with 6-digit email verification code.
     */
    suspend fun verifyEmail(email: String, code: String): Result<String> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().put("email", email.trim()).put("code", code.trim())
            val (statusCode, json) = httpPost("auth/verify-email", payload)
            if (statusCode in 200..299) {
                Result.success(json?.optString("message") ?: "Email verified!")
            } else {
                Result.failure(Exception(extractDetail(json)))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Verification failed: ${e.localizedMessage}"))
        }
    }

    /**
     * Resend email verification code.
     */
    suspend fun resendVerification(email: String): Result<String> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().put("email", email.trim())
            val (statusCode, json) = httpPost("auth/resend-verification", payload)
            if (statusCode in 200..299) {
                Result.success(json?.optString("message") ?: "Code resent!")
            } else {
                Result.failure(Exception(extractDetail(json)))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Resend failed: ${e.localizedMessage}"))
        }
    }

    /**
     * Trigger forgot password — sends OTP code to user's email.
     */
    suspend fun forgotPassword(email: String): Result<String> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().put("email", email.trim())
            val (statusCode, json) = httpPost("auth/forgot-password", payload)
            // Always success from client side (server never reveals existence)
            Result.success(json?.optString("message") ?: "Password reset code sent.")
        } catch (e: Exception) {
            Result.failure(Exception("Cannot reach server: ${e.localizedMessage}"))
        }
    }

    /**
     * Confirm password reset with OTP code from email + new password.
     */
    suspend fun confirmResetPassword(
        email: String,
        code: String,
        newPassword: String,
        confirmPassword: String
    ): Result<String> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply {
                put("email", email.trim())
                put("code", code.trim())
                put("new_password", newPassword)
                put("confirm_password", confirmPassword)
            }
            val (statusCode, json) = httpPost("auth/confirm-reset-password", payload)
            if (statusCode in 200..299) {
                Result.success(json?.optString("message") ?: "Password reset successfully!")
            } else {
                Result.failure(Exception(extractDetail(json)))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Reset failed: ${e.localizedMessage}"))
        }
    }

    /**
     * Refresh tokens using refresh_token.
     */
    suspend fun refreshToken(refreshToken: String): Result<TokenRefreshResponse> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().put("refresh_token", refreshToken)
            val (statusCode, json) = httpPost("auth/refresh", payload)
            if (statusCode in 200..299 && json != null) {
                Result.success(
                    TokenRefreshResponse(
                        accessToken = json.getString("access_token"),
                        idToken = json.optString("id_token", ""),
                        expiresIn = json.optInt("expires_in", 3600)
                    )
                )
            } else {
                Result.failure(Exception(extractDetail(json)))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Token refresh failed: ${e.localizedMessage}"))
        }
    }

    /**
     * Validate current access token and get user info.
     */
    suspend fun checkSession(accessToken: String): Result<UserDto> = withContext(Dispatchers.IO) {
        try {
            val (statusCode, json) = httpGet("auth/me", accessToken)
            if (statusCode in 200..299 && json != null) {
                Result.success(
                    UserDto(
                        sub = json.optString("sub", json.optString("id", "")),
                        email = json.optString("email", ""),
                        fullName = json.optString("full_name", "Doctor"),
                        role = json.optString("role", "Admin"),
                        emailVerified = json.optBoolean("email_verified", false),
                        phoneNumber = json.optString("phone_number", ""),
                        phoneVerified = json.optBoolean("phone_verified", false)
                    )
                )
            } else {
                Result.failure(Exception("Session expired (Code $statusCode)"))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Session check failed: ${e.localizedMessage}"))
        }
    }

    /**
     * Global sign-out — invalidates all Cognito tokens server-side.
     */
    suspend fun logout(accessToken: String): Result<String> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject()
            val (_, json) = httpPost("auth/logout", payload, accessToken)
            Result.success(json?.optString("message") ?: "Logged out successfully.")
        } catch (e: Exception) {
            // Non-fatal — always clear local tokens regardless
            Result.success("Logged out locally.")
        }
    }
    suspend fun sendWelcomeEmail(
        email: String,
        fullName: String,
        clinicName: String
    ): Result<String> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply {
                put("email", email.trim())
                put("full_name", fullName.trim())
                put("clinic_name", clinicName.trim())
            }
            val (statusCode, json) = httpPost("auth/send-welcome-email", payload)
            if (statusCode in 200..299) {
                Result.success(json?.optString("message") ?: "Welcome email sent!")
            } else {
                Result.failure(Exception(extractDetail(json)))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Local server unreachable: ${e.localizedMessage}"))
        }
    }
}
